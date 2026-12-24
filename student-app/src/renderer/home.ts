import type { MyTurma } from "@/lib/classroom-db"
import { mountCalculator } from "./calculator"
import { appearance, applyAppearance, type Appearance, type Note, type PersonalStore, type Task } from "./local"
import { $, brand, errorMessage, esc, formatCode, formatDay, formatDuration, formatMoment, icon, root, toneOf, type IconName } from "./ui"

export type HomePage = "inicio" | "turmas" | "notas" | "estudar" | "privacidade" | "definicoes"

export type HomeDeps = {
  name: string
  email: string
  store: PersonalStore
  initialCode: string
  loadTurmas: () => Promise<MyTurma[]>
  forgetTurma: (id: string) => Promise<void>
  /** Passa ao consentimento; só depois de aceitar é que o aluno entra. */
  enter: (code: string, turma?: MyTurma) => void
  signOut: () => void
  quit: () => void
}

const PAGES: { id: HomePage; label: string; icon: IconName }[] = [
  { id: "inicio", label: "Início", icon: "home" },
  { id: "turmas", label: "Turmas", icon: "classes" },
  { id: "notas", label: "Notas", icon: "notes" },
  { id: "estudar", label: "Estudar", icon: "study" },
  { id: "privacidade", label: "O que é partilhado", icon: "shield" },
  { id: "definicoes", label: "Definições", icon: "settings" },
]

const REFRESH_MS = 15_000

/** Temporizador de estudo: continua a contar ao mudar de página. */
const timer = { minutes: 25, endsAt: 0, left: 25 * 60_000, running: false }

/** Menu inicial do aluno. Fora de uma sessão nada é partilhado com professores. */
export class Home {
  private page: HomePage = "inicio"
  private turmas: MyTurma[] | null = null
  private loadError = ""
  private filter: "todas" | "ativas" | "encerradas" = "todas"
  private search = ""
  private openTurma: string | null = null
  private openNote: string | null = null
  private refreshTimer: ReturnType<typeof setInterval>
  private clockTimer: ReturnType<typeof setInterval>
  private disposed = false

  constructor(
    private readonly deps: HomeDeps,
    notice?: string,
    error?: string,
  ) {
    root.innerHTML = `<div class="home">
        <nav class="sidebar" aria-label="Menu">
          ${brand}
          <div class="nav">${PAGES.map((p) => `<button type="button" data-page="${p.id}">${icon(p.icon)}<span>${p.label}</span></button>`).join("")}</div>
          <div class="account"><strong>${esc(deps.name)}</strong><span>${esc(deps.email)}</span></div>
        </nav>
        <main class="content">
          <div id="home-alerts">
            ${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ""}
            ${error ? `<p class="error boxed" role="alert">${esc(error)}</p>` : ""}
          </div>
          <div id="page"></div>
        </main>
      </div>`
    $(".nav").onclick = (event) => {
      const page = (event.target as HTMLElement).closest("button")?.dataset.page as HomePage | undefined
      if (page) this.show(page)
    }
    this.render()
    void this.refresh()
    this.refreshTimer = setInterval(() => void this.refresh(), REFRESH_MS)
    this.clockTimer = setInterval(() => this.tickTimer(), 500)
  }

  dispose() {
    this.disposed = true
    clearInterval(this.refreshTimer)
    clearInterval(this.clockTimer)
  }

  /** Código recebido por um link argusedu://. */
  setCode(code: string) {
    this.deps.initialCode = code
    this.show("inicio")
  }

  show(page: HomePage, target?: { turma?: string; note?: string }) {
    this.page = page
    this.openTurma = target?.turma ?? null
    this.openNote = target?.note ?? null
    $("#home-alerts").replaceChildren()
    this.render()
    $(".content").scrollTop = 0
  }

  private async refresh() {
    try {
      this.turmas = await this.deps.loadTurmas()
      this.loadError = ""
    } catch (error) {
      console.warn("Não foi possível ler as turmas", error)
      this.loadError = errorMessage(error, "Verifique a ligação à internet.")
    }
    if (!this.disposed) this.renderTurmas()
  }

