"use client"

import { useState, type FormEvent } from "react"
import { UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { joinAsTeacher } from "@/lib/classroom-db"
import { createClient } from "@/utils/supabase/client"

/** Outro professor partilhou o "código de professor" da turma: entra e passa a geri-la também. */
export function JoinAsTeacher({ onJoined }: { onJoined: (turmaId: string) => void }) {
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || code.replace(/[^A-Za-z0-9]/g, "").length < 7) return
    setBusy(true)
    setError(null)
    try {
      const turma = await joinAsTeacher(createClient(), code)
      toast.success(`Agora também gere a turma "${turma.name}"`)
      onJoined(turma.id)
    } catch (err) {
      console.error(err)
      setError((err as { message?: string }).message ?? "Não foi possível entrar na turma.")
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mb-6 flex flex-col gap-3 rounded-xl border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Gerir a turma de outro professor</h2>
        <p className="text-xs text-muted-foreground">
          Peça-lhe o «Código de professor» que aparece no painel da turma.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor="teacher-code" className="sr-only">
            Código de professor
          </Label>
          <Input
            id="teacher-code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 12))}
            placeholder="P-1A2B3C"
            autoComplete="off"
            spellCheck={false}
            className="font-mono tracking-widest"
          />
        </div>
        <Button type="submit" disabled={busy || code.replace(/[^A-Za-z0-9]/g, "").length < 7} className="gap-1.5">
          <UserPlus aria-hidden="true" />
          {busy ? "A entrar…" : "Entrar como professor"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}
