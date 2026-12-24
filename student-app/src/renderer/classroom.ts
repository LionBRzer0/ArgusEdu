import type { StudentSession } from "@/lib/classroom-data"
import type { HeartbeatResult, PrivateMessage } from "@/lib/classroom-db"
import type { ArgusBridge } from "../shared/bridge"
import { mountCalculator } from "./calculator"
import type { PersonalStore, QuestionState } from "./local"
import { $, brand, errorMessage, esc, formatDuration, formatElapsed, formatMoment, formatTime, icon, root, type IconName } from "./ui"

type ToolId = "professor" | "materiais" | "questoes" | "notas" | "calculadora"

const TOOLS: { id: ToolId; label: string; icon: IconName }[] = [
  { id: "professor", label: "Professor", icon: "chat" },
  { id: "materiais", label: "Materiais", icon: "folder" },
  { id: "questoes", label: "Questões", icon: "grid" },
  { id: "notas", label: "Notas", icon: "notes" },
  { id: "calculadora", label: "Calculadora", icon: "calculator" },
]

/** Avisos automáticos quando falta este tempo (minutos). */
const TIME_WARNINGS = [10, 5, 1]

export type ClassroomActions = {
  leave: () => void
  leaveLock: () => void
  setSharing: (on: boolean) => Promise<void>
  setHand: (raised: boolean) => Promise<void>
  ask: (text: string) => Promise<void>
}

/** Ecrã da aula ou prova: o que o professor vê, o tempo, a página da prova e as ferramentas do aluno. */
export class ClassroomScreen {
  private tool: ToolId | null = null
  private view: "resumo" | "prova" = "resumo"
  private pageOpen = false
  private locked = false
  private dialogOpen = false
  private sharing = false
  private online = true
  private handRaised = false
  private ai: string | null = null
  private state: HeartbeatResult | null = null
  /** Hora do servidor menos a hora deste PC. */
  private clockOffset = 0
  private warned = new Set<number>()
  private links: string[] = []
  private notices: { text: string; at: Date }[] = []
  private conversation: PrivateMessage[] = []
  private unread = 0
  private readonly timer: ReturnType<typeof setInterval>
  private readonly cleanups: (() => void)[] = []
  private readonly joinedAt = Date.now()

