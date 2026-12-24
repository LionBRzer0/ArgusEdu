"use client"

import { useState } from "react"
import { Search } from "lucide-react"
import { DeskCard } from "@/components/argus/desk-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Student } from "@/lib/classroom-data"
import { cn } from "@/lib/utils"

type Filter = "all" | "attention" | "online" | "locked" | "offline"

export const needsAttention = (s: Student) => s.status === "alert" || Boolean(s.handRaisedAt) || Boolean(s.notice)

const FILTERS: { id: Filter; label: string; match: (s: Student) => boolean }[] = [
  { id: "all", label: "Todos", match: () => true },
  { id: "attention", label: "Precisam de atenção", match: needsAttention },
  { id: "online", label: "Ligados", match: (s) => s.status !== "offline" },
  { id: "locked", label: "Bloqueados", match: (s) => s.locked },
  { id: "offline", label: "Desligados", match: (s) => s.status === "offline" },
]

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

type ClassroomGridProps = {
  students: Student[]
  unread: Record<string, number>
  selectedId: string | null
  roomCode: string
  sessionActive: boolean
  onOpen: (id: string) => void
  onToggleLock: (id: string) => void
}

export function ClassroomGrid({ students, unread, selectedId, roomCode, sessionActive, onOpen, onToggleLock }: ClassroomGridProps) {
  const [filter, setFilter] = useState<Filter>("all")
  const [query, setQuery] = useState("")
  const term = normalize(query.trim())
  const matches = FILTERS.find((f) => f.id === filter)!.match
  const visible = students.filter((s) => matches(s) && (!term || normalize(`${s.name} ${s.desk}`).includes(term)))

  if (students.length === 0) {
    return (
      <div className="flex min-h-80 flex-col items-center justify-center gap-4 rounded-2xl border border-dashed p-8 text-center">
        {sessionActive ? (
          <>
            <p className="text-lg font-medium">À espera dos alunos</p>
            <output className="font-mono text-5xl font-semibold tracking-[0.1em] text-primary">{roomCode}</output>
            <p className="max-w-sm text-sm text-pretty text-muted-foreground">Os alunos escrevem este código na app ArgusEdu e aparecem aqui assim que entram.</p>
          </>
        ) : (
          <p className="text-muted-foreground">Nenhum aluno entrou nesta sessão.</p>
        )}
      </div>
    )
  }

  return (
    <section aria-label="Alunos" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar alunos">
          {FILTERS.map(({ id, label, match }) => {
            const count = students.filter(match).length
            return (
              <Button
                key={id}
                variant="ghost"
                size="lg"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={cn("text-muted-foreground", filter === id && "bg-secondary text-foreground dark:hover:bg-secondary")}
              >
                {label}
                <span className={cn("font-mono tabular-nums", id === "attention" && count > 0 && "text-destructive")}>{count}</span>
              </Button>
            )
          })}
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Procurar aluno ou mesa" aria-label="Procurar aluno ou mesa" className="h-9 pl-8" />
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-10 text-sm text-muted-foreground">
          {filter === "attention" && !term ? "Está tudo bem: ninguém precisa de atenção." : "Nenhum aluno corresponde."}
          <Button variant="outline" onClick={() => { setFilter("all"); setQuery("") }}>Ver todos</Button>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-3">
          {visible.map((student) => (
            <DeskCard
              key={student.id}
              student={student}
              selected={selectedId === student.id}
              unread={unread[student.id] ?? 0}
              onOpen={() => onOpen(student.id)}
              onToggleLock={() => onToggleLock(student.id)}
            />
          ))}
        </div>
      )}
    </section>
  )
}
