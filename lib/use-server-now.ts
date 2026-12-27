import { useEffect, useState } from "react"
import { fetchClockOffset } from "@/lib/classroom-db"
import { createClient } from "@/utils/supabase/client"

let offset: Promise<number> | null = null

/** Hora do servidor (ms), atualizada a cada `intervalMs`. Um PC com o relógio errado não estraga as contagens. */
export function useServerNow(intervalMs = 1000) {
  const [delta, setDelta] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    offset ??= fetchClockOffset(createClient())
    offset.then(
      (value) => !cancelled && setDelta(value),
      (error) => {
        console.warn("Sem hora do servidor; a usar o relógio do PC", error)
        offset = null
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])

  return now + delta
}

/** "1:05:09" ou "44:59" */
export function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}

/** "45 min", "1 h 30" */
export function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`
}

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })
