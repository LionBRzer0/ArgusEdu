"use client"

import { useId, useState } from "react"
import { BookOpen, BotOff, Calculator, ClipboardCheck } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import type { SessionOptions } from "@/lib/classroom-data"
import { formatMinutes } from "@/lib/use-server-now"
import { cn } from "@/lib/utils"

const PRESETS = [45, 50, 90, 100, 120]
export const MAX_MINUTES = 720

function Choice({ checked, onSelect, name, children, className }: {
  checked: boolean
  onSelect: () => void
  name: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        checked ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="sr-only" />
      {children}
    </label>
  )
}

export function RuleSwitch({ icon: Icon, label, description, checked, onChange, disabled }: {
  icon: typeof BotOff
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-3 py-3">
      <Icon className={cn("mt-0.5 size-4 shrink-0", checked ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={id} className="text-sm font-medium">{label}</span>
        <span id={`${id}-d`} className="text-xs text-pretty text-muted-foreground">{description}</span>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-labelledby={id} aria-describedby={`${id}-d`} />
    </div>
  )
}

export const AI_RULE = {
  icon: BotOff,
  label: "Bloquear IA",
  description: "Os sites de IA não abrem na app. Se o aluno abrir um no PC, recebe um aviso com o nome da ferramenta. Não chega ao telemóvel.",
}
export const CALCULATOR_RULE = {
  icon: Calculator,
  label: "Permitir calculadora",
  description: "A app do aluno tem uma calculadora própria.",
}

/** Tipo, duração e regras: usado ao iniciar uma sessão nova e ao reabrir uma turma. */
export function SessionOptionsFields({ value, onChange }: { value: SessionOptions; onChange: (value: SessionOptions) => void }) {
  const group = useId()
  const [custom, setCustom] = useState(value.durationMin !== null && !PRESETS.includes(value.durationMin))
  const set = (patch: Partial<SessionOptions>) => onChange({ ...value, ...patch })

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Tipo</legend>
        <div className="grid grid-cols-2 gap-2">
          <Choice name={`${group}-tipo`} checked={!value.examMode} onSelect={() => set({ examMode: false })}>
            <BookOpen className="size-4" aria-hidden="true" /> Aula
          </Choice>
          {/* Numa prova o normal é não haver IA; o professor pode voltar a permitir */}
          <Choice name={`${group}-tipo`} checked={value.examMode} onSelect={() => set({ examMode: true, restrictAi: true })}>
            <ClipboardCheck className="size-4" aria-hidden="true" /> Prova
          </Choice>
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">Duração</legend>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((m) => (
            <Choice key={m} name={`${group}-tempo`} checked={!custom && value.durationMin === m} onSelect={() => { setCustom(false); set({ durationMin: m }) }}>
              {formatMinutes(m)}
            </Choice>
          ))}
          <Choice name={`${group}-tempo`} checked={custom} onSelect={() => { setCustom(true); set({ durationMin: value.durationMin ?? 60 }) }}>
            Outra
          </Choice>
          <Choice name={`${group}-tempo`} checked={!custom && value.durationMin === null} onSelect={() => { setCustom(false); set({ durationMin: null }) }}>
            Sem fim marcado
          </Choice>
        </div>
        {custom && (
          <label className="mt-3 flex items-center gap-2 text-sm">
            <Input
              type="number"
              min={1}
              max={MAX_MINUTES}
              required
              value={value.durationMin || ""}
              onChange={(e) => set({ durationMin: Math.min(MAX_MINUTES, Math.floor(Number(e.target.value))) })}
              className="h-9 w-24"
              aria-label="Duração em minutos"
            />
            minutos
          </label>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {value.durationMin === null
            ? "De 45 em 45 minutos perguntamos se quer encerrar."
            : "No fim, a sessão encerra sozinha e os ecrãs deixam de ser partilhados, mesmo com este painel fechado."}
        </p>
      </fieldset>

      <div className="divide-y border-y">
        <RuleSwitch {...AI_RULE} checked={value.restrictAi} onChange={(restrictAi) => set({ restrictAi })} />
        <RuleSwitch {...CALCULATOR_RULE} checked={value.allowCalculator} onChange={(allowCalculator) => set({ allowCalculator })} />
      </div>
    </div>
  )
}