  constructor(
    private readonly bridge: ArgusBridge,
    private readonly info: StudentSession,
    private readonly store: PersonalStore,
    private readonly actions: ClassroomActions,
  ) {
    root.innerHTML = `
    <header class="exam-header" id="header">
      <div class="exam-bar">
        ${brand}
        <div class="grow">
          <div class="title">${esc(info.turmaName)}</div>
          <div class="muted small">${esc(info.name)} · Mesa ${esc(info.desk)}</div>
        </div>
        <span class="pill clock" id="clock"></span>
        <span class="pill" id="sharing"><span class="dot"></span>A preparar o ecrã…</span>
        <button type="button" id="toggle-share" class="btn-ghost small">Parar partilha</button>
        <span class="pill" id="connection"><span class="dot ok"></span>Ligado</span>
        <button type="button" id="leave" class="btn-leave small">Sair da supervisão</button>
      </div>
      <div class="messages" id="messages"></div>
    </header>
    <main class="overview" id="waiting">
      <section class="time-block">
        <p class="muted" id="time-label">A decorrer há</p>
        <p class="big-clock" id="time-value">0:00</p>
        <div class="progress hidden" id="progress"><div></div></div>
        <p class="muted" id="time-note"></p>
      </section>
      <section class="next-step">
        <h2 id="page-title">À espera do professor</h2>
        <p class="muted" id="page-text">A página da prova ou da aula abre aqui assim que o professor a enviar.</p>
        <div class="actions">
          <button type="button" id="show-page" class="btn-primary hidden">Abrir a página</button>
          <button type="button" id="hand" class="btn-ghost" aria-pressed="false">${icon("hand")}<span>Levantar a mão</span></button>
          <button type="button" id="open-ask" class="btn-ghost">${icon("chat")}Perguntar ao professor</button>
        </div>
      </section>
      <section class="seen">
        <h2>O que o professor vê agora</h2>
        <ul id="seen"></ul>
        <p class="muted small">Pode parar a partilha ou sair quando quiser. O professor é avisado.</p>
      </section>
    </main>
    <aside class="tool-panel hidden" id="tool-panel" aria-labelledby="tool-title">
      <div class="tool-head"><h2 id="tool-title"></h2><button type="button" id="close-tool" class="icon-button" aria-label="Fechar">${icon("close")}</button></div>
      <div class="tool-body" id="tool-body"></div>
    </aside>
    <nav class="rail" id="rail" aria-label="Ferramentas">
      <button type="button" data-view="resumo">${icon("overview")}<span>Resumo</span></button>
      <button type="button" data-view="prova" disabled>${icon("page")}<span>Página</span></button>
      <hr />
      ${TOOLS.map((t) => `<button type="button" data-tool="${t.id}" aria-expanded="false">${icon(t.icon)}<span>${t.label}</span><b class="badge hidden"></b></button>`).join("")}
    </nav>
    <section class="lock hidden" id="lock" role="alertdialog" aria-labelledby="lock-title">
      <h2 id="lock-title">Ecrã bloqueado</h2>
      <p class="muted">O professor bloqueou o seu ecrã. Aguarde as instruções.</p>
      <p class="lock-clock" id="lock-clock"></p>
      <div class="lock-messages" id="lock-messages"></div>
      <div class="row">
        <button type="button" id="unlock-self" class="btn-ghost">Sair do bloqueio</button>
        <button type="button" id="leave-from-lock" class="btn-leave">Sair da supervisão</button>
      </div>
      <p class="muted small">Enquanto o ecrã está bloqueado, a app fica por cima de tudo e volta logo à frente. Pode sair do bloqueio a qualquer momento: o professor é avisado.</p>
    </section>
    <section class="dialog hidden" id="leave-dialog" role="alertdialog" aria-labelledby="leave-title">
      <div class="card">
        <h1 id="leave-title">Sair da supervisão?</h1>
        <p class="muted">A partilha do ecrã para na hora e o professor é avisado de que saiu. Pode voltar a entrar no menu inicial, enquanto a sala estiver aberta.</p>
        <button type="button" id="leave-confirm" class="btn-leave">Sair da supervisão</button>
        <button type="button" id="leave-cancel" class="btn-ghost">Continuar na sala</button>
      </div>
    </section>`

    const measured = new ResizeObserver(() => this.layout())
    for (const id of ["#header", "#rail", "#tool-panel"]) measured.observe($(id))
    this.cleanups.push(() => measured.disconnect())

    $("#leave").onclick = () => this.askToLeave()
    $("#leave-from-lock").onclick = () => this.askToLeave()
    $("#leave-cancel").onclick = () => {
      this.dialogOpen = false
      $("#leave-dialog").classList.add("hidden")
      this.updatePage()
    }
    $("#leave-confirm").onclick = () => actions.leave()
    $("#unlock-self").onclick = () => actions.leaveLock()
    $("#toggle-share").onclick = () => void this.toggleSharing()
    $("#hand").onclick = () => void this.toggleHand()
    $("#open-ask").onclick = () => this.openTool("professor")
    $("#show-page").onclick = () => this.setView("prova")
    $("#close-tool").onclick = () => this.openTool(null)
    $("#rail").onclick = (event) => {
      const { tool, view } = (event.target as HTMLElement).closest<HTMLElement>("button")?.dataset ?? {}
      if (tool) this.openTool(tool === this.tool ? null : (tool as ToolId))
      if (view) this.setView(view as "resumo" | "prova")
    }

    this.cleanups.push(
      bridge.exam.onBlocked(({ host, ai }) => {
        if (ai) this.message(`<strong>IA bloqueada:</strong><span>${esc(ai)} (${esc(host)}) não abre durante esta sessão.</span>`, "blocked")
        else this.message(`<strong>Bloqueado:</strong><span>${esc(host)} não faz parte da prova.</span>`, "blocked")
      }),
      bridge.onLeaveRequested(() => this.askToLeave()), // fechar a janela também pergunta
    )
    this.timer = setInterval(() => this.tick(), 500)
    this.layout()
    this.tick()
    this.renderSeen()
    this.setView("resumo")
  }

  dispose() {
    clearInterval(this.timer)
    for (const cleanup of this.cleanups) cleanup()
  }

  get minutesPresent() {
    return Math.round((Date.now() - this.joinedAt) / 60_000)
  }

  // ─── O que vem da sessão ──────────────────────────────────────────────────

  setLocked(locked: boolean) {
    if (locked === this.locked) return
    this.locked = locked
    $("#lock").classList.toggle("hidden", !locked)
    $("#lock-messages").replaceChildren()
    void this.bridge.hardLock(locked)
    this.updatePage()
  }