  private render() {
    for (const button of root.querySelectorAll<HTMLElement>(".nav button")) {
      if (button.dataset.page === this.page) button.setAttribute("aria-current", "page")
      else button.removeAttribute("aria-current")
    }
    const page = $("#page")
    page.onclick = null
    if (this.page === "inicio") this.renderStart(page)
    else if (this.page === "turmas") this.renderClasses(page)
    else if (this.page === "notas") this.renderNotes(page)
    else if (this.page === "estudar") this.renderStudy(page)
    else if (this.page === "privacidade") page.innerHTML = privacyPage
    else this.renderSettings(page)
  }

  // ─── Início ───────────────────────────────────────────────────────────────

  private renderStart(page: HTMLElement) {
    const hour = new Date().getHours()
    const greeting = hour < 6 || hour >= 20 ? "Boa noite" : hour < 13 ? "Bom dia" : "Boa tarde"
    page.innerHTML = `
      <h1>${greeting}, ${esc(this.deps.name.split(" ")[0])}</h1>
      <form id="join" class="join">
        <div><label for="code">Código da sala</label>
        <p class="muted" id="code-help">Está no quadro ou no ecrã do professor.</p></div>
        <input id="code" class="code" autocomplete="off" spellcheck="false" placeholder="K7X-92Q" aria-describedby="code-help" value="${esc(formatCode(this.deps.initialCode))}" />
        <button id="enter" type="submit" class="btn-primary">Entrar na sala</button>
      </form>
      <div id="turmas"></div>`
    const input = $<HTMLInputElement>("#code")
    input.focus()
    input.oninput = () => (input.value = formatCode(input.value))
    $("#join").onsubmit = (event) => {
      event.preventDefault()
      const value = formatCode(input.value)
      if (value.length === 7) this.deps.enter(value, this.turmas?.find((t) => t.code === value))
      else input.focus()
    }
    this.bindTurmas(page)
    this.renderTurmas()
  }

  // ─── Turmas ───────────────────────────────────────────────────────────────

  private renderClasses(page: HTMLElement) {
    page.innerHTML = `
      <h1 class="${this.openTurma ? "hidden" : ""}">As suas turmas</h1>
      <div class="toolbar${this.openTurma ? " hidden" : ""}">
        <div class="segmented" role="group" aria-label="Mostrar">
          ${(["todas", "ativas", "encerradas"] as const).map((f) => `<button type="button" data-filter="${f}" aria-pressed="${f === this.filter}">${{ todas: "Todas", ativas: "Abertas agora", encerradas: "Encerradas" }[f]}</button>`).join("")}
        </div>
        <input id="search" type="search" class="field" placeholder="Procurar turma ou professor" aria-label="Procurar turma ou professor" value="${esc(this.search)}" />
      </div>
      <div id="turmas"></div>`
    const search = $<HTMLInputElement>("#search")
    search.oninput = () => {
      this.search = search.value
      this.renderTurmas()
    }
    this.bindTurmas(page)
    this.renderTurmas()
  }

  private bindTurmas(page: HTMLElement) {
    page.onclick = (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>("button")
      if (!button) return
      const { filter, enter, open, forget, note } = button.dataset
      if (filter) {
        this.filter = filter as typeof this.filter
        for (const b of page.querySelectorAll<HTMLElement>("[data-filter]")) b.setAttribute("aria-pressed", String(b === button))
        this.renderTurmas()
      } else if (enter) {
        const turma = this.turmas?.find((t) => t.id === enter)
        if (turma?.code) this.deps.enter(formatCode(turma.code), turma)
      } else if (open) this.show("turmas", { turma: open })
      else if (note) this.show("notas", { note })
      else if (button.id === "close-turma") this.show("turmas")
      else if (button.id === "retry") void this.refresh()
      else if (forget) void this.confirmForget(button, forget)
    }
  }

  /** Primeiro clique pede confirmação no próprio botão; o segundo tira a turma da lista. */
  private async confirmForget(button: HTMLElement, id: string) {
    if (!button.dataset.sure) {
      button.dataset.sure = "1"
      button.textContent = "Confirmar: tirar da lista"
      return
    }
    try {
      await this.deps.forgetTurma(id)
      this.turmas = this.turmas?.filter((t) => t.id !== id) ?? null
      this.show("turmas")
    } catch (error) {
      button.textContent = errorMessage(error, "Não foi possível tirar a turma.")
    }
  }

  private renderTurmas() {
    const box = root.querySelector<HTMLElement>("#turmas")
    if (!box) return
    // Um pedido de confirmação ou o foco do teclado não se perdem com a atualização automática
    const focused = box.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    if (box.querySelector("[data-sure]")) return
    const focusKey = focused?.dataset.enter ? `[data-enter="${focused.dataset.enter}"]` : focused?.dataset.open ? `[data-open="${focused.dataset.open}"]` : null

    box.innerHTML = this.openTurma ? this.turmaDetail(this.openTurma) : this.turmaList()
    if (focusKey) box.querySelector<HTMLElement>(focusKey)?.focus()
  }

  private turmaList() {
    const problem = this.loadError
      ? `<div class="empty"><p>Não foi possível atualizar as turmas.</p><p class="muted">${esc(this.loadError)}</p><button type="button" id="retry" class="btn-ghost">Tentar outra vez</button></div>`
      : ""
    if (!this.turmas) return problem || `<p class="muted">A carregar as turmas…</p>`

    if (this.page === "inicio") {
      const live = this.turmas.filter((t) => t.active)
      const recent = this.turmas.filter((t) => !t.active).slice(0, 4)
      if (!this.turmas.length)
        return `${problem}<div class="empty"><p>Ainda não entrou em nenhuma turma.</p><p class="muted">Escreva o código da sala em cima. Da próxima vez, a turma já aparece aqui e entra com um clique.</p></div>`
      return `${problem}
        ${live.length ? `<h2>Abertas agora</h2><div class="covers">${live.map((t) => this.cover(t)).join("")}</div>` : ""}
        ${recent.length ? `<h2>Turmas recentes</h2><div class="covers">${recent.map((t) => this.cover(t)).join("")}</div>` : ""}`
    }

    const query = this.search.trim().toLowerCase()
    const list = this.turmas.filter(
      (t) =>
        (this.filter === "todas" || t.active === (this.filter === "ativas")) &&
        (!query || `${t.name} ${t.teacher}`.toLowerCase().includes(query)),
    )
    if (!list.length)
      return `${problem}<div class="empty"><p>${this.turmas.length ? "Nenhuma turma corresponde ao que procura." : "Ainda não entrou em nenhuma turma."}</p></div>`
    return `${problem}<div class="covers">${list.map((t) => this.cover(t)).join("")}</div>`
  }

  /** Capa de caderno: a cor é sempre a mesma para cada turma. */
  private cover(t: MyTurma) {
    const when = t.active
      ? t.endsAt
        ? `Termina ${formatMoment(t.endsAt)}`
        : t.startedAt
          ? `Começou ${formatMoment(t.startedAt)}`
          : "Aberta"
      : t.lastSeen
        ? `Última vez ${formatDay(t.lastSeen)}`
        : "Encerrada"
    return `<article class="cover ${toneOf(t.id)}">
        <button type="button" class="cover-open" data-open="${esc(t.id)}" aria-label="Ver ${esc(t.name)}">
          <span class="cover-label"><strong>${esc(t.name)}</strong><span>${esc(t.teacher || "Professor")}</span></span>
        </button>
        <div class="cover-foot">
          <span>${t.active ? `<b>${t.examMode ? "Prova" : "Aula"} a decorrer</b>` : ""}${esc(when)}</span>
          ${t.active && t.code ? `<button type="button" class="btn-primary small" data-enter="${esc(t.id)}">Entrar</button>` : ""}
        </div>
      </article>`
  }

