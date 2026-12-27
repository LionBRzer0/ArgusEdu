import { createClient, type Session } from "@supabase/supabase-js"
import type { StudentSession } from "@/lib/classroom-data"
import { fetchMyRole, fetchMyTurmas, forgetTurma, joinTurma, leaveSupervision, saveMyRole, type MyTurma } from "@/lib/classroom-db"
import { OAUTH_REDIRECT_URL, type ArgusBridge } from "../shared/bridge"
import { ClassroomScreen } from "./classroom"
import { ExamSession, type EndReason } from "./exam-session"
import { Home } from "./home"
import { applyAppearance, PersonalStore } from "./local"
import { $, brand, errorMessage, esc, formatCode, root, screen } from "./ui"

declare global {
  interface Window {
    argus: ArgusBridge
  }
}

const bridge = window.argus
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
let classroom: ClassroomScreen | null = null
let home: Home | null = null

bridge.onDeepLink((code) => {
  pendingCode = code
  home?.setCode(code)
})

const googleIcon = `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38z"/></svg>`

// ─── Ecrãs ──────────────────────────────────────────────────────────────────

function showConfigMissing() {
  screen(`<h1>Configuração em falta</h1>
    <p class="muted">Esta versão da app foi compilada sem o endereço do Supabase.
    Crie <code>student-app/.env</code> (veja <code>.env.example</code>) e volte a compilar.</p>`)
}

