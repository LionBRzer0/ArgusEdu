/** Utilitários de interface partilhados pelos ecrãs da app. */

export const root = document.getElementById("app")!

export function esc(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

export function $<T extends HTMLElement = HTMLElement>(selector: string, parent: ParentNode = root) {
  return parent.querySelector<T>(selector)!
}

export function errorMessage(error: unknown, fallback: string) {
  return (error as { message?: string } | null)?.message || fallback
}

export function formatCode(value: string) {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)
  return clean.length > 3 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean
}

/** 3725000 → «1:02:05»; 65000 → «1:05». */
export function formatDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}

export function formatTime(date: string | number | Date) {
  return new Date(date).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })
}

/** Tempo já decorrido: a partir de um dia, «14 dias e 1 h» em vez de «337:58:24». */
export function formatElapsed(ms: number) {
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 24) return formatDuration(ms)
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? "dia" : "dias"}${hours % 24 ? ` e ${hours % 24} h` : ""}`
}

/** Dias de calendário entre hoje e a data: 0 hoje, -1 ontem, 1 amanhã. */
function dayOffset(date: Date) {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000
  return day(date) - day(new Date())
}

function formatDate(date: Date) {
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString("pt-PT", { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) })
}

const NEAR_DAYS: Record<number, string> = { [-1]: "ontem", 0: "hoje", 1: "amanhã" }

/** «hoje às 10:30», «ontem às 09:15», «12 de dezembro». */
export function formatDay(iso: string) {
  const date = new Date(iso)
  const near = NEAR_DAYS[dayOffset(date)]
  return near ? `${near} às ${formatTime(date)}` : formatDate(date)
}

/** Para «Começou …» e «Termina …»: «às 10:30», «ontem às 09:15», «a 10 de dezembro, às 09:15». */
export function formatMoment(value: string | number) {
  const date = new Date(value)
  const offset = dayOffset(date)
  const time = `às ${formatTime(date)}`
  if (offset === 0) return time
  return NEAR_DAYS[offset] ? `${NEAR_DAYS[offset]} ${time}` : `a ${formatDate(date)}, ${time}`
}

const ICONS = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  classes: '<path d="M4 4.5A2.5 2.5 0 0 1 6.500 2H20v20H6.500A2.500 2.500 0 0 1 4 19.500z"/><path d="M4 19.500A2.500 2.500 0 0 1 6.500 17H20"/>',
  notes: '<path d="M12 20h9"/><path d="M16.500 3.500a2.100 2.100 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  study: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.500 2M9 2h6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.500"/><rect x="14" y="3" width="7" height="7" rx="1.500"/><rect x="3" y="14" width="7" height="7" rx="1.500"/><path d="m14.500 17.500 2 2 4-4"/>',
  calculator: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 18.500h.01M12 18.500h4"/>',
  page: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  overview: '<path d="M3 12h4l3 8 4-16 3 8h4"/>',
  hand: '<path d="M7 11V5.500a1.500 1.500 0 0 1 3 0V10m0-5.500v-1a1.500 1.500 0 0 1 3 0V10m0-5a1.500 1.500 0 0 1 3 0v6m0-3.500a1.500 1.500 0 0 1 3 0V15a7 7 0 0 1-7 7c-3 0-4.500-1.500-6-4l-2.700-4.600a1.500 1.500 0 0 1 2.500-1.600L7 14"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  forward: '<path d="m9 18 6-6-6-6"/>',
  reload: '<path d="M20 11a8 8 0 1 0-.6 4M20 4v7h-7"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
}
export type IconName = keyof typeof ICONS

export function icon(name: IconName) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
}

export const brand = `<div class="brand"><svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M2 16S7 7 16 7s14 9 14 9-5 9-14 9S2 16 2 16z" fill="none" stroke="currentColor" stroke-width="2.500"/><circle cx="16" cy="16" r="4.500" fill="currentColor"/></svg>ArgusEdu</div>`

/** Ecrã simples com um cartão ao centro (login, consentimento, erros). */
export function screen(inner: string, wide = false) {
  root.innerHTML = `<main class="center">${brand}<section class="card${wide ? " wide" : ""}">${inner}</section></main>`
}

/** Cor de capa da turma: sempre a mesma para a mesma turma. */
export function toneOf(id: string) {
  let hash = 0
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
  return `tone-${hash % 6}`
}