  private turmaDetail(id: string) {
    const t = this.turmas?.find((x) => x.id === id)
    if (!t) return `<div class="empty"><p>Esta turma já não está na sua lista.</p><button type="button" id="close-turma" class="btn-ghost">Ver turmas</button></div>`
    const notes = this.deps.store.notes().filter((n) => n.turmaId === id)
    const facts: [string, string][] = [
      ["Professor", t.teacher || "Sem nome"],
      ["A sua mesa", t.desk || "Por atribuir"],
      ["Estado", t.active ? `${t.examMode ? "Prova" : "Aula"} a decorrer` : "Encerrada"],
    ]
    if (t.active && t.endsAt) facts.push(["Termina", formatMoment(t.endsAt)])
    if (t.active) facts.push(["Uso de IA", t.restrictAi ? "Bloqueado pelo professor" : "Sem bloqueio"])
    if (t.lastSeen) facts.push(["Última vez", formatDay(t.lastSeen)])
    return `<button type="button" id="close-turma" class="btn-ghost small">${icon("back")}Todas as turmas</button>
      <section class="detail">
        <div class="detail-cover ${toneOf(t.id)}"><span class="cover-label"><strong>${esc(t.name)}</strong><span>${esc(t.teacher || "Professor")}</span></span></div>
        <div class="stack">
          <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
          ${t.active && t.code ? `<button type="button" class="btn-primary" data-enter="${esc(t.id)}">Entrar na sala</button>` : `<p class="muted">Quando o professor voltar a abrir a sala, aparece aqui o botão para entrar.</p>`}
          ${t.active ? "" : `<button type="button" class="btn-ghost" data-forget="${esc(t.id)}">Tirar da minha lista</button>`}
        </div>
      </section>
      <h2>Notas desta turma</h2>
      ${notes.length ? `<div class="note-list">${notes.map(noteRow).join("")}</div>` : `<p class="muted">As notas que tirar durante a aula ficam aqui.</p>`}`
  }

  // ─── Notas ────────────────────────────────────────────────────────────────

  private renderNotes(page: HTMLElement) {
    const { store } = this.deps
    const note = this.openNote ? store.note(this.openNote) : null
    if (this.openNote && note) return this.renderNoteEditor(page, note)
    const notes = store.notes()
    page.innerHTML = `
      <div class="toolbar"><h1>Notas</h1><button type="button" id="new-note" class="btn-primary">Nova nota</button></div>
      <p class="muted">Ficam guardadas só neste computador. O professor não as recebe.</p>
      ${notes.length ? `<div class="note-list">${notes.map(noteRow).join("")}</div>` : `<div class="empty"><p>Ainda não há notas.</p><p class="muted">Crie uma aqui ou escreva durante a aula, no botão Notas.</p></div>`}`
    page.onclick = (event) => {
      const button = (event.target as HTMLElement).closest("button")
      if (button?.dataset.note) this.show("notas", { note: button.dataset.note })
      if (button?.id === "new-note") {
        const id = crypto.randomUUID()
        this.renderNoteEditor(page, { id, turmaId: null, title: "", text: "", updatedAt: "" })
      }
    }
  }

  private renderNoteEditor(page: HTMLElement, note: Note) {
    page.onclick = null
    page.innerHTML = `
      <button type="button" id="close-note" class="btn-ghost small">${icon("back")}Todas as notas</button>
      <div class="editor">
        <input id="note-title" class="field title-field" placeholder="Título" aria-label="Título" value="${esc(note.title)}" />
        <textarea id="note-text" class="field" placeholder="Escreva aqui…" aria-label="Texto da nota">${esc(note.text)}</textarea>
        <div class="actions"><button type="button" id="copy-note" class="btn-ghost">Copiar texto</button>
        <button type="button" id="delete-note" class="btn-ghost">Apagar nota</button></div>
      </div>`
    const title = $<HTMLInputElement>("#note-title")
    const text = $<HTMLTextAreaElement>("#note-text")
    const save = () => this.deps.store.saveNote({ id: note.id, turmaId: note.turmaId, title: title.value, text: text.value })
    title.oninput = save
    text.oninput = save
    ;(note.title ? text : title).focus()
    $("#close-note").onclick = () => this.show("notas")
    $("#copy-note").onclick = () => {
      text.select()
      document.execCommand("copy") // a app recusa a permissão de área de transferência; isto só copia o texto selecionado
      $("#copy-note").textContent = "Copiado"
    }
    const remove = $("#delete-note")
    remove.onclick = () => {
      if (!remove.dataset.sure) {
        remove.dataset.sure = "1"
        remove.textContent = "Confirmar: apagar"
        return
      }
      this.deps.store.deleteNote(note.id)
      this.show("notas")
    }
  }

  // ─── Estudar ──────────────────────────────────────────────────────────────

