"use client"

import { AlertTriangle, BotOff, Hand, Lock, LockOpen, MessageCircle, MonitorCheck, MonitorOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Student } from "@/lib/classroom-data"
import { cn } from "@/lib/utils"

const statusLabel = { online: "Ligado", alert: "Atenção", offline: "Desligado" } as const

export function StatusDot({ status, className }: { status: Student["status"]; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-2.5 shrink-0 rounded-full",
        status === "online" && "bg-primary",
        status === "alert" && "bg-destructive",
        status === "offline" && "border-2 border-muted-foreground/60",
        className,
      )}
    >
      <span className="sr-only">{statusLabel[status]}</span>
    </span>
  )
}

/** O que o professor precisa de saber deste aluno, numa linha. */
function describe(student: Student) {
  if (student.aiTool) return { icon: BotOff, text: `IA aberta: ${student.aiTool}`, tone: "text-destructive" }
  if (student.status === "alert") return { icon: AlertTriangle, text: student.alertReason ?? "Atenção", tone: "text-destructive" }
  if (student.status === "offline") return { icon: MonitorOff, text: student.alertReason ?? "Desligado", tone: "text-muted-foreground" }
  if (student.locked) return { icon: Lock, text: "Ecrã bloqueado", tone: "text-muted-foreground" }
  return { icon: MonitorCheck, text: student.sharing ? "Na app, a partilhar o ecrã" : "Na app", tone: "text-muted-foreground" }
}

type DeskCardProps = {
  student: Student
  selected: boolean
  unread: number
  onOpen: () => void
  onToggleLock: () => void
}

export function DeskCard({ student, selected, unread, onOpen, onToggleLock }: DeskCardProps) {
  const offline = student.status === "offline"
  const { icon: Icon, text, tone } = describe(student)

  return (
    <article
      className={cn(
        "relative flex min-h-32 flex-col rounded-xl border bg-card transition-colors hover:border-foreground/30",
        student.status === "alert" && "border-destructive/60 bg-destructive/10 hover:border-destructive",
        student.handRaisedAt && "border-warning/70 bg-warning/10 hover:border-warning",
        offline && "bg-transparent",
        selected && "ring-2 ring-primary",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col gap-1.5 rounded-xl p-4 pb-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex items-center gap-2">
          <StatusDot status={student.status} />
          <span className={cn("truncate font-medium", offline && "text-muted-foreground")}>{student.name}</span>
        </span>
        <span className={cn("flex items-start gap-1.5 text-xs", tone)}>
          <Icon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span className="line-clamp-2">{text}</span>
        </span>
        {student.notice && !student.aiTool && (
          <span className="flex items-start gap-1.5 text-xs text-warning" title="Abra o aluno para marcar como visto">
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span className="line-clamp-2">{student.notice}</span>
          </span>
        )}
      </button>
      <div className="flex min-h-9 items-center gap-2 px-4 pb-2">
        <span className="font-mono text-xs text-muted-foreground">{student.desk}</span>
        {student.handRaisedAt && (
          <span className="flex items-center gap-1 text-xs font-medium text-warning"><Hand className="size-3.5" aria-hidden="true" />Pede ajuda</span>
        )}
        {unread > 0 && (
          <span className="flex items-center gap-1 text-xs font-medium text-primary">
            <MessageCircle className="size-3.5" aria-hidden="true" />
            {unread} {unread === 1 ? "nova" : "novas"}
          </span>
        )}
        {!offline && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onToggleLock}
                  aria-pressed={student.locked}
                  aria-label={student.locked ? `Desbloquear o ecrã de ${student.name}` : `Bloquear o ecrã de ${student.name}`}
                  className={cn("-mr-2 ml-auto text-muted-foreground", student.locked && "text-primary")}
                >
                  {student.locked ? <Lock /> : <LockOpen />}
                </Button>
              }
            />
            <TooltipContent>{student.locked ? "Desbloquear ecrã" : "Bloquear ecrã"}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </article>
  )
}