  teacherMessage(text: string) {
    this.notices.push({ text, at: new Date() })
    this.message(`<strong>Professor:</strong><span>${esc(text)}</span>`)
    if (this.locked) {
      const line = document.createElement("p")
      line.textContent = text
      $("#lock-messages").replaceChildren(line)
    }
    this.bridge.attention()
    this.noteUnread()
  }

  async openUrl(url: string) {
    if (!(await this.bridge.exam.open(url))) return
    if (!this.links.includes(url)) this.links.push(url)
    this.pageOpen = true
    $<HTMLButtonElement>('[data-view="prova"]').disabled = false
    $("#page-title").textContent = "Página enviada pelo professor"
    $("#page-text").textContent = url
    $("#show-page").classList.remove("hidden")
    this.setView("prova")
    if (this.tool === "materiais") this.renderTool()
  }

  setOnline(online: boolean) {
    this.online = online
    $("#connection").innerHTML = online ? `<span class="dot ok"></span>Ligado` : `<span class="dot bad"></span>Sem ligação`
    this.renderSeen()
  }

  setSharingState(sharing: boolean) {
    this.sharing = sharing
    $("#sharing").innerHTML = sharing
      ? `<span class="dot live"></span>O professor está a ver o seu ecrã`
      : `<span class="dot"></span>Ecrã não partilhado`
    $("#toggle-share").textContent = sharing ? "Parar partilha" : "Partilhar ecrã"
    this.renderSeen()
  }

  setState(state: HeartbeatResult) {
    const before = this.state
    this.state = state
    if (state.serverNow) this.clockOffset = Date.parse(state.serverNow) - Date.now()
    if (state.restrictAi && !before?.restrictAi)
      this.message(
        `<strong>Bloqueio de IA ligado.</strong><span>A app verifica neste computador se há uma ferramenta de IA aberta e avisa o professor só com o nome dela. Feche-as agora.</span>`,
      )
    if (before && !state.restrictAi && before.restrictAi) this.message(`<strong>Bloqueio de IA desligado.</strong><span>A app deixou de verificar.</span>`)
    if (state.endsAt !== before?.endsAt) {
      // Os avisos que já passaram à entrada (ou depois de prolongar) não se repetem
      const left = this.timeLeft()
      this.warned = new Set(left === null ? [] : TIME_WARNINGS.filter((m) => left <= m * 60_000))
      if (before) {
        this.message(
          state.endsAt
            ? `<strong>Novo tempo:</strong><span>termina ${formatMoment(state.endsAt)}.</span>`
            : `<strong>Sem hora de fim:</strong><span>o professor encerra quando quiser.</span>`,
        )
      }
    }
    if (!state.allowCalculator && this.tool === "calculadora") this.openTool(null)
    $('[data-tool="calculadora"]').classList.toggle("hidden", !state.allowCalculator)
    this.setHandState(state.handRaised)
    // Só com o início da sessão confirmado se sabe a que sessão pertencem as notas e as questões
    if (!before && (this.tool === "notas" || this.tool === "questoes")) this.renderTool()
    this.tick()
    this.renderSeen()
  }

  setAi(service: string | null, reported: boolean) {
    const changed = service !== this.ai
    this.ai = service
    let warning = root.querySelector<HTMLElement>("#ai-warning")
    if (!service) {
      warning?.remove()
    } else {
      if (!warning) {
        warning = document.createElement("div")
        warning.id = "ai-warning"
        warning.className = "message blocked"
        warning.setAttribute("role", "alert")
        $("#messages").prepend(warning)
      }
      const text = reported
        ? `O professor foi avisado de que tem ${service} aberto. Feche essa janela e o aviso desaparece.`
        : `Tem ${service} aberto. Feche essa janela agora para o professor não ser avisado.`
      if (warning.textContent !== text) warning.textContent = text
      if (changed) this.bridge.attention()
    }
    this.renderSeen()
  }

  setConversation(messages: PrivateMessage[]) {
    const before = this.conversation.filter((m) => m.fromTeacher).length
    this.conversation = messages
    const replies = messages.filter((m) => m.fromTeacher)
    if (replies.length > before) {
      const last = replies[replies.length - 1]
      if (this.tool !== "professor") this.message(`<strong>${esc(last.author || "Professor")}:</strong><span>${esc(last.text)}</span>`)
      this.bridge.attention()
      this.noteUnread()
    } else if (this.tool === "professor") this.renderThread()
  }

  // ─── Disposição ───────────────────────────────────────────────────────────

