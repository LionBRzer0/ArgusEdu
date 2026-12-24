"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { ActivityFeed, describeEvent, STICKY_EVENTS } from "@/components/argus/activity"
import { ClassroomGrid } from "@/components/argus/classroom-grid"
import { CommandBar } from "@/components/argus/command-bar"
import { SessionHeader } from "@/components/argus/session-header"
import { AI_RULE, CALCULATOR_RULE, RuleSwitch } from "@/components/argus/session-options"
import { StudentDrawer } from "@/components/argus/student-drawer"
import { Button } from "@/components/ui/button"
import { TooltipProvider } from "@/components/ui/tooltip"
import { HEARTBEAT_STALE_MS, type SessionOptions, type Student, type Turma } from "@/lib/classroom-data"
import {
  deleteStudent,
  fetchEvents,
  fetchPrivateMessages,
  fetchStudents,
  fetchTurma,
  rowToStudent,
  rowToTurma,
  saveEndSession,
  saveLockAll,
  saveSessionRules,
  sendPrivateMessage,
  setSessionTime,
  updateStudent,
  type AlunoRow,
  type ChatMessage,
  type SessionEvent,
  type TurmaRow,
} from "@/lib/classroom-db"
import { ALL_STUDENTS, safeUrl, type Command } from "@/lib/commands"
import { timeOf, useServerNow } from "@/lib/use-server-now"
import { useTeacherCommands } from "@/lib/use-teacher-commands"
import { createClient } from "@/utils/supabase/client"

type Phase = "loading" | "ready" | "missing" | "error"

const byDesk = (a: Student, b: Student) => a.desk.localeCompare(b.desk, undefined, { numeric: true })

const STALE_REASON = "Sem sinal da app (fechada à força ou sem rede)"

/** Falta este tempo para o fim: pergunta ao professor se quer mais tempo. */
const ENDING_SOON_MS = 5 * 60_000

/** Um aviso por aluno: o mais recente substitui o anterior, para não se amontoarem. */
/**
 * Um aviso por aluno e por tipo: um aviso breve (mudou de janela) ou uma pergunta não substituem o que fica
 * até o professor o fechar (saiu do bloqueio, saiu da supervisão, IA, pedido de ajuda).
 */
const TOAST_KINDS = ["fixo", "breve", "pergunta"] as const
const toastId = (alunoId: string, kind: (typeof TOAST_KINDS)[number]) => `aluno-${alunoId}-${kind}`

const RESYNC_MS = 30_000

/** A app desktop deixou de enviar batimentos: o aluno fechou-a à força ou perdeu a rede. */
function isStale(student: Student, now: number) {
  return student.status !== "offline" && student.lastSeen !== null && now - new Date(student.lastSeen).getTime() > HEARTBEAT_STALE_MS
}

/** Até que evento e mensagem o professor já viu cada aluno. Guardado no navegador para resistir a recarregar. */
type Seen = Record<string, { event: number; message: string }>
const seenKey = (turmaId: string) => `argus:visto:${turmaId}`
function readSeen(turmaId: string): Seen {
  try {
    return JSON.parse(localStorage.getItem(seenKey(turmaId)) ?? "{}") as Seen
  } catch {
    return {}
  }
}

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
      <p className="text-muted-foreground" role="status">{title}</p>
      {children}
    </div>
  )
}

type DashboardProps = {
  turmaId: string
  /** Volta à lista de turmas (sem encerrar a sessão). */
  onBack: () => void
}