function showLogin(error?: string) {
  root.innerHTML = `<main class="welcome">
      <section class="welcome-text">
        ${brand}
        <h1>As suas aulas e provas, num só sítio</h1>
        <ul>
          <li><strong>Entre com um clique</strong><span>As suas turmas ficam no menu e mostram quais estão abertas.</span></li>
          <li><strong>Tudo à mão durante a prova</strong><span>Tempo que falta, notas, calculadora e perguntas ao professor.</span></li>
          <li><strong>Sai quando quiser</strong><span>Vê sempre o que é partilhado. Fora da sala, nada é partilhado.</span></li>
        </ul>
      </section>
      <section class="card">
        <h2>Entrar como aluno</h2>
        <p class="muted">Use a sua conta Google. O login abre no navegador; depois volte a esta janela.</p>
        <button id="google" class="btn-google">${googleIcon}Entrar com Google</button>
        ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
        <button id="quit" class="btn-ghost">Fechar</button>
      </section>
    </main>`
  $("#quit").onclick = () => bridge.quit()
  $("#google").onclick = async () => {
    const button = $<HTMLButtonElement>("#google")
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
      showHome()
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

function personalStore() {
  return new PersonalStore(session?.user.id ?? "sem-conta")
}

function closeHome() {
  home?.dispose()
  home = null
}

/** Menu inicial: turmas, código da sala, notas, estudo e definições. */
function showHome(notice?: string, error?: string) {
  closeHome()
  const user = session?.user
  const meta = (user?.user_metadata ?? {}) as { full_name?: string; name?: string }
  const email = user?.email ?? ""
  home = new Home(
    {
      name: meta.full_name || meta.name || email || "Aluno",
      email,
      store: personalStore(),
      initialCode: pendingCode,
      loadTurmas: () => fetchMyTurmas(supabase),
      forgetTurma: (id) => forgetTurma(supabase, id),
      enter: showConsent,
      signOut: () => void supabase.auth.signOut(),
      quit: () => bridge.quit(),
    },
    notice,
    error,
  )
}

/** Antes de entrar: o aluno vê exatamente o que é partilhado, com quem, e como sair. Só entra se aceitar. */
function showConsent(code: string, turma?: MyTurma) {
  closeHome()
  screen(
    `<div class="stack">
      <h1>Antes de entrar ${turma ? `em ${esc(turma.name)}` : `na sala ${esc(code)}`}</h1>
      <p class="muted">Enquanto estiver na sala, os professores desta turma veem:</p>
      <ul class="consent">
        <li><strong>O seu ecrã, ao vivo</strong> (o ecrã inteiro, não só esta app). Não é gravado.</li>
        <li><strong>Se está nesta janela</strong> ou se mudou para outra / minimizou.</li>
        <li><strong>Se está ligado</strong>, o seu nome e o email da conta Google.</li>
        <li><strong>Se tem uma ferramenta de IA aberta</strong>, só quando o professor liga o bloqueio de IA${turma?.restrictAi ? " (está ligado nesta sala)" : ""}.
        A app compara, neste computador, os títulos das janelas abertas com uma lista de nomes (ChatGPT, Gemini, Copilot…).
        O professor recebe só o nome da ferramenta, nunca os títulos nem a lista de janelas. A app mostra-lhe sempre o mesmo aviso a si.</li>
      </ul>
      <p class="muted">Durante 30 dias, os professores da turma podem consultar um registo com a hora a que entrou, saiu, mudou de janela,
      parou a partilha, pediu ajuda ou teve uma ferramenta de IA aberta.</p>
      <p class="muted">Não é recolhido mais nada: nem câmara, nem microfone, nem ficheiros, nem histórico, nem o que escreve.</p>
      <p class="muted"><strong>Pode sair quando quiser</strong> com o botão «Sair da supervisão» (sempre visível)
      ou fechando a janela. Também pode parar a partilha do ecrã ou sair de um bloqueio. O professor é avisado.
      Ao sair, ou quando o tempo da aula acaba, a app deixa de transmitir na hora.</p>
      <button id="accept" class="btn-primary">Aceito, entrar na sala</button>
      <button id="back" class="btn-ghost">Voltar</button>
    </div>`,
    true,
  )
  $("#back").onclick = () => showHome()
  $("#accept").onclick = async () => {
    const button = $<HTMLButtonElement>("#accept")
    button.disabled = true
    $<HTMLButtonElement>("#back").disabled = true
    button.textContent = "A entrar…"
    try {
      const joined = await joinTurma(supabase, code)
      // Voltou a entrar na turma de onde saiu sem rede: esse aviso já não faz sentido
      if (localStorage.getItem(PENDING_LEAVE_KEY) === joined.turmaId) localStorage.removeItem(PENDING_LEAVE_KEY)
      pendingCode = ""
      await startExam(joined)
    } catch (err) {
      pendingCode = code // para corrigir o código sem o voltar a escrever
      showHome(undefined, errorMessage(err, "Não foi possível entrar na turma."))
    }
  }
}

// ─── Aula ou prova ──────────────────────────────────────────────────────────

async function startExam(info: StudentSession) {
  const view = new ClassroomScreen(bridge, info, personalStore(), {
    leave: () => void endExam("left"),
    leaveLock: () => void exam?.leaveLock(),
    setSharing: async (on) => exam?.setSharing(on),
    setHand: async (raised) => exam?.setHand(raised),
    ask: async (text) => exam?.ask(text),
  })
  classroom = view
  await bridge.lockdown(true)
  exam = new ExamSession(supabase, bridge, info, {
    onLock: (locked) => view.setLocked(locked),
    onMessage: (text) => view.teacherMessage(text),
    onOpenUrl: (url) => void view.openUrl(url),
    onConnection: (online) => view.setOnline(online),
    onSharing: (sharing) => view.setSharingState(sharing),
    onState: (state) => view.setState(state),
    onAi: (service, reported) => view.setAi(service, reported),
    onConversation: (messages) => view.setConversation(messages),
    onEnded: (reason) => void endExam(reason),
  })
  await exam.start()
}

async function endExam(reason: EndReason) {
  const current = exam
  const view = classroom
  exam = null
  classroom = null
  view?.dispose()
  let notified = true
  if (reason === "left" && current) {
    notified = await current.leave() // para a transmissão já e avisa o professor (no máximo 3 s)
    if (!notified) localStorage.setItem(PENDING_LEAVE_KEY, current.turmaId)
  } else {
    void current?.stop().catch((error) => console.warn("Erro ao fechar a sessão", error))
  }
  bridge.exam.close()
  await bridge.lockdown(false)
  const minutes = view?.minutesPresent ?? 0
  const present = minutes > 0 ? ` Esteve ${minutes} min na sala.` : ""
  showHome(
    reason === "ended"
      ? `A sessão terminou e a partilha do ecrã parou.${present} As suas notas ficaram no menu Notas.`
      : reason === "removed"
        ? "O professor removeu-o da sala. A partilha do ecrã parou."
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
  closeHome()
  if (!session) return showLogin()
  try {
    const role = await fetchMyRole(supabase)
    if (role === "professor") return showWrongRole()
    if (!role) await saveMyRole(supabase, "aluno")
    showHome()
    void flushPendingLeave()
  } catch (err) {
    showError(errorMessage(err, "Não foi possível ler a conta. Verifique a ligação à internet."))
  }
}

applyAppearance()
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