  /** A página da prova é uma vista nativa por cima do HTML: fica no espaço que sobra. */
  private layout() {
    const top = $("#header").offsetHeight
    const panel = $("#tool-panel")
    document.documentElement.style.setProperty("--header", `${top}px`)
    this.bridge.setInsets(top, $("#rail").offsetWidth + (this.tool ? panel.offsetWidth : 0))
  }

  private updatePage() {
    this.bridge.exam.setVisible(this.pageOpen && this.view === "prova" && !this.locked && !this.dialogOpen)
  }

  private setView(view: "resumo" | "prova") {
    this.view = view === "prova" && !this.pageOpen ? "resumo" : view
    $("#waiting").classList.toggle("hidden", this.view === "prova")
    for (const b of root.querySelectorAll<HTMLElement>("[data-view]")) {
      if (b.dataset.view === this.view) b.setAttribute("aria-current", "true")
      else b.removeAttribute("aria-current")
    }
    this.updatePage()
  }

  private askToLeave() {
    this.dialogOpen = true
    $("#leave-dialog").classList.remove("hidden")
    $("#leave-cancel").focus()
    this.updatePage()
  }

  private message(html: string, kind = "") {
    const item = document.createElement("div")
    item.className = `message ${kind}`
    item.setAttribute("role", "alert")
    item.innerHTML = `${html}<button type="button">OK</button>`
    item.querySelector("button")!.onclick = () => item.remove()
    $("#messages").prepend(item)
    const extra = [...$("#messages").children].filter((c) => c.id !== "ai-warning").slice(3)
    for (const old of extra) old.remove()
  }

  private async toggleSharing() {
    const button = $<HTMLButtonElement>("#toggle-share")
    button.disabled = true
    await this.actions.setSharing(!this.sharing)
    button.disabled = false
  }

  private async toggleHand() {
    const button = $<HTMLButtonElement>("#hand")
    const next = !this.handRaised
    button.disabled = true
    try {
      await this.actions.setHand(next)
      this.setHandState(next)
    } catch (error) {
      this.message(`<span>${esc(errorMessage(error, "Não foi possível avisar o professor. Tente outra vez."))}</span>`, "blocked")
    }
    button.disabled = false
  }

  private setHandState(raised: boolean) {
    this.handRaised = raised
    const button = $("#hand")
    button.setAttribute("aria-pressed", String(raised))
    button.querySelector("span")!.textContent = raised ? "Baixar a mão" : "Levantar a mão"
    this.renderSeen()
  }

  private renderSeen() {
    const rows: [boolean, string][] = [
      [this.sharing, this.sharing ? "O seu ecrã, ao vivo" : "Sem ecrã: a partilha está parada"],
      [this.online, this.online ? "Que está ligado e se esta janela está à frente" : "Sem ligação: o professor deixa de ter sinal"],
    ]
    if (this.state?.restrictAi) rows.push([!this.ai, this.ai ? `Ferramenta de IA aberta: ${this.ai}` : "Nenhuma ferramenta de IA aberta"])
    if (this.handRaised) rows.push([true, "Que levantou a mão"])
    const html = rows.map(([ok, text]) => `<li><span class="dot ${ok ? "ok" : "bad"}"></span>${esc(text)}</li>`).join("")
    if ($("#seen").innerHTML !== html) $("#seen").innerHTML = html
  }

  // ─── Tempo ────────────────────────────────────────────────────────────────

  private now() {
    return Date.now() + this.clockOffset
  }

  private timeLeft() {
    return this.state?.endsAt ? Date.parse(this.state.endsAt) - this.now() : null
  }

