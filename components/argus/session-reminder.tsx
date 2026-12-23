"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { REMINDER_MS, type TurmaListItem } from "@/lib/classroom-data"
import { fetchTurmas, keepSessionOpen, saveEndSession, setSessionTime } from "@/lib/classroom-db"
import { ALL_STUDENTS, sendCommandOnce } from "@/lib/commands"
import { formatMinutes, useServerNow } from "@/lib/use-server-now"
import { createClient } from "@/utils/supabase/client"

/**
 * Sessões sem fim marcado: de 45 em 45 minutos pergunta se a aula continua, em qualquer ecrã do painel.
 * A última resposta fica na base de dados, por isso vale depois de recarregar e para os outros professores da turma.
 */
export function SessionReminder() {
  const supabase = useMemo(() => createClient(), [])
  const now = useServerNow(5000)
  const [open, setOpen] = useState<TurmaListItem[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setOpen((await fetchTurmas(supabase)).filter((t) => t.active && !t.endsAt))
    } catch (error) {
      console.warn("Não foi possível verificar as sessões abertas", error)
    }
  }, [supabase])

  useEffect(() => {
    void load()
    const id = setInterval(() => void load(), 30_000)
    const onVisible = () => document.visibilityState === "visible" && void load()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [load])

  const due = open.find((t) => now - new Date(t.confirmedAt).getTime() >= REMINDER_MS) ?? null

  // Chama a atenção no separador se o professor estiver noutro
  const dueName = due?.name
  useEffect(() => {
    if (!dueName) return
    const title = document.title
    document.title = `Encerrar ${dueName}?`
    return () => {
      document.title = title
    }
  }, [dueName])

  async function answer(turma: TurmaListItem, action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      setOpen((prev) => prev.filter((t) => t.id !== turma.id))
      toast.success(done)
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível guardar a resposta", { description: "Verifique a ligação e tente outra vez." })
    } finally {
      setBusy(false)
      void load()
    }
  }

  if (!due) return null
  const minutes = Math.floor((now - new Date(due.startedAt).getTime()) / 60_000)

  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="max-w-md">
        <div className="flex flex-col gap-2">
          <DialogTitle>A sessão «{due.name}» ainda está aberta. Quer encerrar?</DialogTitle>
          <DialogDescription>
            Está aberta há {formatMinutes(minutes)} e não tem fim marcado. Enquanto estiver aberta, os alunos ligados continuam a partilhar o ecrã.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-2">
          <Button
            size="lg"
            className="h-11"
            disabled={busy}
            onClick={() => answer(due, () => keepSessionOpen(supabase, due.id), "A sessão continua. Voltamos a perguntar daqui a 45 minutos.")}
          >
            Continuar a sessão
          </Button>
          <Button
            size="lg"
            variant="secondary"
            className="h-11"
            disabled={busy}
            onClick={() =>
              answer(due, async () => {
                await setSessionTime(supabase, due.id, 10)
                void sendCommandOnce(supabase, due.id, ALL_STUDENTS, { type: "SESSION_UPDATED" })
              }, "A sessão encerra sozinha daqui a 10 minutos.")
            }
          >
            Encerrar daqui a 10 minutos
          </Button>
          <Button
            size="lg"
            variant="destructive"
            className="h-11"
            disabled={busy}
            onClick={() =>
              answer(due, async () => {
                await saveEndSession(supabase, due.id)
                void sendCommandOnce(supabase, due.id, ALL_STUDENTS, { type: "END_SESSION" })
              }, `Sessão «${due.name}» encerrada`)
            }
          >
            Encerrar agora
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
