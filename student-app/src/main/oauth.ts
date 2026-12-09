import { createServer, type Server } from "node:http"
import { shell } from "electron"
import { OAUTH_PORT, type OAuthResult } from "../shared/bridge"

/**
 * Login Google numa app desktop: o Google não deixa iniciar sessão dentro de uma janela embebida,
 * por isso o login abre no navegador do sistema. O Supabase devolve o utilizador para
 * http://127.0.0.1:47615/auth/callback?code=..., que este pequeno servidor local recebe.
 * A interface troca depois o `code` por sessão (PKCE: o verificador ficou guardado na app).
 */

let pending: { server: Server; finish: (result: OAuthResult) => void } | null = null

const page = (title: string, text: string) => `<!doctype html><html lang="pt-PT"><meta charset="utf-8">
<title>${title}</title>
<body style="font-family:system-ui,sans-serif;background:#09090b;color:#fafafa;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center;max-width:28rem"><h1 style="font-size:1.25rem">${title}</h1><p style="color:#a1a1aa">${text}</p></div>
</body></html>`

export function startOAuth(authUrl: string, onDone: () => void): Promise<OAuthResult> {
  pending?.finish({ error: "Login substituído por um novo pedido." })

  let url: URL
  try {
    url = new URL(authUrl)
    if (url.protocol !== "https:") throw new Error("protocolo")
  } catch {
    return Promise.resolve({ error: "Endereço de login inválido." })
  }

  return new Promise<OAuthResult>((resolve) => {
    let settled = false
    const timer = setTimeout(() => finish({ error: "O login demorou demasiado. Tente outra vez." }), 5 * 60 * 1000)

    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${OAUTH_PORT}`)
      if (reqUrl.pathname !== "/auth/callback") {
        res.writeHead(404).end()
        return
      }
      const code = reqUrl.searchParams.get("code")
      const error = reqUrl.searchParams.get("error_description") ?? reqUrl.searchParams.get("error")
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      if (code) {
        res.end(page("Sessão iniciada", "Pode fechar este separador e voltar à app ArgusEdu."))
        finish({ code })
      } else {
        res.end(page("Não foi possível iniciar sessão", error ?? "Volte à app ArgusEdu e tente outra vez."))
        finish({ error: error ?? "Login cancelado." })
      }
    })

    function finish(result: OAuthResult) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      server.close()
      pending = null
      onDone()
      resolve(result)
    }

    pending = { server, finish }
    server.once("error", (err: NodeJS.ErrnoException) => {
      finish({
        error:
          err.code === "EADDRINUSE"
            ? `A porta ${OAUTH_PORT} está ocupada por outro programa. Feche-o e tente outra vez.`
            : "Não foi possível preparar o login.",
      })
    })
    server.listen(OAUTH_PORT, "127.0.0.1", () => {
      void shell.openExternal(url.href)
    })
  })
}
