/** O que a app guarda SÓ neste PC, separado por conta: notas, tarefas, questões e aparência. Nada disto é enviado. */

export type Note = { id: string; turmaId: string | null; title: string; text: string; updatedAt: string }
export type Task = { id: string; text: string; done: boolean }
/** Marcação das questões da prova: "" por fazer, "done" feita, "review" para rever. */
export type QuestionState = "" | "done" | "review"
export type Appearance = { theme: "system" | "light" | "dark"; text: "normal" | "large" | "larger" }

const APPEARANCE_KEY = "argusedu:aparencia"
const prefix = (userId: string) => `argusedu:pessoal:${userId}:`

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value))
}

export class PersonalStore {
  constructor(private readonly userId: string) {}

  private key(name: string) {
    return prefix(this.userId) + name
  }

  notes() {
    return read<Note[]>(this.key("notas"), []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
  note(id: string) {
    return this.notes().find((n) => n.id === id) ?? null
  }
  /** Guarda a nota; sem título nem texto, apaga-a. */
  saveNote(note: Omit<Note, "updatedAt">) {
    const others = this.notes().filter((n) => n.id !== note.id)
    const empty = !note.text.trim() && (note.turmaId !== null || !note.title.trim())
    write(this.key("notas"), empty ? others : [...others, { ...note, updatedAt: new Date().toISOString() }])
  }
  deleteNote(id: string) {
    write(this.key("notas"), this.notes().filter((n) => n.id !== id))
  }

  tasks() {
    return read<Task[]>(this.key("tarefas"), [])
  }
  saveTasks(tasks: Task[]) {
    write(this.key("tarefas"), tasks)
  }

  /** Só a sessão atual: ao mudar de sessão, as marcações antigas são substituídas. */
  questions(sessionId: string): QuestionState[] {
    const saved = read<{ id: string; states: QuestionState[] } | null>(this.key("questoes"), null)
    return saved?.id === sessionId ? saved.states : []
  }
  saveQuestions(sessionId: string, states: QuestionState[]) {
    write(this.key("questoes"), { id: sessionId, states })
  }

  /** Apaga deste PC tudo o que é pessoal desta conta. */
  clear() {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix(this.userId))) localStorage.removeItem(key)
  }
}

export function appearance(): Appearance {
  return { theme: "system", text: "normal", ...read<Partial<Appearance>>(APPEARANCE_KEY, {}) }
}

export function applyAppearance(next: Appearance = appearance()) {
  write(APPEARANCE_KEY, next)
  document.documentElement.dataset.theme = next.theme
  document.documentElement.dataset.text = next.text
}