export function Dashboard({ turmaId, onBack }: DashboardProps) {
  const supabase = useMemo(() => createClient(), [])
  const now = useServerNow()
  const [phase, setPhase] = useState<Phase>("loading")
  const [attempt, setAttempt] = useState(0)
  const [turma, setTurma] = useState<Turma | null>(null)
  const [students, setStudents] = useState<Student[]>([])
  const [events, setEvents] = useState<SessionEvent[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [seen, setSeen] = useState<Seen>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const commands = useTeacherCommands(supabase, phase === "ready" ? turmaId : null)

  const openIdRef = useRef<string | null>(null)
  useEffect(() => {
    openIdRef.current = drawerOpen ? selectedId : null
  })

  // ── Leitura e atualizações ao vivo ────────────────────────────────────────

  const refresh = useCallback(async () => {
    const found = await fetchTurma(supabase, turmaId)
    if (!found) return null
    const [list, log, chat] = await Promise.all([
      fetchStudents(supabase, turmaId),
      fetchEvents(supabase, turmaId, found.startedAt),
      fetchPrivateMessages(supabase, turmaId, found.startedAt),
    ])
    return { found, list, log, chat }
  }, [supabase, turmaId])

  const openStudent = useCallback((id: string) => {
    for (const kind of TOAST_KINDS) toast.dismiss(toastId(id, kind))
    setSelectedId(id)
    setDrawerOpen(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    setPhase("loading")
    setSeen(readSeen(turmaId))
    setDrawerOpen(false)

    async function load(first: boolean) {
      try {
        const data = await refresh()
        if (cancelled) return
        if (!data) return setPhase("missing")
        setTurma(data.found)
        setStudents(data.list)
        setEvents(data.log)
        setMessages(data.chat)
        setPhase("ready")
      } catch (error) {
        console.error(error)
        if (!cancelled && first) setPhase("error")
      }
    }

    function handleEvent(event: SessionEvent) {
      setEvents((prev) => (prev.some((e) => e.id === event.id) ? prev : [event, ...prev].slice(0, 200)))
      if (event.tipo === "entrou" || openIdRef.current === event.aluno_id) return
      const sticky = STICKY_EVENTS.includes(event.tipo) || event.tipo === "ajuda"
      const show = event.tipo === "ajuda" ? toast.info : toast.warning
      show(event.aluno_nome, {
        id: toastId(event.aluno_id, sticky ? "fixo" : "breve"),
        description: `${describeEvent(event)} · ${timeOf(event.created_at)}`,
        // Saídas, IA e pedidos de ajuda ficam até o professor fechar o aviso
        duration: sticky ? Infinity : 6000,
        closeButton: sticky,
        action: { label: "Ver", onClick: () => openStudent(event.aluno_id) },
      })
    }

    const filter = `turma_id=eq.${turmaId}`
    const channel = supabase
      .channel(`painel-${turmaId}-${Math.random().toString(36).slice(2)}`) // nome único: evita reutilizar um canal já a fechar (modo estrito do React)
      .on("postgres_changes", { event: "*", schema: "public", table: "alunos", filter }, (payload) => {
        if (payload.eventType === "DELETE") return
        const incoming = rowToStudent(payload.new as AlunoRow)
        setStudents((prev) =>
          prev.some((s) => s.id === incoming.id) ? prev.map((s) => (s.id === incoming.id ? incoming : s)) : [...prev, incoming].sort(byDesk),
        )
      })
      // Os DELETE não aceitam filtro; só trazem o id
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "alunos" }, (payload) => {
        const removedId = (payload.old as { id?: string }).id
        setStudents((prev) => prev.filter((s) => s.id !== removedId))
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "turmas", filter: `id=eq.${turmaId}` }, (payload) =>
        setTurma(rowToTurma(payload.new as TurmaRow)),
      )
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "eventos", filter }, (payload) => handleEvent(payload.new as SessionEvent))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "mensagens", filter }, (payload) => {
        const message = payload.new as ChatMessage
        if (!message.aluno_id) return
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]))
        if (message.autor_papel === "aluno" && openIdRef.current !== message.aluno_id) {
          toast.info(message.autor_nome, {
            id: toastId(message.aluno_id, "pergunta"),
            description: message.texto.slice(0, 120),
            duration: 10_000,
            closeButton: true,
            action: { label: "Responder", onClick: () => openStudent(message.aluno_id!) },
          })
        }
      })
      // Só a partir desta mensagem é que as alterações chegam mesmo (o SUBSCRIBED vem antes): lê o que mudou entretanto.
      // Repete-se quando a ligação cai e volta.
      .on("system", {}, (payload: { extension?: string; status?: string }) => {
        if (payload.extension === "postgres_changes" && payload.status === "ok") void load(false)
      })
      .subscribe()
    void load(true)
    // Rede de segurança: se uma alteração se perder, o painel acerta-se sozinho
    const resync = setInterval(() => void load(false), RESYNC_MS)

    return () => {
      cancelled = true
      clearInterval(resync)
      toast.dismiss() // os avisos são desta sala
      void supabase.removeChannel(channel)
    }
  }, [supabase, turmaId, attempt, refresh, openStudent])

  // ── Fim da sessão ─────────────────────────────────────────────────────────

  const active = turma?.active ?? false
  const left = active && turma?.endsAt ? new Date(turma.endsAt).getTime() - now : null

  async function changeTime(minutes: number | null, add = false) {
    try {
      const endsAt = await setSessionTime(supabase, turmaId, minutes, add)
      setTurma((prev) => prev && { ...prev, endsAt })
      void commands.send(ALL_STUDENTS, { type: "SESSION_UPDATED" })
      toast.success(endsAt ? `A sessão acaba às ${timeOf(endsAt)}` : "A sessão fica sem fim marcado")
      return true
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível mudar o tempo", { description: (error as { message?: string }).message })
      return false
    }
  }
  const changeTimeRef = useRef(changeTime)
  useEffect(() => {
    changeTimeRef.current = changeTime
  })

  // Aviso a 5 minutos do fim (só quando o tempo passa por lá, não se já faltava menos ao abrir ou ao marcar)
  const previousLeft = useRef<number | null>(null)
  useEffect(() => {
    const before = previousLeft.current
    previousLeft.current = left
    if (left === null || before === null || before <= ENDING_SOON_MS || left > ENDING_SOON_MS || before - left > 60_000) return
    toast.warning("Faltam 5 minutos para o fim", {
      id: "fim-proximo",
      description: "Depois a sessão encerra sozinha.",
      duration: 60_000,
      closeButton: true,
      action: { label: "+10 min", onClick: () => void changeTimeRef.current(10, true) },
    })
  }, [left])

  // Chegou a hora: o servidor também encerra sozinho, mas com o painel aberto é imediato
  const expired = left !== null && left <= 0
  const sendCommand = commands.send
  useEffect(() => {
    if (!expired) return
    void (async () => {
      try {
        const current = await fetchTurma(supabase, turmaId) // um colega pode ter dado mais tempo
        if (!current) return
        if (current.active && current.endsAt && current.endsAt === turma?.endsAt) await saveEndSession(supabase, turmaId)
        setTurma(await fetchTurma(supabase, turmaId))
        await sendCommand(ALL_STUDENTS, { type: "SESSION_UPDATED" })
      } catch (error) {
        console.warn("O servidor encerra a sessão dentro de um minuto", error)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired, supabase, turmaId, sendCommand])

  const wasActive = useRef(false)
  useEffect(() => {
    if (wasActive.current && !active) {
      toast.dismiss("fim-proximo")
      setDrawerOpen(false)
      toast.success("Sessão encerrada", { description: "Os alunos deixaram de partilhar o ecrã." })
    }
    wasActive.current = active
  }, [active])

  // ── O que o professor ainda não viu ───────────────────────────────────────

  // Com o aluno aberto, tudo o que chega fica visto
  const latestEvent = events[0]?.id ?? 0
  const latestMessage = messages[messages.length - 1]?.created_at ?? ""
  useEffect(() => {
    if (!drawerOpen || !selectedId) return
    setSeen((prev) => {
      const next = { ...prev, [selectedId]: { event: latestEvent, message: latestMessage } }
      try {
        localStorage.setItem(seenKey(turmaId), JSON.stringify(next))
      } catch {}
      return next
    })
  }, [drawerOpen, selectedId, latestEvent, latestMessage, turmaId])

  const shown = useMemo(() => {
    const notices = new Map<string, string>()
    for (const event of events) {
      if (notices.has(event.aluno_id) || !STICKY_EVENTS.includes(event.tipo) || event.id <= (seen[event.aluno_id]?.event ?? 0)) continue
      notices.set(event.aluno_id, `${describeEvent(event)} · ${timeOf(event.created_at)}`)
    }
    return students.map((s): Student => {
      const withNotice = notices.has(s.id) ? { ...s, notice: notices.get(s.id) } : s
      return isStale(s, now) ? { ...withNotice, status: "alert", alertReason: STALE_REASON } : withNotice
    })
  }, [students, events, seen, now])

  const unread = useMemo(() => {
    const count: Record<string, number> = {}
    for (const m of messages) {
      if (m.aluno_id && m.autor_papel === "aluno" && m.created_at > (seen[m.aluno_id]?.message ?? "")) count[m.aluno_id] = (count[m.aluno_id] ?? 0) + 1
    }
    return count
  }, [messages, seen])

  const staleKey = shown.filter((s) => s.alertReason === STALE_REASON).map((s) => s.id).join(",")
  const warnedStale = useRef(new Set<string>())
  useEffect(() => {
    const ids = staleKey ? staleKey.split(",") : []
    for (const id of ids) {
      if (warnedStale.current.has(id)) continue
      const student = shown.find((s) => s.id === id)
      if (student) toast.warning(student.name, { description: STALE_REASON, duration: 10_000 })
    }
    warnedStale.current = new Set(ids)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleKey])

  // ── Comandos ──────────────────────────────────────────────────────────────

  /** Corre a gravação; se falhar, avisa e volta a ler o estado real da base de dados. */
  async function save(task: Promise<unknown>, failMessage: string) {
    try {
      await task
      return true
    } catch (error) {
      console.error(error)
      toast.error(failMessage)
      try {
        const data = await refresh()
        if (data) {
          setTurma(data.found)
          setStudents(data.list)
        }
      } catch {}
      return false
    }
  }

  async function deliver(to: string, command: Command, successMessage?: string) {
    const ok = await commands.send(to, command)
    if (!ok) toast.error("O comando não chegou aos alunos", { description: "A ligação à sala ainda não está pronta. Tente outra vez dentro de segundos." })
    else if (successMessage) toast.success(successMessage)
    return ok
  }

  const nameOf = (id: string) => students.find((s) => s.id === id)?.name ?? "o aluno"

  function patchStudent(id: string, patch: Partial<Student>) {
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
    return save(updateStudent(supabase, id, patch), "Não foi possível guardar a alteração")
  }

  function toggleLock(id: string) {
    const locked = !students.find((s) => s.id === id)?.locked
    void patchStudent(id, { locked }) // a base de dados é a verdade: a app só desbloqueia quando ela o confirma
    void deliver(id, { type: locked ? "LOCK_SCREEN" : "UNLOCK_SCREEN" }, locked ? `Ecrã de ${nameOf(id)} bloqueado` : `Ecrã de ${nameOf(id)} desbloqueado`)
  }

  function lockAll(locked: boolean) {
    setStudents((prev) => prev.map((s) => (s.status === "offline" ? s : { ...s, locked })))
    void save(saveLockAll(supabase, turmaId, locked), "Não foi possível guardar o bloqueio")
    void deliver(ALL_STUDENTS, { type: locked ? "LOCK_SCREEN" : "UNLOCK_SCREEN" }, locked ? "Ecrãs bloqueados" : "Ecrãs desbloqueados")
  }

  async function sendLink(to: string, rawUrl: string) {
    const url = safeUrl(rawUrl)
    if (!url) {
      toast.error("Endereço inválido", { description: "Escreva um endereço como escola.pt/ficha" })
      return false
    }
    return deliver(to, { type: "NAVIGATE_TO", url }, to === ALL_STUDENTS ? "Link aberto a todos os alunos" : `Link aberto a ${nameOf(to)}`)
  }

  async function lowerHand(id: string) {
    if (await patchStudent(id, { handRaisedAt: null })) void commands.send(id, { type: "SESSION_UPDATED" })
  }

  async function setRule(rule: Partial<Pick<SessionOptions, "restrictAi" | "allowCalculator">>) {
    setTurma((prev) => prev && { ...prev, ...rule })
    if (await save(saveSessionRules(supabase, turmaId, rule), "Não foi possível mudar a regra")) {
      void commands.send(ALL_STUDENTS, { type: "SESSION_UPDATED" })
    }
  }

  async function removeStudent(id: string) {
    const name = nameOf(id)
    setDrawerOpen(false)
    if (await save(deleteStudent(supabase, id), "Não foi possível remover o aluno")) {
      setStudents((prev) => prev.filter((s) => s.id !== id))
      void commands.send(id, { type: "REMOVE_STUDENT" }) // a app confirma na base de dados e sai da sessão
      toast.success(`${name} foi removido da turma`)
    }
  }

  async function endSession() {
    // Primeiro a base de dados: é por ela que a app do aluno confirma que a sessão acabou
    if (!(await save(saveEndSession(supabase, turmaId), "Não foi possível encerrar a sessão"))) return
    setTurma((prev) => prev && { ...prev, active: false, endedAt: new Date(now).toISOString() })
    setStudents((prev) => prev.map((s) => ({ ...s, status: "offline", locked: false, sharing: false, alertReason: undefined, aiTool: null, handRaisedAt: null })))
    void commands.send(ALL_STUDENTS, { type: "END_SESSION" })
  }

  // ── Ecrã ──────────────────────────────────────────────────────────────────

  if (phase === "loading") return <Notice title="A abrir a sessão…" />
  if (phase === "error")
    return (
      <Notice title="Não foi possível abrir a sessão. Verifique a ligação à internet.">
        <Button variant="secondary" size="lg" onClick={() => setAttempt((n) => n + 1)}>Tentar outra vez</Button>
      </Notice>
    )
  if (phase === "missing" || !turma)
    return (
      <Notice title="Esta turma já não existe.">
        <Button variant="secondary" size="lg" onClick={onBack}>Voltar às turmas</Button>
      </Notice>
    )

  const selected = shown.find((s) => s.id === selectedId) ?? null

  return (
    <TooltipProvider>
      <SessionHeader turma={turma} onBack={onBack} onEnd={endSession} onSetTime={changeTime} />
      <main className="mx-auto grid w-full max-w-[1800px] flex-1 content-start items-start gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {turma.active ? (
            <CommandBar
              disabled={!commands.ready}
              onLockAll={lockAll}
              onSendLink={(url) => sendLink(ALL_STUDENTS, url)}
              onSendMessage={(text) => deliver(ALL_STUDENTS, { type: "MESSAGE", text }, "Aviso enviado à turma")}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
              <p className="text-sm text-muted-foreground">A sessão acabou e os alunos deixaram de partilhar o ecrã. O registo fica disponível durante 30 dias.</p>
              <Button size="lg" onClick={onBack}>Voltar às turmas</Button>
            </div>
          )}
          <ClassroomGrid
            students={shown}
            unread={unread}
            selectedId={drawerOpen ? selectedId : null}
            roomCode={turma.code}
            sessionActive={turma.active}
            onOpen={openStudent}
            onToggleLock={toggleLock}
          />
        </div>
        <aside className="flex min-w-0 flex-col gap-6">
          {turma.active && (
            <section aria-labelledby="rules-title">
              <h2 id="rules-title" className="text-base font-semibold">Regras</h2>
              <div className="divide-y">
                <RuleSwitch {...AI_RULE} checked={turma.restrictAi} onChange={(restrictAi) => void setRule({ restrictAi })} />
                <RuleSwitch {...CALCULATOR_RULE} checked={turma.allowCalculator} onChange={(allowCalculator) => void setRule({ allowCalculator })} />
              </div>
            </section>
          )}
          <section aria-labelledby="activity-title" className="flex min-h-0 flex-col gap-2 xl:max-h-[calc(100dvh-20rem)]">
            <h2 id="activity-title" className="text-base font-semibold">Atividade</h2>
            <div className="overflow-y-auto px-2"><ActivityFeed events={events} onOpen={openStudent} /></div>
          </section>
        </aside>
      </main>
      <StudentDrawer
        turmaId={turma.id}
        student={selected}
        messages={messages.filter((m) => m.aluno_id === selectedId)}
        open={drawerOpen && selected !== null}
        disabled={!turma.active}
        onOpenChange={setDrawerOpen}
        onToggleLock={toggleLock}
        onLowerHand={lowerHand}
        onSendNotice={(id, text) => deliver(id, { type: "MESSAGE", text }, `Aviso enviado a ${nameOf(id)}`)}
        onSendMessage={(id, text) => save(sendPrivateMessage(supabase, turmaId, id, text), "Não foi possível enviar a mensagem")}
        onSendLink={sendLink}
        onRemove={removeStudent}
      />
    </TooltipProvider>
  )
}
