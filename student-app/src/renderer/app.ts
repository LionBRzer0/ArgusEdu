import { createClient, type Session } from "@supabase/supabase-js"
import type { StudentSession } from "@/lib/classroom-data"
import { fetchMyRole, joinTurma, leaveSupervision, saveMyRole } from "@/lib/classroom-db"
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
/** Turma de onde o aluno saiu sem rede: o aviso ao professor segue quando a ligação voltar. */
const PENDING_LEAVE_KEY = "argusedu:saida-pendente"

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
      <button id="enter" type="submit" class="btn-primary">Continuar</button>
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
  $("#join").onsubmit = (event) => {
    event.preventDefault()
    const value = formatCode(input.value)
    if (value.length < 7) return
    showConsent(value)
  }
}

/** Antes de entrar: o aluno vê exatamente o que é partilhado, com quem, e como sair. Só entra se aceitar. */
function showConsent(code: string) {
  screen(`<div class="stack">
      <h1>Antes de entrar na sala ${esc(code)}</h1>
      <p class="muted">Enquanto estiver na prova, os professores desta turma veem:</p>
      <ul class="consent">
        <li><strong>O seu ecrã, ao vivo</strong> (o ecrã inteiro, não só esta app). Não é gravado.</li>
        <li><strong>Se está nesta janela</strong> ou se mudou para outra / minimizou.</li>
        <li><strong>Se está ligado</strong>, o seu nome e o email da conta Google.</li>
      </ul>
      <p class="muted">Não é recolhido mais nada: nem câmara, nem microfone, nem ficheiros, nem o que escreve.</p>
      <p class="muted"><strong>Pode sair quando quiser</strong> com o botão «Sair da supervisão» (sempre visível)
      ou fechando a janela. Também pode parar a partilha do ecrã ou sair de um bloqueio. O professor é avisado.
      Ao sair, a app deixa de transmitir na hora.</p>
      <button id="accept" class="btn-primary">Aceito, entrar na prova</button>
      <button id="back" class="btn-ghost">Voltar</button>
      <p id="consent-error" class="error" role="alert"></p>
    </div>`)
  $("#back").onclick = () => showJoin()
  $("#accept").onclick = async () => {
    const button = $("#accept") as HTMLButtonElement
    button.disabled = true
    button.textContent = "A entrar…"
    try {
      const joined = await joinTurma(supabase, code)
      // Voltou a entrar na turma de onde saiu sem rede: esse aviso já não faz sentido
      if (localStorage.getItem(PENDING_LEAVE_KEY) === joined.turmaId) localStorage.removeItem(PENDING_LEAVE_KEY)
      localStorage.setItem(LAST_CODE_KEY, code)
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
        <button type="button" id="toggle-share" class="btn-ghost small">Parar partilha</button>
        <span class="pill" id="connection"><span class="dot ok"></span>Ligado</span>
        <button type="button" id="leave" class="btn-leave small">Sair da supervisão</button>
      </div>
      <div class="messages" id="messages"></div>
    </header>
    <section class="waiting" id="waiting">
      <h2>Modo exame ativo</h2>
      <p class="muted">Aguarde: o professor vai enviar a prova ou instruções.<br />
      O professor está a ver o seu ecrã. Pode sair a qualquer momento em «Sair da supervisão».</p>
    </section>
    <section class="lock hidden" id="lock" role="alertdialog" aria-labelledby="lock-title">
      <h2 id="lock-title">Ecrã bloqueado</h2>
      <p class="muted">O professor bloqueou o seu ecrã. Aguarde as instruções.</p>
      <div class="row">
        <button type="button" id="unlock-self" class="btn-ghost">Sair do bloqueio</button>
        <button type="button" id="leave-from-lock" class="btn-leave">Sair da supervisão</button>
      </div>
      <p class="muted small">Enquanto o ecrã está bloqueado, a app fica por cima de tudo e volta logo à frente. Pode sair do bloqueio a qualquer momento: o professor é avisado.</p>
    </section>
    <section class="dialog hidden" id="leave-dialog" role="alertdialog" aria-labelledby="leave-title">
      <div class="card">
        <h1 id="leave-title">Sair da supervisão?</h1>
        <p class="muted">A partilha do ecrã para na hora e o professor é avisado de que saiu. Pode voltar a entrar com o código da sala.</p>
        <button type="button" id="leave-confirm" class="btn-leave">Sair da supervisão</button>
        <button type="button" id="leave-cancel" class="btn-ghost">Continuar na prova</button>
      </div>
    </section>`

  const header = $("#header")
  new ResizeObserver(() => bridge.setTopInset(header.offsetHeight)).observe(header)
  bridge.setTopInset(header.offsetHeight)

  let examUrlOpen = false
  let locked = false
  let dialogOpen = false

  /** A página da prova é uma vista nativa por cima do HTML: esconde-a quando há algo à frente. */
  const updateExamView = () => bridge.exam.setVisible(examUrlOpen && !locked && !dialogOpen)

  function showMessage(html: string, kind = "") {
    const item = document.createElement("div")
    item.className = `message ${kind}`
    item.setAttribute("role", "alert")
    item.innerHTML = `${html}<button type="button">OK</button>`
    item.querySelector("button")!.onclick = () => item.remove()
    $("#messages").prepend(item)
    while ($("#messages").children.length > 3) $("#messages").lastElementChild?.remove()
  }

  function askToLeave() {
    dialogOpen = true
    $("#leave-dialog").classList.remove("hidden")
    updateExamView()
  }
  $("#leave").onclick = askToLeave
  $("#leave-from-lock").onclick = askToLeave
  $("#leave-cancel").onclick = () => {
    dialogOpen = false
    $("#leave-dialog").classList.add("hidden")
    updateExamView()
  }
  $("#leave-confirm").onclick = () => void endExam("left")
  $("#unlock-self").onclick = () => void exam?.leaveLock()
  $("#toggle-share").onclick = async () => {
    const button = $("#toggle-share") as HTMLButtonElement
    button.disabled = true
    await exam?.setSharing(!exam.sharing)
    button.disabled = false
  }

  const stopBlocked = bridge.exam.onBlocked((host) =>
    showMessage(`<strong>Bloqueado:</strong><span>${esc(host)} não faz parte da prova.</span>`, "blocked"),
  )
  const stopLeaveRequests = bridge.onLeaveRequested(askToLeave) // fechar a janela também pergunta
  cleanupExam = () => {
    stopBlocked()
    stopLeaveRequests()
  }

  await bridge.lockdown(true)

  exam = new ExamSession(supabase, bridge, info, {
    onLock(next) {
      if (next === locked) return
      locked = next
      $("#lock").classList.toggle("hidden", !locked)
      void bridge.hardLock(locked)
      updateExamView()
    },
    onMessage(text) {
      showMessage(`<strong>Professor:</strong><span>${esc(text)}</span>`)
      bridge.attention()
    },
    async onOpenUrl(url) {
      examUrlOpen = await bridge.exam.open(url)
      $("#waiting").classList.toggle("hidden", examUrlOpen)
      updateExamView()
    },
    onConnection(online) {
      $("#connection").innerHTML = online
        ? `<span class="dot ok"></span>Ligado`
        : `<span class="dot bad"></span>Sem ligação`
    },
    onSharing(sharing) {
      $("#sharing").innerHTML = sharing
        ? `<span class="dot live"></span>O professor está a ver o seu ecrã`
        : `<span class="dot"></span>Ecrã não partilhado`
      $("#toggle-share").textContent = sharing ? "Parar partilha" : "Partilhar ecrã"
    },
    onEnded(reason) {
      void endExam(reason)
    },
  })
  await exam.start()
}

async function endExam(reason: EndReason) {
  const current = exam
  exam = null
  cleanupExam?.()
  cleanupExam = null
  let notified = true
  if (reason === "left" && current) {
    notified = await current.leave() // para a transmissão já e avisa o professor (no máximo 3 s)
    if (!notified) localStorage.setItem(PENDING_LEAVE_KEY, current.turmaId)
  } else {
    void current?.stop().catch((error) => console.warn("Erro ao fechar a sessão", error))
  }
  bridge.exam.close()
  await bridge.lockdown(false)
  showJoin(
    reason === "ended"
      ? "O professor encerrou a sessão. Já pode fechar a app."
      : reason === "removed"
        ? "O professor removeu-o da sala."
        : notified
          ? "Saiu da supervisão. A partilha do ecrã parou e o professor foi avisado."
          : "Saiu da supervisão e a partilha do ecrã parou. Sem ligação ao servidor: o professor vê «sem sinal» e recebe o aviso de saída quando a internet voltar (mantenha a app aberta).",
  )
}

// ─── Aviso de saída pendente (saiu sem rede) ────────────────────────────────

let flushingLeave = false
async function flushPendingLeave() {
  const turmaId = localStorage.getItem(PENDING_LEAVE_KEY)
  if (!turmaId || !session || flushingLeave) return
  flushingLeave = true
  try {
    await leaveSupervision(supabase, turmaId)
    localStorage.removeItem(PENDING_LEAVE_KEY)
    const notice = document.querySelector(".notice")
    if (notice?.textContent?.includes("Sem ligação")) notice.textContent = "A ligação voltou: o professor já foi avisado de que saiu da supervisão."
  } catch {
    // ainda sem rede: tenta outra vez mais tarde
  } finally {
    flushingLeave = false
  }
}

// ─── Arranque ───────────────────────────────────────────────────────────────

async function route() {
  if (exam) return // mudanças de sessão (ex.: renovar o token) não tiram o aluno da prova
  if (!session) return showLogin()
  try {
    const role = await fetchMyRole(supabase)
    if (role === "professor") return showWrongRole()
    if (!role) await saveMyRole(supabase, "aluno")
    showJoin()
    void flushPendingLeave()
  } catch (err) {
    showError(errorMessage(err, "Não foi possível ler a conta. Verifique a ligação à internet."))
  }
}

if (!configured) {
  showConfigMissing()
} else {
  window.addEventListener("online", () => void flushPendingLeave())
  setInterval(() => void flushPendingLeave(), 15_000)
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