  private tick() {
    const left = this.timeLeft()
    const started = this.state?.startedAt ? Date.parse(this.state.startedAt) : this.joinedAt + this.clockOffset
    const elapsed = this.now() - started
    const kind = this.state?.examMode ? "Prova" : "Aula"
    const set = (id: string, text: string) => {
      if ($(id).textContent !== text) $(id).textContent = text
    }

    if (left === null) {
      set("#clock", formatTime(this.now()))
      set("#time-label", `${kind} a decorrer há`)
      set("#time-value", formatElapsed(elapsed))
      set("#time-note", `Começou ${formatMoment(started)}. O professor não marcou hora de fim.`)
    } else {
      set("#clock", left > 0 ? `Faltam ${formatDuration(left)}` : "A terminar…")
      set("#time-label", left > 0 ? "Tempo que falta" : "Tempo terminado")
      set("#time-value", formatDuration(left))
      set("#time-note", `Começou ${formatMoment(started)} e termina ${formatMoment(this.state!.endsAt!)}. No fim, tudo para sozinho.`)
      const total = left + elapsed
      $("#progress > div").style.width = `${Math.min(100, Math.max(0, total > 0 ? (elapsed / total) * 100 : 100))}%`
      for (const minutes of TIME_WARNINGS) {
        if (left > minutes * 60_000 || left <= 0 || this.warned.has(minutes)) continue
        this.warned.add(minutes)
        this.message(`<strong>Tempo:</strong><span>${minutes === 1 ? "falta 1 minuto" : `faltam ${minutes} minutos`}.</span>`)
        break
      }
    }
    const urgent = left !== null && left <= 5 * 60_000
    $("#clock").classList.toggle("urgent", urgent)
    $("#time-value").classList.toggle("urgent", urgent)
    $("#progress").classList.toggle("hidden", left === null)
    set("#lock-clock", left === null ? "" : `Faltam ${formatDuration(left)}`)
  }

  // ─── Ferramentas ──────────────────────────────────────────────────────────

  private noteUnread() {
    if (this.tool === "professor") return this.renderThread()
    this.unread++
    this.renderBadge()
  }

  private renderBadge() {
    const badge = $('[data-tool="professor"] .badge')
    badge.textContent = String(this.unread)
    badge.classList.toggle("hidden", this.unread === 0)
  }

  private openTool(tool: ToolId | null) {
    this.tool = tool
    $("#tool-panel").classList.toggle("hidden", tool === null)
    root.classList.toggle("with-tool", tool !== null)
    for (const b of root.querySelectorAll<HTMLElement>("[data-tool]")) b.setAttribute("aria-expanded", String(b.dataset.tool === tool))
    if (tool) this.renderTool()
    this.layout()
  }

  private renderTool() {
    const body = $("#tool-body")
    $("#tool-title").textContent = TOOLS.find((t) => t.id === this.tool)?.label ?? ""
    body.onclick = null
    if (this.tool === "calculadora") {
      mountCalculator(body)
      $(".calc-input", body).focus()
    } else if (this.tool === "materiais") this.renderMaterials(body)
    else if (this.tool === "professor") this.renderTeacher(body)
    else if (!this.state) body.innerHTML = `<p class="muted">A ligar à sala…</p>`
    else if (this.tool === "notas") this.renderNotes(body)
    else this.renderQuestions(body)
  }

  /** Cada sessão tem as suas notas e questões: numa prova começa sempre em branco. */
  private get sessionId() {
    return `${this.info.turmaId}:${this.state?.startedAt ?? ""}`
  }

  private renderNotes(body: HTMLElement) {
    const id = this.sessionId
    const day = new Date(this.state?.startedAt ?? Date.now()).toLocaleDateString("pt-PT", { day: "numeric", month: "long" })
    body.innerHTML = `<textarea id="session-notes" class="field fill" placeholder="Rascunho, ideias, contas…" aria-label="Notas desta sessão">${esc(this.store.note(id)?.text ?? "")}</textarea>
      <p class="muted small">Ficam só neste computador e encontra-as depois no menu Notas. Lembre-se: com o ecrã partilhado, o professor vê o que está à vista.</p>`
    const text = $<HTMLTextAreaElement>("#session-notes")
    text.oninput = () => this.store.saveNote({ id, turmaId: this.info.turmaId, title: `${this.info.turmaName}, ${day}`, text: text.value })
    text.focus()
  }

  private renderQuestions(body: HTMLElement) {
    const states = this.store.questions(this.sessionId)
    const save = (next: QuestionState[]) => {
      this.store.saveQuestions(this.sessionId, next)
      this.renderQuestions(body)
    }
    const count = (s: QuestionState) => states.filter((x) => x === s).length
    const label = { "": "por fazer", done: "feita", review: "para rever" }
    body.innerHTML = `<label for="question-count">Quantas questões tem a prova?</label>
      <input id="question-count" class="field" type="number" min="0" max="100" value="${states.length || ""}" placeholder="Ex.: 20" />
      ${
        states.length
          ? `<p>${count("done")} feitas, ${count("review")} para rever, ${count("")} por fazer</p>
        <div class="questions">${states.map((s, i) => `<button type="button" data-q="${i}" class="${s}" aria-label="Questão ${i + 1}, ${label[s]}">${i + 1}</button>`).join("")}</div>
        <p class="muted small">Carregue uma vez para «feita», duas para «rever». Só serve para se orientar: não envia respostas.</p>`
          : `<p class="muted">Marque aqui as questões que já fez e as que quer rever antes de entregar.</p>`
      }`
    const input = $<HTMLInputElement>("#question-count")
    input.onchange = () => {
      const total = Math.max(0, Math.min(100, Math.floor(Number(input.value) || 0)))
      save(Array.from({ length: total }, (_, i) => states[i] ?? ""))
    }
    body.onclick = (event) => {
      const index = (event.target as HTMLElement).closest<HTMLElement>("[data-q]")?.dataset.q
      if (index === undefined) return
      const next = { "": "done", done: "review", review: "" } as const
      save(states.map((s, i) => (i === Number(index) ? next[s] : s)))
      $(`[data-q="${index}"]`).focus()
    }
  }

