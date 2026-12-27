"use client"

import { AppWindow, BotOff, Hand, LogIn, LogOut, LockOpen, MonitorOff, type LucideIcon } from "lucide-react"
import type { SessionEvent, SessionEventType } from "@/lib/classroom-db"
import { timeOf } from "@/lib/use-server-now"
import { cn } from "@/lib/utils"

type EventStyle = { icon: LucideIcon; text: (detail: string | null) => string; tone: "calm" | "warning" | "alert" }

const EVENTS: Record<SessionEventType, EventStyle> = {
  entrou: { icon: LogIn, text: () => "Entrou na sala", tone: "calm" },
  saiu: { icon: LogOut, text: () => "Saiu da sala", tone: "alert" },
  saiu_supervisao: { icon: LogOut, text: () => "Saiu da supervisão", tone: "alert" },
  saiu_bloqueio: { icon: LockOpen, text: () => "Saiu do ecrã de bloqueio", tone: "alert" },
  fora_da_app: { icon: AppWindow, text: () => "Mudou para outra janela", tone: "warning" },
  sem_partilha: { icon: MonitorOff, text: () => "Parou de partilhar o ecrã", tone: "warning" },
  ia: { icon: BotOff, text: (tool) => (tool ? `Abriu uma IA: ${tool}` : "Abriu uma IA"), tone: "alert" },
  ajuda: { icon: Hand, text: () => "Pediu ajuda", tone: "warning" },
}

/** Avisos que ficam no cartão do aluno até o professor o abrir. */
export const STICKY_EVENTS: SessionEventType[] = ["saiu", "saiu_supervisao", "saiu_bloqueio", "ia"]

export const describeEvent = (event: SessionEvent) => (EVENTS[event.tipo] ?? EVENTS.fora_da_app).text(event.detalhe)

export function ActivityFeed({ events, onOpen }: { events: SessionEvent[]; onOpen: (alunoId: string) => void }) {
  if (events.length === 0) {
    return <p className="py-3 text-sm text-pretty text-muted-foreground">Aqui aparece quem entra, quem sai e quem precisa de atenção.</p>
  }
  return (
    <ol className="-mx-2 flex flex-col">
      {events.map((event) => {
        const { icon: Icon, tone } = EVENTS[event.tipo] ?? EVENTS.fora_da_app
        return (
          <li key={event.id}>
            <button
              type="button"
              onClick={() => onOpen(event.aluno_id)}
              className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Icon
                className={cn("mt-0.5 size-4 shrink-0", tone === "calm" && "text-muted-foreground", tone === "warning" && "text-warning", tone === "alert" && "text-destructive")}
                aria-hidden="true"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{event.aluno_nome}</span>
                <span className="text-xs text-muted-foreground">{describeEvent(event)}</span>
              </span>
              <time dateTime={event.created_at} className="font-mono text-xs text-muted-foreground tabular-nums">{timeOf(event.created_at)}</time>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
