"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Users } from "lucide-react"
import type { User } from "@supabase/supabase-js"
import { toast } from "sonner"
import { ClassroomGrid } from "@/components/argus/classroom-grid"
import { CommandBar } from "@/components/argus/command-bar"
import { StudentDrawer } from "@/components/argus/student-drawer"
import { TopHeader } from "@/components/argus/top-header"
import { Button } from "@/components/ui/button"
import { TooltipProvider } from "@/components/ui/tooltip"
import { HEARTBEAT_STALE_MS, type Student, type Turma } from "@/lib/classroom-data"
import {
  deleteStudent,
  deleteTurma,
  fetchStudents,
  fetchTurma,
  rowToStudent,
  saveEndSession,
  saveLockAll,
  updateStudent,
  type AlunoRow,
} from "@/lib/classroom-db"
import { ALL_STUDENTS, safeUrl, type Command } from "@/lib/commands"
import { useTeacherCommands } from "@/lib/use-teacher-commands"
import { createClient } from "@/utils/supabase/client"

type Phase = "loading" | "ready" | "empty" | "error"

const byDesk = (a: Student, b: Student) => a.desk.localeCompare(b.desk, undefined, { numeric: true })

const STALE_REASON = "Sem sinal da app (fechada à força ou sem rede)"

/** A app desktop deixou de enviar batimentos: o aluno fechou-a à força ou perdeu a rede. */
function isStale(student: Student, now: number) {
  return student.status !== "offline" && student.lastSeen !== null && now - new Date(student.lastSeen).getTime() > HEARTBEAT_STALE_MS
}

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center text-muted-foreground">
      <Users className="size-8" aria-hidden="true" />
      <p className="text-sm">{title}</p>
      {children}
    </div>
  )
}

type DashboardProps = {
  /** Sem id, abre a sessão ativa mais recente do professor. */
  turmaId: string | null
  onCreate: () => void
  /** Volta à lista de turmas (sem encerrar a sessão). */
  onBack: () => void
  /** A turma foi apagada: o painel já não tem nada para mostrar. */
  onDeleted: () => void
}

/** Motivo gravado por `sair_do_bloqueio` (utils/supabase/app-desktop.sql). */
const LEFT_LOCK_REASON = "Saiu do ecrã de bloqueio"

