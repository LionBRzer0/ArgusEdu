"use client"

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import type { User } from "@supabase/supabase-js"
import { BotOff, ClipboardCheck, Copy, Download, LogOut, Play, Trash2, Users } from "lucide-react"
import { toast } from "sonner"
import { BrandMark } from "@/components/argus/brand"
import { ConfirmButton } from "@/components/argus/confirm-button"
import { SessionOptionsFields } from "@/components/argus/session-options"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button, buttonVariants } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DEFAULT_OPTIONS, type SessionOptions, type Turma, type TurmaListItem } from "@/lib/classroom-data"
import {
  createTurma,
  deleteClosedTurmas,
  deleteTurma,
  fetchTurmas,
  joinAsTeacher,
  leaveTeacherTurma,
  reopenTurma,
} from "@/lib/classroom-db"
import { ALL_STUDENTS, sendCommandOnce } from "@/lib/commands"
import { DOWNLOAD_PATH } from "@/lib/site"
import { formatClock, useServerNow } from "@/lib/use-server-now"
import { cn, initialsOf } from "@/lib/utils"
import { createClient } from "@/utils/supabase/client"

const messageOf = (error: unknown) => (error as { message?: string } | null)?.message

/** Uma linha por aluno: "Ana Silva", "ana@escola.pt" ou "Ana Silva ana@escola.pt". */
function parseRoster(text: string) {
  const seen = new Set<string>()
  return text.split(/\r?\n/).flatMap((line) => {
    const email = line.match(/[^\s,;<>]+@[^\s,;<>]+/)?.[0].toLowerCase() ?? ""
    const typed = line.replace(/<?[^\s,;<>]+@[^\s,;<>]+>?/, "").replace(/[,;\t]+/g, " ").trim()
    const name = typed || email.split("@")[0].split(/[._-]/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ")
    const key = email || name.toLowerCase()
    if (!name || seen.has(key)) return []
    seen.add(key)
    return [{ name, email }]
  })
}

function NewSession({ onStart }: { onStart: (turma: Turma) => void }) {
  const supabase = useMemo(() => createClient(), [])
  const [name, setName] = useState("")
  const [options, setOptions] = useState<SessionOptions>(DEFAULT_OPTIONS)
  const [rosterText, setRosterText] = useState("")
  const [saving, setSaving] = useState(false)
  const roster = useMemo(() => parseRoster(rosterText), [rosterText])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    try {
      onStart(await createTurma(supabase, { name: name.trim(), options, roster }))
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível iniciar a sessão", { description: messageOf(error) })
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5 rounded-2xl border bg-card p-6">
      <h2 className="text-xl font-semibold tracking-tight">Nova sessão</h2>
      <div className="flex flex-col gap-2">
        <Label htmlFor="class-name">Turma ou disciplina</Label>
        <Input id="class-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="12.º I, Programação" required maxLength={80} className="h-10" />
      </div>
      <SessionOptionsFields value={options} onChange={setOptions} />
      <details className="group">
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
          Lista de alunos (opcional){roster.length > 0 && `: ${roster.length}`}
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          <textarea
            value={rosterText}
            onChange={(e) => setRosterText(e.target.value)}
            rows={5}
            aria-label="Lista de alunos, um por linha"
            placeholder={"Ana Silva ana.silva@escola.pt\nRui Costa"}
            className="w-full rounded-lg border border-input bg-input/30 px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <p className="text-xs text-muted-foreground">Um por linha. Com o email, o aluno fica ligado ao seu nome quando entra. Sem lista, entram só com o código.</p>
        </div>
      </details>
      <Button type="submit" size="lg" disabled={!name.trim() || saving} className="h-11 text-base font-semibold">
        <Play aria-hidden="true" />
        {saving ? "A iniciar…" : options.examMode ? "Iniciar prova" : "Iniciar aula"}
      </Button>
    </form>
  )
}

function ReopenDialog({ item, onClose, onStart }: { item: TurmaListItem; onClose: () => void; onStart: (turma: Turma) => void }) {
  const [options, setOptions] = useState<SessionOptions>({
    durationMin: item.durationMin,
    examMode: item.examMode,
    restrictAi: item.restrictAi,
    allowCalculator: item.allowCalculator,
  })
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      onStart(await reopenTurma(createClient(), item.id, options))
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível abrir a turma", { description: messageOf(error) })
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <div className="flex flex-col gap-1">
          <DialogTitle>Iniciar {item.name}</DialogTitle>
          <DialogDescription>O código da sala continua a ser {item.code}.</DialogDescription>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <SessionOptionsFields value={options} onChange={setOptions} />
          <Button type="submit" size="lg" disabled={busy} className="h-11 text-base font-semibold">
            <Play aria-hidden="true" />
            {busy ? "A iniciar…" : options.examMode ? "Iniciar prova" : "Iniciar aula"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function OpenSession({ item, now, onOpen }: { item: TurmaListItem; now: number; onOpen: () => void }) {
  const left = item.endsAt ? new Date(item.endsAt).getTime() - now : null
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-4 rounded-2xl border border-primary/35 bg-primary/10 p-5 text-left transition-colors outline-none hover:bg-primary/15 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-lg font-semibold">{item.name}</span>
          <span className="text-sm text-muted-foreground">
            {item.examMode ? "Prova" : "Aula"} aberta, {item.studentCount} {item.studentCount === 1 ? "aluno" : "alunos"}
          </span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className="font-mono text-xl font-semibold tabular-nums text-primary">
            {formatClock(left ?? now - new Date(item.startedAt).getTime())}
          </span>
          <span className="text-xs text-muted-foreground">{left === null ? "sem fim marcado" : "para o fim"}</span>
        </span>
      </button>
    </li>
  )
}

/** Outro professor partilhou o «código de professor» da turma: entra e passa a geri-la também. */
function JoinAsTeacher({ onJoined }: { onJoined: (turmaId: string) => void }) {
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valid = code.replace(/[^A-Za-z0-9]/g, "").length >= 7

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !valid) return
    setBusy(true)
    setError(null)
    try {
      const turma = await joinAsTeacher(createClient(), code)
      toast.success(`Agora também gere a turma «${turma.name}»`)
      onJoined(turma.id)
    } catch (err) {
      console.error(err)
      setError(messageOf(err) ?? "Não foi possível entrar na turma.")
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Label htmlFor="teacher-code">Gerir a turma de um colega</Label>
      <div className="flex gap-2">
        <Input
          id="teacher-code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 12))}
          placeholder="P-1A2B3C"
          autoComplete="off"
          spellCheck={false}
          className="h-9 font-mono tracking-widest"
          aria-describedby="teacher-code-help"
        />
        <Button type="submit" variant="secondary" size="lg" disabled={busy || !valid}>
          {busy ? "A entrar…" : "Entrar"}
        </Button>
      </div>
      <p id="teacher-code-help" className="text-xs text-muted-foreground">O colega encontra o código de professor em «Código da sala».</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  )
}

type HomeProps = {
  user: User
  onOpen: (turmaId: string) => void
  onStart: (turma: Turma) => void
  onLogout: () => void
}

/** Entrada do professor: iniciar uma sessão, voltar às que estão abertas e reabrir turmas. */
export function Home({ user, onOpen, onStart, onLogout }: HomeProps) {
  const supabase = useMemo(() => createClient(), [])
  const now = useServerNow()
  const [items, setItems] = useState<TurmaListItem[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [reopening, setReopening] = useState<TurmaListItem | null>(null)

  const load = useCallback(async () => {
    try {
      setItems(await fetchTurmas(supabase))
      setFailed(false)
    } catch (error) {
      console.error(error)
      setFailed(true)
    }
  }, [supabase])

  useEffect(() => {
    void load()
    const id = setInterval(() => void load(), 30_000)
    return () => clearInterval(id)
  }, [load])

  async function run(id: string, task: () => Promise<unknown>, done: string, fail: string) {
    setBusyId(id)
    try {
      await task()
      toast.success(done)
    } catch (error) {
      console.error(error)
      toast.error(fail, { description: messageOf(error) })
    } finally {
      setBusyId(null)
      await load()
    }
  }

  async function copyDownloadLink() {
    const link = window.location.origin + DOWNLOAD_PATH
    try {
      await navigator.clipboard.writeText(link)
      toast.success("Link copiado", { description: link })
    } catch {
      toast.error("Não foi possível copiar", { description: link })
    }
  }

  const fullName = (user.user_metadata?.full_name as string | undefined) ?? user.email ?? "Professor"
  const avatar = typeof user.user_metadata?.avatar_url === "string" ? user.user_metadata.avatar_url : undefined
  const open = items?.filter((i) => i.active) ?? []
  const closed = items?.filter((i) => !i.active) ?? []
  const ownClosed = closed.filter((i) => i.ownerId === user.id).length

  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 lg:px-8">
          <BrandMark />
          <div className="flex items-center gap-3">
            <Avatar className="size-8">
              {avatar && <AvatarImage src={avatar} alt="" />}
              <AvatarFallback className="text-xs">{initialsOf(fullName)}</AvatarFallback>
            </Avatar>
            <span className="hidden max-w-48 truncate text-sm sm:block">{fullName}</span>
            <Button variant="ghost" size="lg" onClick={onLogout}>
              <LogOut aria-hidden="true" />
              Sair
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-start gap-x-10 gap-y-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:px-8 lg:py-12">
        <div className="flex flex-col gap-8 lg:order-2">
          <NewSession onStart={onStart} />
        </div>

        <div className="flex min-w-0 flex-col gap-8">
          <h1 className="text-3xl font-semibold tracking-tight text-balance lg:text-4xl">Olá, {fullName.split(/[\s@]/)[0]}</h1>

          {open.length > 0 && (
            <section aria-labelledby="open-title" className="flex flex-col gap-3">
              <h2 id="open-title" className="text-lg font-semibold">A decorrer</h2>
              <ul className="flex flex-col gap-3">
                {open.map((item) => <OpenSession key={item.id} item={item} now={now} onOpen={() => onOpen(item.id)} />)}
              </ul>
            </section>
          )}

          <section aria-labelledby="turmas-title" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <h2 id="turmas-title" className="text-lg font-semibold">As suas turmas</h2>
              {ownClosed > 1 && (
                <ConfirmButton
                  variant="ghost"
                  className="text-muted-foreground"
                  confirmLabel={`Apagar ${ownClosed} turmas?`}
                  onConfirm={() => run("todas", () => deleteClosedTurmas(supabase, user.id), "Turmas apagadas", "Não foi possível apagar as turmas")}
                >
                  Apagar encerradas
                </ConfirmButton>
              )}
            </div>
            {failed && !items ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl border p-5 text-sm text-muted-foreground">
                Não foi possível ler as suas turmas.
                <Button variant="outline" onClick={() => void load()}>Tentar outra vez</Button>
              </div>
            ) : !items ? (
              <div className="h-24 animate-pulse rounded-2xl bg-card" role="status" aria-label="A carregar as turmas" />
            ) : closed.length === 0 ? (
              <p className="rounded-2xl border border-dashed p-5 text-sm text-pretty text-muted-foreground">
                {open.length > 0
                  ? "Quando encerrar uma sessão, a turma fica aqui para a voltar a abrir com o mesmo código."
                  : "Ainda não tem turmas. Inicie a primeira sessão e ela fica aqui guardada, com o mesmo código para a próxima vez."}
              </p>
            ) : (
              <ul className="divide-y rounded-2xl border bg-card/50">
                {closed.map((item) => {
                  const guest = item.ownerId !== user.id
                  return (
                    <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
                      <div className="flex min-w-40 flex-1 flex-col gap-1">
                        <span className="truncate font-medium">{item.name}</span>
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="font-mono tracking-wider text-foreground">{item.code}</span>
                          <span className="flex items-center gap-1"><Users className="size-3.5" aria-hidden="true" />{item.studentCount}</span>
                          <span>{new Date(item.startedAt).toLocaleDateString("pt-PT", { day: "numeric", month: "short" })}</span>
                          {item.examMode && <span className="flex items-center gap-1"><ClipboardCheck className="size-3.5" aria-hidden="true" />Prova</span>}
                          {item.restrictAi && <span className="flex items-center gap-1"><BotOff className="size-3.5" aria-hidden="true" />Sem IA</span>}
                          {guest && <span>Turma de um colega</span>}
                        </span>
                      </div>
                      <div className="flex gap-1">
                        <ConfirmButton
                          variant="ghost"
                          size="lg"
                          className="text-muted-foreground"
                          disabled={busyId !== null}
                          confirmLabel={guest ? "Deixar turma?" : "Apagar turma?"}
                          aria-label={guest ? `Deixar de gerir ${item.name}` : `Apagar ${item.name}`}
                          onConfirm={() =>
                            guest
                              ? run(item.id, () => leaveTeacherTurma(supabase, item.id, user.id), `Deixou de gerir «${item.name}»`, "Não foi possível deixar a turma")
                              : run(item.id, async () => {
                                  // Se entretanto um colega a reabriu, os alunos ligados são avisados
                                  await sendCommandOnce(supabase, item.id, ALL_STUDENTS, { type: "END_SESSION" })
                                  await deleteTurma(supabase, item.id)
                                }, `Turma «${item.name}» apagada`, "Não foi possível apagar a turma")
                          }
                        >
                          {guest ? <LogOut aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                        </ConfirmButton>
                        <Button variant="secondary" size="lg" disabled={busyId !== null} onClick={() => setReopening(item)}>
                          <Play aria-hidden="true" />
                          Iniciar
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="app-title" className="flex flex-wrap items-center justify-between gap-4 border-t pt-6">
            <div className="flex max-w-sm flex-col gap-1">
              <h2 id="app-title" className="text-lg font-semibold">App para os alunos</h2>
              <p className="text-sm text-pretty text-muted-foreground">Envie-lhes o link: é um só ficheiro para Windows, que abre com dois cliques.</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="lg" onClick={copyDownloadLink}>
                <Copy aria-hidden="true" />
                Copiar link
              </Button>
              <a href={DOWNLOAD_PATH} target="_blank" className={cn(buttonVariants({ variant: "ghost", size: "lg" }))}>
                <Download aria-hidden="true" />
                Ver página
              </a>
            </div>
          </section>

          <div className="max-w-sm border-t pt-6"><JoinAsTeacher onJoined={onOpen} /></div>
        </div>
      </main>

      {reopening && <ReopenDialog key={reopening.id} item={reopening} onClose={() => setReopening(null)} onStart={onStart} />}
    </>
  )
}