  private renderStudy(page: HTMLElement) {
    page.innerHTML = `<h1>Estudar</h1>
      <div class="study">
        <section class="panel"><h2>Temporizador</h2>
          <div class="segmented" role="group" aria-label="Duração">${[15, 25, 45].map((m) => `<button type="button" data-minutes="${m}">${m} min</button>`).join("")}</div>
          <p class="big-clock" id="study-clock"></p>
          <div class="actions"><button type="button" id="study-toggle" class="btn-primary"></button><button type="button" id="study-reset" class="btn-ghost">Recomeçar</button></div>
        </section>
        <section class="panel tall"><h2>Calculadora</h2><div id="study-calc"></div></section>
        <section class="panel"><h2>Tarefas</h2>
          <form id="task-form" class="inline-form"><input id="task-text" class="field" placeholder="Ex.: rever o capítulo 4" aria-label="Nova tarefa" maxlength="200" /><button type="submit" class="btn-ghost">Juntar</button></form>
          <ul id="tasks" class="tasks"></ul>
        </section>
      </div>`
    page.querySelectorAll<HTMLElement>("[data-minutes]").forEach((b) => {
      b.onclick = () => {
        timer.minutes = Number(b.dataset.minutes)
        this.resetTimer()
      }
    })
    $("#study-reset").onclick = () => this.resetTimer()
    $("#study-toggle").onclick = () => {
      if (timer.running) timer.left = timer.endsAt - Date.now()
      else {
        if (timer.left <= 0) timer.left = timer.minutes * 60_000
        timer.endsAt = Date.now() + timer.left
      }
      timer.running = !timer.running
      this.tickTimer()
    }
    const input = $<HTMLInputElement>("#task-text")
    $("#task-form").onsubmit = (event) => {
      event.preventDefault()
      if (!input.value.trim()) return
      this.changeTasks((tasks) => [...tasks, { id: crypto.randomUUID(), text: input.value.trim(), done: false }])
      input.value = ""
    }
    this.renderTasks()
    mountCalculator($("#study-calc"))
    this.tickTimer()
  }

  private resetTimer() {
    timer.running = false
    timer.left = timer.minutes * 60_000
    this.tickTimer()
  }

  private tickTimer() {
    if (timer.running) {
      timer.left = Math.max(0, timer.endsAt - Date.now())
      if (timer.left === 0) {
        timer.running = false
        $("#home-alerts").innerHTML = `<p class="notice" role="status">Os ${timer.minutes} minutos terminaram. Hora de uma pausa.</p>`
      }
    }
    const clock = root.querySelector<HTMLElement>("#study-clock")
    if (!clock) return
    clock.textContent = formatDuration(Math.ceil(timer.left / 1000) * 1000)
    $("#study-toggle").textContent = timer.running ? "Pausar" : timer.left > 0 && timer.left < timer.minutes * 60_000 ? "Continuar" : "Começar"
    for (const b of root.querySelectorAll<HTMLElement>("[data-minutes]")) b.setAttribute("aria-pressed", String(Number(b.dataset.minutes) === timer.minutes))
  }

  private changeTasks(change: (tasks: Task[]) => Task[]) {
    this.deps.store.saveTasks(change(this.deps.store.tasks()))
    this.renderTasks()
  }

  private renderTasks() {
    const list = $("#tasks")
    const tasks = this.deps.store.tasks()
    list.innerHTML = tasks.length
      ? tasks
          .map(
            (t) => `<li><label><input type="checkbox" data-task="${t.id}" ${t.done ? "checked" : ""} /><span>${esc(t.text)}</span></label>
            <button type="button" class="icon-button" data-remove="${t.id}" aria-label="Apagar ${esc(t.text)}">${icon("close")}</button></li>`,
          )
          .join("")
      : `<li class="muted">Sem tarefas.</li>`
    list.onchange = (event) => {
      const box = event.target as HTMLInputElement
      this.changeTasks((all) => all.map((t) => (t.id === box.dataset.task ? { ...t, done: box.checked } : t)))
    }
    list.onclick = (event) => {
      const id = (event.target as HTMLElement).closest<HTMLElement>("[data-remove]")?.dataset.remove
      if (id) this.changeTasks((all) => all.filter((t) => t.id !== id))
    }
  }

  // ─── Definições ───────────────────────────────────────────────────────────