  private renderMaterials(body: HTMLElement) {
    body.innerHTML = this.links.length
      ? `<div class="actions"><button type="button" class="icon-button" data-nav="back" aria-label="Recuar">${icon("back")}</button>
          <button type="button" class="icon-button" data-nav="forward" aria-label="Avançar">${icon("forward")}</button>
          <button type="button" class="icon-button" data-nav="reload" aria-label="Recarregar a página" title="Recarregar pode apagar respostas por enviar">${icon("reload")}</button></div>
        <p class="muted small">Recarregar ou abrir outra página pode apagar respostas que ainda não enviou.</p>
        <h3>Enviados pelo professor</h3>
        <div class="link-list">${this.links.map((l, i) => `<button type="button" data-link="${i}">${esc(l.replace(/^https?:\/\/(www\.)?/, ""))}</button>`).join("")}</div>`
      : `<p class="muted">As páginas que o professor enviar ficam aqui, para voltar a abri-las quando precisar.</p>`
    body.onclick = (event) => {
      const { nav, link } = (event.target as HTMLElement).closest<HTMLElement>("button")?.dataset ?? {}
      if (nav) {
        this.bridge.exam.navigate(nav as "back" | "forward" | "reload")
        this.setView("prova")
      }
      if (link) void this.openUrl(this.links[Number(link)])
    }
  }

  private renderTeacher(body: HTMLElement) {
    body.innerHTML = `<div class="thread" id="thread" aria-live="polite"></div>
      <form id="ask" class="ask"><textarea id="ask-text" class="field" rows="2" maxlength="1000" placeholder="Escreva uma pergunta" aria-label="Pergunta ao professor"></textarea>
      <button type="submit" class="btn-primary">Enviar</button><p id="ask-error" class="error" role="alert"></p>
      <p class="muted small">Só os professores desta turma leem.</p></form>`
    this.renderThread()
    const text = $<HTMLTextAreaElement>("#ask-text")
    const form = $<HTMLFormElement>("#ask")
    text.focus()
    text.onkeydown = (event) => {
      if (event.key !== "Enter" || event.shiftKey) return
      event.preventDefault()
      form.requestSubmit()
    }
    form.onsubmit = async (event) => {
      event.preventDefault()
      const value = text.value.trim()
      const button = $<HTMLButtonElement>("button", form)
      if (!value || button.disabled) return
      button.disabled = true
      const problem = $("#ask-error", form)
      problem.textContent = ""
      try {
        await this.actions.ask(value)
        text.value = ""
      } catch (error) {
        console.warn("Pergunta não enviada", error)
        problem.textContent = "Não foi possível enviar. Verifique a ligação e tente outra vez."
      }
      button.disabled = false
    }
  }

  private renderThread() {
    this.unread = 0
    this.renderBadge()
    const thread = root.querySelector<HTMLElement>("#thread")
    if (!thread) return
    const items = [
      ...this.notices.map((n) => ({ at: n.at.toISOString(), who: "Aviso do professor", text: n.text, mine: false })),
      ...this.conversation.map((m) => ({ at: new Date(m.at).toISOString(), who: m.fromTeacher ? m.author || "Professor" : "Eu", text: m.text, mine: !m.fromTeacher })),
    ].sort((a, b) => a.at.localeCompare(b.at))
    thread.innerHTML = items.length
      ? items.map((m) => `<div class="bubble${m.mine ? " mine" : ""}"><span class="muted small">${esc(m.who)} · ${formatTime(m.at)}</span><p>${esc(m.text)}</p></div>`).join("")
      : `<p class="muted">Os avisos do professor e as suas perguntas aparecem aqui.</p>`
    thread.scrollTop = thread.scrollHeight
  }
}
