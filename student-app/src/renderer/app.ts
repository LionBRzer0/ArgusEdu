import { createClient, type Session } from "@supabase/supabase-js"
import type { StudentSession } from "@/lib/classroom-data"
import { fetchExitCodeHash, fetchMyRole, hashExitCode, joinTurma, saveMyRole } from "@/lib/classroom-db"
import { OAUTH_REDIRECT_URL, type ArgusBridge } from "../shared/bridge"
import { ExamSession, type EndReason } from "./exam-session"

declare global {
  interface Window {
    argus: ArgusBridge
  }
}

const bridge = window.argus
const root = document.getElementById("app")!
const LAST_CODE_KEY = "argus:ultimo-codigo"
/** Sem rede há mais do que isto, o professor pode libertar a app com o código de saída. */
const OFFLINE_EXIT_MS = 60_000

const configured = __SUPABASE_URL__.startsWith("http") && __SUPABASE_ANON_KEY__.length > 0
const supabase = createClient(configured ? __SUPABASE_URL__ : "https://config-em-falta.supabase.co", __SUPABASE_ANON_KEY__ || "x", {
  auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
})

// ─── Estado ─────────────────────────────────────────────────────────────────

let session: Session | null = null
let pendingCode = ""
let exam: ExamSession | null = null
let cleanupExam: (() => void) | null = null

bridge.onDeepLink((code) => {
  pendingCode = code
  const input = document.querySelector<HTMLInputElement>("#code")
  if (input) input.value = formatCode(code)
})

// ─── Utilitários ────────────────────────────────────────────────────────────

function esc(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

function formatCode(value: string) {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)
  return clean.length > 3 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean
}

function errorMessage(error: unknown, fallback: string) {
  return (error as { message?: string } | null)?.message || fallback
}

function $(selector: string) {
  return root.querySelector<HTMLElement>(selector)!
}

const brand = `<div class="brand"><div class="brand-mark">◉</div>ArgusEdu</div>`
const googleIcon = `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38z"/></svg>`

function screen(inner: string) {
  root.innerHTML = `<main class="center">${brand}<section class="card">${inner}</section></main>`
}

// ─── Ecrãs ──────────────────────────────────────────────────────────────────

function showConfigMissing() {
  screen(`<h1>Configuração em falta</h1>
    <p class="muted">Esta versão da app foi compilada sem o endereço do Supabase.
    Crie <code>student-app/.env</code> (veja <code>.env.example</code>) e volte a compilar.</p>`)
}

function showLogin(error?: string) {
  screen(`<h1>Entrar como aluno</h1>
    <p class="muted">Use a sua conta Google. O login abre no navegador; depois volte a esta janela.</p>
    <button id="google" class="btn-google">${googleIcon}Entrar com Google</button>
    ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
    <button id="quit" class="btn-ghost">Fechar</button>`)
  $("#quit").onclick = () => bridge.quit()
  $("#google").onclick = async () => {
    const button = $("#google") as HTMLButtonElement
    button.disabled = true
    button.textContent = "À espera do login no navegador…"
    try {
      const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: OAUTH_REDIRECT_URL, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
      })
      if (oauthError || !data.url) throw oauthError ?? new Error("Sem endereço de login")
      const result = await bridge.oauth(data.url)
      if ("error" in result) throw new Error(result.error)
      const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(result.code)
      if (exchangeError) throw exchangeError
      // onAuthStateChange trata do resto
    } catch (err) {
      showLogin(errorMessage(err, "Não foi possível iniciar sessão."))
    }
  }
}

function showWrongRole() {
  screen(`<h1>Esta conta está registada como professor</h1>
    <p class="muted">${esc(session?.user.email ?? "")}</p>
    <p class="muted">Para fazer provas, a conta tem de ser de aluno. Se é aluno, mude o tipo de conta.</p>
    <button id="switch" class="btn-primary">Usar esta conta como aluno</button>
    <button id="logout" class="btn-ghost">Trocar de conta</button>`)
  $("#logout").onclick = () => void supabase.auth.signOut()
  $("#switch").onclick = async () => {
    try {
      await saveMyRole(supabase, "aluno")
      showJoin()
    } catch (err) {
      showError(errorMessage(err, "Não foi possível mudar o tipo de conta."))
    }
  }
}

