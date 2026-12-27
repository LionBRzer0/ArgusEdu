"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Popover } from "@base-ui/react/popover"
import { ArrowLeft, ChevronDown, Copy, Maximize2, PowerOff } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/argus/confirm-button"
import { MAX_MINUTES } from "@/components/argus/session-options"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { Turma } from "@/lib/classroom-data"
import { DOWNLOAD_PATH } from "@/lib/site"
import { formatClock, timeOf, useServerNow } from "@/lib/use-server-now"
import { cn } from "@/lib/utils"

export type SetTime = (minutes: number | null, add?: boolean) => Promise<boolean>

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${label} copiado`)
  } catch {
    toast.error("Não foi possível copiar. Selecione o texto e copie à mão.")
  }
}

/** Código em grande, para projetar no quadro. */
function RoomCode({ turma }: { turma: Turma }) {
  const [open, setOpen] = useState(false)
  const origin = typeof window === "undefined" ? "" : window.location.origin
  // O QR abre /entrar, que mostra o código e abre a app do aluno (argusedu://)
  const joinUrl = `${origin}/entrar?codigo=${encodeURIComponent(turma.code)}`

  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setOpen(true)} className="gap-2.5" aria-label={`Código da sala ${turma.code}. Mostrar em grande`}>
        <span className="font-mono text-base font-semibold tracking-[0.12em] text-primary">{turma.code}</span>
        <Maximize2 className="text-muted-foreground" aria-hidden="true" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl items-center gap-8 p-8 text-center sm:p-12">
          <div className="flex flex-col gap-2">
            <DialogTitle className="px-8 text-2xl sm:text-3xl">{turma.name}</DialogTitle>
            <DialogDescription className="text-base">Abra a app ArgusEdu no computador e escreva o código da sala.</DialogDescription>
          </div>
          <output className="font-mono text-6xl font-semibold tracking-[0.08em] whitespace-nowrap text-primary sm:text-8xl">{turma.code}</output>
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:text-left">
            <div className="rounded-xl bg-white p-3">
              <QRCodeSVG value={joinUrl} size={132} bgColor="#ffffff" fgColor="#0c1a20" level="M" title="QR Code para entrar na sala" />
            </div>
            <p className="max-w-xs text-pretty text-muted-foreground">
              Ainda não tem a app? Descarregue em{" "}
              <span className="block font-medium break-words text-foreground">{origin.replace(/^https?:\/\//, "") + DOWNLOAD_PATH}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 border-t pt-6">
            <Button variant="secondary" size="lg" onClick={() => copy(turma.code, "Código")}><Copy aria-hidden="true" />Copiar código</Button>
            {/* Não mostra o código de professor: este ecrã é para projetar aos alunos */}
            <Button variant="ghost" size="lg" onClick={() => copy(turma.teacherCode, "Código de professor")}><Copy aria-hidden="true" />Copiar código de professor (para um colega)</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SessionClock({ turma, onSetTime }: { turma: Turma; onSetTime: SetTime }) {
  const now = useServerNow()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [minutes, setMinutes] = useState("")
  const start = new Date(turma.startedAt).getTime()
  const end = turma.endsAt ? new Date(turma.endsAt).getTime() : null
  const left = end === null ? null : end - now
  const closing = left !== null && left <= 5 * 60_000

  async function set(value: number | null, add = false) {
    setBusy(true)
    if (await onSetTime(value, add)) {
      setOpen(false)
      setMinutes("")
    }
    setBusy(false)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const value = Math.floor(Number(minutes))
    if (value >= 1 && value <= MAX_MINUTES) void set(value)
  }

  if (!turma.active) {
    return (
      <span className="text-sm text-muted-foreground">
        Encerrada{turma.endedAt ? ` às ${timeOf(turma.endedAt)}` : ""}
      </span>
    )
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button variant="ghost" size="lg" className="relative h-12 gap-3 overflow-hidden px-3" aria-label={end ? `Faltam ${formatClock(left!)}. Mudar o tempo` : "Sem fim marcado. Mudar o tempo"} />
        }
      >
        <span className="flex flex-col items-end leading-tight">
          <span className={cn("font-mono text-xl font-semibold tabular-nums", closing && "text-warning")}>{formatClock(left ?? now - start)}</span>
          <span className="text-[11px] font-normal text-muted-foreground">{end ? `acaba às ${timeOf(turma.endsAt!)}` : "sem fim marcado"}</span>
        </span>
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
        {end !== null && (
          <span
            aria-hidden="true"
            className={cn("absolute inset-x-0 bottom-0 h-0.5 origin-left", closing ? "bg-warning" : "bg-primary")}
            style={{ transform: `scaleX(${Math.min(1, Math.max(0, left! / (end - start)))})` }}
          />
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} align="end" className="z-50">
          <Popover.Popup className="flex w-72 flex-col gap-4 rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl shadow-black/30 outline-none">
            <Popover.Title className="text-sm font-semibold">Tempo da sessão</Popover.Title>
            {end !== null && (
              <div className="grid grid-cols-3 gap-2">
                {[5, 10, 15].map((m) => (
                  <Button key={m} variant="secondary" size="lg" disabled={busy} onClick={() => set(m, true)}>+{m} min</Button>
                ))}
              </div>
            )}
            <form onSubmit={submit} className="flex items-end gap-2">
              <label className="flex flex-1 flex-col gap-1.5 text-xs text-muted-foreground">
                Acabar daqui a (minutos)
                <Input type="number" min={1} max={MAX_MINUTES} required value={minutes} onChange={(e) => setMinutes(e.target.value)} className="h-9 text-foreground" />
              </label>
              <Button type="submit" size="lg" disabled={busy || !minutes}>Marcar</Button>
            </form>
            {end !== null && (
              <Button variant="ghost" size="lg" disabled={busy} onClick={() => set(null)}>Tirar o fim marcado</Button>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

type SessionHeaderProps = {
  turma: Turma
  onBack: () => void
  onEnd: () => void
  onSetTime: SetTime
}

export function SessionHeader({ turma, onBack, onEnd, onSetTime }: SessionHeaderProps) {
  useEffect(() => {
    const title = document.title
    document.title = `${turma.name} · ArgusEdu`
    return () => {
      document.title = title
    }
  }, [turma.name])

  return (
    <header className="sticky top-0 z-30 border-b bg-background">
      <div className="mx-auto flex w-full max-w-[1800px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 lg:px-6">
        <Button variant="ghost" size="icon-lg" onClick={onBack} aria-label="Voltar às turmas (a sessão continua)" title="Voltar às turmas (a sessão continua)">
          <ArrowLeft aria-hidden="true" />
        </Button>
        <div className="flex min-w-24 flex-1 flex-col leading-tight">
          <h1 className="truncate text-lg font-semibold tracking-tight">{turma.name}</h1>
          <span className="text-xs text-muted-foreground">{turma.examMode ? "Prova" : "Aula"}{turma.active ? " a decorrer" : ""}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {turma.active && <RoomCode turma={turma} />}
          <SessionClock turma={turma} onSetTime={onSetTime} />
          {turma.active && (
            <ConfirmButton variant="destructive" size="lg" confirmLabel="Encerrar para todos?" onConfirm={onEnd}>
              <PowerOff aria-hidden="true" />
              Encerrar
            </ConfirmButton>
          )}
        </div>
      </div>
    </header>
  )
}
