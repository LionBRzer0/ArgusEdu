/**
 * Só no Windows e só enquanto o PROFESSOR tem o ecrã bloqueado: traz a janela de volta para a frente
 * mesmo quando o Windows recusa o `focus()` normal a uma app em segundo plano (Alt+Tab, Win+D).
 * Não interceta nem lê o teclado. Fora do Windows, ou se falhar, não faz nada.
 */

type Koffi = typeof import("koffi")

const VK_MENU = 0x12
const SW_RESTORE = 9
const KEYEVENTF_KEYUP = 0x2

type Native = {
  koffi: Koffi
  GetForegroundWindow: () => number
  GetWindowThreadProcessId: (hwnd: number, pid: null) => number
  GetCurrentThreadId: () => number
  AttachThreadInput: (from: number, to: number, attach: boolean) => boolean
  SetForegroundWindow: (hwnd: number) => boolean
  BringWindowToTop: (hwnd: number) => boolean
  ShowWindow: (hwnd: number, cmd: number) => boolean
  IsIconic: (hwnd: number) => boolean
  keybd_event: (vk: number, scan: number, flags: number, extra: number) => void
}

let native: Native | null | undefined

function loadNative(): Native | null {
  if (native !== undefined) return native
  native = null
  if (process.platform !== "win32") return native
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require("koffi") as Koffi
    const user32 = koffi.load("user32.dll")
    const kernel32 = koffi.load("kernel32.dll")
    native = {
      koffi,
      GetForegroundWindow: user32.func("intptr_t __stdcall GetForegroundWindow()"),
      GetWindowThreadProcessId: user32.func("uint32_t __stdcall GetWindowThreadProcessId(intptr_t, void *)"),
      GetCurrentThreadId: kernel32.func("uint32_t __stdcall GetCurrentThreadId()"),
      AttachThreadInput: user32.func("bool __stdcall AttachThreadInput(uint32_t, uint32_t, bool)"),
      SetForegroundWindow: user32.func("bool __stdcall SetForegroundWindow(intptr_t)"),
      BringWindowToTop: user32.func("bool __stdcall BringWindowToTop(intptr_t)"),
      ShowWindow: user32.func("bool __stdcall ShowWindow(intptr_t, int)"),
      IsIconic: user32.func("bool __stdcall IsIconic(intptr_t)"),
      keybd_event: user32.func("void __stdcall keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)"),
    }
  } catch (error) {
    console.warn("Recuperar o foco no Windows indisponível", error)
    native = null
  }
  return native ?? null
}

function hwndOf(handle: Buffer): number {
  return Number(handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0)))
}

/** A janela está mesmo à frente no Windows? (null fora do Windows) */
export function isForeground(handle: Buffer): boolean | null {
  const n = loadNative()
  if (!n) return null
  return n.GetForegroundWindow() === hwndOf(handle)
}

/**
 * Traz a janela para a frente mesmo vinda de segundo plano: o Windows só deixa mudar o primeiro plano
 * a quem recebeu o último input, por isso liga-se à fila de input da janela da frente e simula um Alt
 * (truque documentado do SetForegroundWindow). Devolve se conseguiu.
 */
export function forceForeground(handle: Buffer): boolean {
  const n = loadNative()
  if (!n) return false
  const hwnd = hwndOf(handle)
  const front = n.GetForegroundWindow()
  if (front === hwnd) return true
  if (n.IsIconic(hwnd)) n.ShowWindow(hwnd, SW_RESTORE)
  const me = n.GetCurrentThreadId()
  const other = front ? n.GetWindowThreadProcessId(front, null) : 0
  const attached = other && other !== me ? n.AttachThreadInput(me, other, true) : false
  n.keybd_event(VK_MENU, 0, 0, 0)
  n.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
  n.BringWindowToTop(hwnd)
  const ok = n.SetForegroundWindow(hwnd)
  if (attached) n.AttachThreadInput(me, other, false)
  return ok && n.GetForegroundWindow() === hwnd
}