function showError(message: string) {
  screen(`<h1>Algo correu mal</h1><p class="error" role="alert">${esc(message)}</p>
    <button id="retry" class="btn-primary">Tentar outra vez</button>`)
  $("#retry").onclick = () => void route()
}

function showJoin(notice?: string, error?: string) {
  const code = pendingCode || localStorage.getItem(LAST_CODE_KEY) || ""
  screen(`<form id="join" class="stack">
      <h1>Entrar numa prova</h1>
      <p class="muted">Sessão iniciada como ${esc(session?.user.email ?? "")}. Escreva o código que o professor mostrou.</p>
      ${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ""}
      <label for="code">Código da sala</label>
      <input id="code" class="code" autocomplete="off" spellcheck="false" placeholder="K7X-92Q" value="${esc(formatCode(code))}" />
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
      <p class="muted small">Ao entrar, a app fica em ecrã inteiro e bloqueada até o professor encerrar a sessão.
      O professor vê o seu ecrã e é avisado se tentar sair.</p>
      <button id="enter" type="submit" class="btn-primary">Entrar e iniciar modo exame</button>
      <div class="row">
        <button id="logout" type="button" class="btn-ghost">Trocar de conta</button>
        <button id="quit" type="button" class="btn-ghost">Fechar</button>
      </div>
    </form>`)
  const input = $("#code") as HTMLInputElement
  input.focus()
  input.oninput = () => (input.value = formatCode(input.value))
  $("#logout").onclick = () => void supabase.auth.signOut()
  $("#quit").onclick = () => bridge.quit()
  $("#join").onsubmit = async (event) => {
    event.preventDefault()
    const value = formatCode(input.value)
    if (value.length < 7) return
    const button = $("#enter") as HTMLButtonElement
    button.disabled = true
    button.textContent = "A entrar…"
    try {
      const joined = await joinTurma(supabase, value)
      localStorage.setItem(LAST_CODE_KEY, value)
      pendingCode = ""
      await startExam(joined)
    } catch (err) {
      showJoin(undefined, errorMessage(err, "Não foi possível entrar na turma."))
    }
  }
}

// ─── Modo exame ─────────────────────────────────────────────────────────────