  private renderSettings(page: HTMLElement) {
    const current = appearance()
    const group = (name: keyof Appearance, label: string, options: [string, string][]) =>
      `<div class="setting"><span>${label}</span><div class="segmented" role="group" aria-label="${label}">${options
        .map(([value, text]) => `<button type="button" data-set="${name}" data-value="${value}" aria-pressed="${current[name] === value}">${text}</button>`)
        .join("")}</div></div>`
    page.innerHTML = `<h1>Definições</h1>
      <section class="settings">
        ${group("theme", "Aparência", [["system", "Como o Windows"], ["light", "Clara"], ["dark", "Escura"]])}
        ${group("text", "Tamanho do texto", [["normal", "Normal"], ["large", "Grande"], ["larger", "Muito grande"]])}
        <div class="setting"><span>Conta<small>${esc(this.deps.email)}</small></span><button type="button" id="logout" class="btn-ghost">Trocar de conta</button></div>
        <div class="setting"><span>Dados neste computador<small>Notas, tarefas e questões marcadas. Use num computador partilhado.</small></span><button type="button" id="wipe" class="btn-ghost">Apagar tudo</button></div>
        <div class="setting"><span>Fechar a app</span><button type="button" id="quit" class="btn-ghost">Fechar</button></div>
      </section>`
    page.onclick = (event) => {
      const { set, value } = (event.target as HTMLElement).closest<HTMLElement>("button")?.dataset ?? {}
      if (!set) return
      applyAppearance({ ...appearance(), [set]: value } as Appearance)
      this.renderSettings(page)
    }
    $("#logout").onclick = () => this.deps.signOut()
    $("#quit").onclick = () => this.deps.quit()
    const wipe = $("#wipe")
    wipe.onclick = () => {
      if (!wipe.dataset.sure) {
        wipe.dataset.sure = "1"
        wipe.textContent = "Confirmar: apagar"
        return
      }
      this.deps.store.clear()
      delete wipe.dataset.sure
      wipe.textContent = "Apagado"
    }
  }
}

function noteRow(n: Note) {
  const first = n.text.trim().split("\n")[0].slice(0, 120)
  return `<button type="button" data-note="${esc(n.id)}"><strong>${esc(n.title || "Sem título")}</strong><span>${esc(first)}</span><time>${esc(formatDay(n.updatedAt))}</time></button>`
}

const privacyPage = `<h1>O que é partilhado</h1>
  <p class="lead">Neste menu, nada é partilhado. A partilha só começa quando aceita entrar numa sala, e acaba quando sai.</p>
  <div class="compare">
    <section class="panel"><h2>Dentro da sala, o professor vê</h2><ul>
      <li>O seu ecrã inteiro, ao vivo. Não é gravado.</li>
      <li>Se está na janela da app ou mudou para outra.</li>
      <li>Se está ligado, o seu nome e o email.</li>
      <li>As perguntas que lhe enviar e se levantou a mão.</li>
      <li>Com o bloqueio de IA ligado: o nome da ferramenta de IA, se houver uma aberta.</li></ul></section>
    <section class="panel"><h2>Nunca é recolhido</h2><ul>
      <li>Câmara e microfone.</li>
      <li>Os seus ficheiros.</li>
      <li>O que escreve no teclado.</li>
      <li>O histórico de navegação ou a lista de janelas abertas.</li>
      <li>As suas notas, tarefas e contas da calculadora.</li></ul></section>
  </div>
  <h2>O que fica registado</h2>
  <p>Durante 30 dias, os professores da turma podem consultar a hora a que entrou, saiu, mudou de janela, parou a partilha, pediu ajuda ou teve uma ferramenta de IA aberta. Depois é apagado. As perguntas que envia ficam na conversa da turma até ela ser apagada.</p>
  <h2>Como é detetado o uso de IA</h2>
  <p>Só quando o professor liga o bloqueio, e só durante a sessão, a app compara neste computador os títulos das janelas abertas com uma lista de nomes conhecidos (ChatGPT, Gemini, Copilot e outros). Se encontrar um, avisa-o a si e envia ao professor apenas esse nome. Os títulos não são guardados nem enviados.</p>
  <h2>Como sair</h2>
  <p>«Sair da supervisão» está sempre visível, também com o ecrã bloqueado. A transmissão para na hora e o professor é avisado de que saiu.</p>`