export function Dashboard({ turmaId, onCreate, onBack, onDeleted }: DashboardProps) {
  const supabase = useMemo(() => createClient(), [])
  const [phase, setPhase] = useState<Phase>("loading")
  const [attempt, setAttempt] = useState(0)
  const [turma, setTurma] = useState<Turma | null>(null)
  const [students, setStudents] = useState<Student[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)

  const [me, setMe] = useState<User | null>(null)
  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setMe(data.user ?? null))
  }, [supabase])
  const userId = me?.id ?? null
  const myName = (me?.user_metadata?.full_name as string | undefined) ?? me?.email ?? "Professor"
  const myAvatar = typeof me?.user_metadata?.avatar_url === "string" ? me.user_metadata.avatar_url : undefined

  const studentsRef = useRef<Student[]>([])
  useEffect(() => {
    studentsRef.current = students
  })

  // Relógio para detetar apps que deixaram de dar sinal
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(id)
  }, [])
  // Avisos de saída (do bloqueio ou da supervisão): ficam no cartão até o professor abrir o aluno,
  // porque o motivo na base de dados é substituído no batimento seguinte.
  const [notices, setNotices] = useState<Record<string, string>>({})
  const shown = useMemo(
    () =>
      students.map((s) => {
        const withNotice = notices[s.id] ? { ...s, notice: notices[s.id] } : s
        return isStale(s, now) ? { ...withNotice, status: "alert" as const, alertReason: STALE_REASON } : withNotice
      }),
    [students, now, notices],
  )
  const staleIds = shown.filter((s) => s.alertReason === STALE_REASON).map((s) => s.id).join(",")
  const warnedStale = useRef(new Set<string>())
  useEffect(() => {
    const ids = staleIds ? staleIds.split(",") : []
    for (const id of ids) {
      if (warnedStale.current.has(id)) continue
      warnedStale.current.add(id)
      const s = studentsRef.current.find((x) => x.id === id)
      if (s) toast.warning(`${s.name} (${s.desk})`, { description: STALE_REASON, duration: 10000 })
    }
    warnedStale.current.forEach((id) => {
      if (!ids.includes(id)) warnedStale.current.delete(id)
    })
  }, [staleIds])

  const loadedId = turma?.id ?? null
  const selected = shown.find((s) => s.id === selectedId) ?? null
  const commands = useTeacherCommands(supabase, loadedId)

  // Lê turma + alunos do Supabase
  useEffect(() => {
    let cancelled = false
    async function load() {
      setPhase("loading")
      try {
        const found = await fetchTurma(supabase, turmaId ?? undefined)
        if (cancelled) return
        if (!found) {
          setTurma(null)
          setStudents([])
          setPhase("empty")
          return
        }
        const list = await fetchStudents(supabase, found.id)
        if (cancelled) return
        setTurma(found)
        setStudents(list)
        setSelectedId(null)
        setDrawerOpen(false)
        setPhase("ready")
      } catch (error) {
        console.error(error)
        if (!cancelled) setPhase("error")
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [supabase, turmaId, attempt])

  // Alterações nos alunos (alunos a entrar/sair, estado da partilha…) chegam ao vivo
  useEffect(() => {
    if (!loadedId) return
    const channel = supabase
      .channel(`alunos-${loadedId}-${Math.random().toString(36).slice(2)}`) // nome único: evita reutilizar um canal já a fechar (modo estrito do React)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "alunos", filter: `turma_id=eq.${loadedId}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const removedId = (payload.old as { id?: string }).id
            if (removedId) setStudents((prev) => prev.filter((s) => s.id !== removedId))
            return
          }
          const incoming = rowToStudent(payload.new as AlunoRow)
          // Aluno saiu da app de exame ou parou a partilha: avisa o professor (o cartão também fica vermelho)
          const previous = studentsRef.current.find((s) => s.id === incoming.id)
          // O aluno pode sair da supervisão quando quiser: fica offline com o motivo (ex.: «Saiu da supervisão»)
          const leftSupervision = incoming.status === "offline" && Boolean(incoming.alertReason)
          if (
            (incoming.status === "alert" || leftSupervision) &&
            previous &&
            previous.status !== "offline" &&
            (previous.status !== incoming.status || previous.alertReason !== incoming.alertReason)
          ) {
            const time = new Date().toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })
            const description = `${incoming.alertReason ?? "Alerta"} · ${time}`
            const left = leftSupervision || incoming.alertReason === LEFT_LOCK_REASON
            if (left) setNotices((prev) => ({ ...prev, [incoming.id]: description }))
            toast.warning(`${incoming.name} (${incoming.desk})`, {
              description,
              // Saídas ficam até o professor fechar o aviso
              duration: left ? Infinity : 10000,
              closeButton: left,
            })
          }
          setStudents((prev) =>
            prev.some((s) => s.id === incoming.id)
              ? prev.map((s) => (s.id === incoming.id ? incoming : s))
              : [...prev, incoming].sort(byDesk),
          )
        },
      )
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [supabase, loadedId])

  /** Corre a gravação; se falhar, avisa e volta a ler o estado real da base de dados. */
  async function save(task: Promise<unknown>, failMessage: string) {
    try {
      await task
    } catch (error) {
      console.error(error)
      toast.error(failMessage)
      if (loadedId) {
        try {
          setStudents(await fetchStudents(supabase, loadedId))
        } catch {}
      }
    }
  }

  /** Envia um comando em tempo real a um aluno (ou a todos) e avisa se não saiu. */
  async function deliver(to: string, command: Command, successMessage?: string) {
    const ok = await commands.send(to, command)
    if (!ok) {
      toast.error("Não foi possível entregar o comando", {
        description: "O canal da sala ainda não está ligado. Tente outra vez dentro de alguns segundos.",
      })
    } else if (successMessage) {
      toast.success(successMessage)
    }
    return ok
  }

  function update(id: string, patch: (s: Student) => Partial<Student>) {
    const current = students.find((s) => s.id === id)
    if (!current) return
    const changes = patch(current)
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...changes } : s)))
    void save(updateStudent(supabase, id, changes), "Não foi possível guardar a alteração")
  }

  function nameOf(id: string) {
    return students.find((s) => s.id === id)?.name ?? "Aluno"
  }

  function openStudent(id: string) {
    setNotices((prev) => {
      if (!prev[id]) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
    setSelectedId(id)
    setDrawerOpen(true)
  }

  // ── Comandos para um aluno ────────────────────────────────────────────────

  function toggleLock(id: string) {
    const locked = !students.find((s) => s.id === id)?.locked
    update(id, () => ({ locked })) // guarda na base de dados (se o aluno recarregar a página continua bloqueado)
    void deliver(id, { type: locked ? "LOCK_SCREEN" : "UNLOCK_SCREEN" }) // e bloqueia na hora
    toast(locked ? `Tela de ${nameOf(id)} bloqueada` : `Tela de ${nameOf(id)} desbloqueada`)
  }

  function sendMessage(id: string, message: string) {
    void deliver(id, { type: "MESSAGE", text: message }, `Mensagem enviada para ${nameOf(id)}`)
  }

  async function sendLink(to: string, rawUrl: string) {
    const url = safeUrl(rawUrl)
    if (!url) {
      toast.error("Endereço inválido", { description: "Use um endereço http:// ou https://" })
      return false
    }
    return deliver(
      to,
      { type: "NAVIGATE_TO", url },
      to === ALL_STUDENTS ? "Link enviado a todos os alunos" : `Link enviado para ${nameOf(to)}`,
    )
  }

  async function removeStudent(id: string) {
    const name = nameOf(id)
    setDrawerOpen(false)
    setStudents((prev) => prev.filter((s) => s.id !== id))
    toast(`${name} removido do monitoramento`)
    await commands.send(id, { type: "REMOVE_STUDENT" }) // a app do aluno confirma na base de dados e sai do modo exame
    await save(deleteStudent(supabase, id), "Não foi possível remover o aluno")
  }

  // ── Comandos para toda a turma ────────────────────────────────────────────

  function lockAll(locked: boolean) {
    if (!turma) return
    setStudents((prev) => prev.map((s) => (s.status === "offline" ? s : { ...s, locked })))
    void deliver(ALL_STUDENTS, { type: locked ? "LOCK_SCREEN" : "UNLOCK_SCREEN" })
    void save(saveLockAll(supabase, turma.id, locked), "Não foi possível guardar o bloqueio")
    toast(locked ? "Todas as telas bloqueadas" : "Todas as telas desbloqueadas")
  }

  /** Encerra a sessão: os alunos param de partilhar e saem da sala (a turma fica guardada para reabrir). */
  function endSession() {
    if (!turma) return
    const id = turma.id
    const endedAt = new Date().toISOString()
    setTurma({ ...turma, active: false, endedAt })
    setDrawerOpen(false)
    setStudents((prev) =>
      prev.map((s) => ({
        ...s,
        status: "offline",
        activeWindow: "Desconectado",
        locked: false,
        sharing: false,
        alertReason: undefined,
      })),
    )
    toast.error("Sessão encerrada", { description: "As apps dos alunos saem do modo exame." })
    void (async () => {
      // Primeiro a base de dados: é por ela que a app do aluno confirma que pode libertar o ecrã
      await save(saveEndSession(supabase, id, endedAt), "Não foi possível encerrar a sessão")
      await deliver(ALL_STUDENTS, { type: "END_SESSION" })
    })()
  }

  /** Apaga a turma e os seus alunos. Os alunos ligados são avisados primeiro. */
  async function deleteThisTurma() {
    if (!turma) return
    await commands.send(ALL_STUDENTS, { type: "END_SESSION" })
    try {
      await deleteTurma(supabase, turma.id)
      toast.success(`Turma "${turma.name}" apagada`)
      onDeleted()
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível apagar a turma")
    }
  }

  if (phase === "loading") return <Notice title="A carregar a turma…" />

  if (phase === "error")
    return (
      <Notice title="Não foi possível carregar a turma.">
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          Tentar novamente
        </Button>
      </Notice>
    )

  if (phase === "empty" || !turma)
    return (
      <Notice title="Ainda não tem nenhuma turma.">
        <Button size="sm" onClick={onCreate}>
          Criar turma
        </Button>
      </Notice>
    )

  return (
    <TooltipProvider>
      <div className="flex-1">
        <TopHeader
          sessionName={turma.name}
          roomCode={turma.code}
          teacherCode={turma.teacherCode}
          canDelete={userId !== null && userId === turma.ownerId}
          teacherName={myName}
          teacherAvatar={myAvatar}
          sessionActive={turma.active}
          startedAt={turma.startedAt}
          endedAt={turma.endedAt}
          onEndSession={endSession}
          onDelete={deleteThisTurma}
          onBack={onBack}
        />
        <main className="mx-auto w-full max-w-[1800px] p-4 lg:p-6">
          <CommandBar
            disabled={!turma.active || !commands.ready}
            onLockAll={lockAll}
            onSendLink={(url) => sendLink(ALL_STUDENTS, url)}
            onSendMessage={(text) => void deliver(ALL_STUDENTS, { type: "MESSAGE", text }, "Aviso enviado a todos os alunos")}
          />
          <ClassroomGrid students={shown} selectedId={drawerOpen ? selectedId : null} onOpen={openStudent} onToggleLock={toggleLock} />
        </main>
        <StudentDrawer
          turmaId={turma.id}
          student={selected}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          onToggleLock={toggleLock}
          onSendMessage={sendMessage}
          onSendLink={sendLink}
          onRemove={removeStudent}
        />
      </div>
    </TooltipProvider>
  )
}