async function startExam(info: StudentSession) {
  root.innerHTML = `
    <header class="exam-header" id="header">
      <div class="exam-bar">
        ${brand}
        <div class="grow">
          <div class="title">${esc(info.turmaName)}</div>
          <div class="muted small">${esc(info.name)} · Mesa ${esc(info.desk)}</div>
        </div>
        <span class="pill" id="sharing"><span class="dot"></span>A preparar o ecrã…</span>
        <span class="pill" id="connection"><span class="dot ok"></span>Ligado</span>
        <button type="button" id="offline-exit" class="btn-ghost small hidden">Sair com código do professor</button>
      </div>
      <form id="exit-form" class="exit-form hidden">
        <span class="muted small">Sem ligação ao servidor. O professor pode libertar esta app com o código de saída do painel.</span>
        <input id="exit-code" class="exit-code" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX" />
        <button type="submit" class="btn-primary">Libertar</button>
        <button type="button" id="exit-cancel" class="btn-ghost">Cancelar</button>
        <span id="exit-error" class="error"></span>
      </form>
      <div class="messages" id="messages"></div>
    </header>
    <section class="waiting" id="waiting">
      <h2>Modo exame ativo</h2>
      <p class="muted">Aguarde: o professor vai enviar a prova ou instruções.<br />
      A app só sai deste modo quando o professor encerrar a sessão.</p>
    </section>
    <section class="lock hidden" id="lock" role="alertdialog" aria-labelledby="lock-title">
      <h2 id="lock-title">Ecrã bloqueado</h2>
      <p class="muted">O professor bloqueou o seu ecrã. Aguarde as instruções.</p>
    </section>`

  const header = $("#header")
  new ResizeObserver(() => bridge.setTopInset(header.offsetHeight)).observe(header)
  bridge.setTopInset(header.offsetHeight)

  let examUrlOpen = false
  let locked = false
  let lastOnline = Date.now()
  let exitHash: string | null = null

  function showMessage(html: string, kind = "") {
    const item = document.createElement("div")
    item.className = `message ${kind}`
    item.setAttribute("role", "alert")
    item.innerHTML = `${html}<button type="button">OK</button>`
    item.querySelector("button")!.onclick = () => item.remove()
    $("#messages").prepend(item)
    while ($("#messages").children.length > 3) $("#messages").lastElementChild?.remove()
  }

  const stopBlocked = bridge.exam.onBlocked((host) =>
    showMessage(`<strong>Bloqueado:</strong><span>${esc(host)} não faz parte da prova.</span>`, "blocked"),
  )

  // Sem rede: o professor liberta a app escrevendo o código de saída (verificado aqui, sem servidor)
  const offlineTimer = setInterval(() => {
    const offline = Date.now() - lastOnline > OFFLINE_EXIT_MS
    $("#offline-exit").classList.toggle("hidden", !offline || !exitHash)
    if (!offline) $("#exit-form").classList.add("hidden")
  }, 2000)
  $("#offline-exit").onclick = () => {
    $("#exit-form").classList.remove("hidden")
    ;($("#exit-code") as HTMLInputElement).focus()
  }
  $("#exit-cancel").onclick = () => $("#exit-form").classList.add("hidden")
  $("#exit-form").onsubmit = async (event) => {
    event.preventDefault()
    const input = $("#exit-code") as HTMLInputElement
    if (exitHash && (await hashExitCode(info.turmaId, input.value)) === exitHash) {
      void endExam("offline")
    } else {
      $("#exit-error").textContent = "Código errado."
      input.value = ""
    }
  }
  cleanupExam = () => {
    stopBlocked()
    clearInterval(offlineTimer)
  }

  const report = await bridge.lockdown(true)
  if (report.notBlocked.length) console.info("Atalhos que o sistema não deixa bloquear:", report.notBlocked.join(", "))

  exam = new ExamSession(supabase, bridge, info, {
    onLock(next) {
      if (next === locked) return
      locked = next
      $("#lock").classList.toggle("hidden", !locked)
      bridge.exam.setVisible(examUrlOpen && !locked)
    },
    onMessage(text) {
      showMessage(`<strong>Professor:</strong><span>${esc(text)}</span>`)
      bridge.attention()
    },
    async onOpenUrl(url) {
      examUrlOpen = await bridge.exam.open(url)
      $("#waiting").classList.toggle("hidden", examUrlOpen)
      bridge.exam.setVisible(examUrlOpen && !locked)
    },
    onConnection(online) {
      if (online) lastOnline = Date.now()
      $("#connection").innerHTML = online
        ? `<span class="dot ok"></span>Ligado`
        : `<span class="dot bad"></span>Sem ligação`
    },
    onSharing(sharing) {
      $("#sharing").innerHTML = sharing
        ? `<span class="dot ok"></span>Ecrã partilhado`
        : `<span class="dot bad"></span>Ecrã não partilhado`
    },
    onEnded(reason) {
      void endExam(reason)
    },
  })
  await exam.start()
  exitHash = await fetchExitCodeHash(supabase, info.turmaId).catch(() => null)
}

async function endExam(reason: EndReason | "offline") {
  const current = exam
  exam = null
  cleanupExam?.()
  cleanupExam = null
  // stop() marca logo a sessão como terminada; liberta o ecrã sem esperar pela rede (pode não haver)
  const stopping = current?.stop().catch((error) => console.warn("Erro ao fechar a sessão", error))
  bridge.exam.close()
  await bridge.lockdown(false)
  void stopping
  showJoin(
    reason === "ended"
      ? "O professor encerrou a sessão. Já pode fechar a app."
      : reason === "removed"
        ? "O professor removeu-o da sala."
        : "App libertada pelo professor (sem ligação ao servidor).",
  )
}

// ─── Arranque ───────────────────────────────────────────────────────────────

async function route() {
  if (exam) return // nunca sai do modo exame por mudanças de sessão
  if (!session) return showLogin()
  try {
    const role = await fetchMyRole(supabase)
    if (role === "professor") return showWrongRole()
    if (!role) await saveMyRole(supabase, "aluno")
    showJoin()
  } catch (err) {
    showError(errorMessage(err, "Não foi possível ler a conta. Verifique a ligação à internet."))
  }
}

if (!configured) {
  showConfigMissing()
} else {
  let lastUserId: string | null | undefined
  supabase.auth.onAuthStateChange((_event, next) => {
    session = next
    const userId = next?.user.id ?? null
    if (userId === lastUserId) return // renovação do token: nada muda no ecrã
    lastUserId = userId
    // Fora do callback: chamadas ao Supabase dentro dele podem bloquear
    setTimeout(() => void route(), 0)
  })
}
