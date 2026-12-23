import { BrowserWindow, globalShortcut, powerSaveBlocker, screen, type Display, type Input } from "electron"
import type { LockdownReport } from "../shared/bridge"
import { forceForeground, isForeground } from "./win-foreground"

/**
 * Modo exame transparente: a janela fica em ecrã inteiro e o ecrã não adormece, mas NADA é imposto
 * ao aluno. Não rouba o foco, não bloqueia atalhos do sistema e não tapa outros monitores: o aluno pode
 * sair quando quiser (botão «Sair da supervisão», fechar a janela) e o professor é avisado.
 *
 * Exceção: quando o PROFESSOR bloqueia o ecrã, o bloqueio é a sério (kiosk, por cima de tudo, outros
 * monitores tapados, Alt+Tab e afins engolidos, volta à frente se perder o foco). A saída fácil continua
 * no próprio ecrã de bloqueio: «Sair do bloqueio» (liberta logo e avisa o professor) e «Sair da supervisão».
 * Não dá para bloquear Ctrl+Alt+Del nem Win+L a partir de uma app sem privilégios.
 */

/** Atalhos do sistema engolidos só enquanto o ecrã está bloqueado pelo professor. */
const HARD_LOCK_SHORTCUTS = [
  "Alt+Tab",
  "Alt+Shift+Tab",
  "Alt+Esc",
  "Alt+F4",
  "Alt+Space",
  "Ctrl+Esc",
  "Super+D",
  "Super+E",
  "Super+R",
  "Super+S",
  "Super+Tab",
  "Super+M",
  "Super+Up",
  "Super+Down",
  "Super+Left",
  "Super+Right",
  "F11",
]

/** Teclas que recarregavam a interface ou abriam as ferramentas de programador (perdia-se o estado da prova). */
export function isBlockedInput(input: Input): boolean {
  if (input.type !== "keyDown") return false
  const key = input.key.toLowerCase()
  const ctrl = input.control || input.meta
  if (key === "f5" || key === "f12") return true
  if (ctrl && key === "r") return true
  if (ctrl && input.shift && ["i", "j", "c"].includes(key)) return true
  return false
}

export class Lockdown {
  active = false
  /** Ecrã bloqueado pelo professor: prende a janela até o aluno sair do bloqueio ou o professor desbloquear. */
  hardLocked = false
  private powerBlocker: number | null = null
  private covers: BrowserWindow[] = []
  private watchingDisplays = false
  private holdTimer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly getWindow: () => BrowserWindow | null) {}

  enable(): LockdownReport {
    const win = this.getWindow()
    if (!win) return { active: false }
    this.active = true
    win.setFullScreen(true)
    win.show()
    win.focus()
    if (this.powerBlocker === null) this.powerBlocker = powerSaveBlocker.start("prevent-display-sleep")
    return { active: true }
  }

  disable(): LockdownReport {
    this.setHardLock(false)
    this.active = false
    if (this.powerBlocker !== null) {
      powerSaveBlocker.stop(this.powerBlocker)
      this.powerBlocker = null
    }
    const win = this.getWindow()
    if (win && !win.isDestroyed()) win.setFullScreen(false)
    return { active: false }
  }

  /** Liga/desliga o bloqueio a sério (só com o modo exame ativo). Devolve se ficou bloqueado. */
  setHardLock(on: boolean): boolean {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return false
    if (on && !this.active) return false
    if (on === this.hardLocked) return on
    this.hardLocked = on
    if (on) {
      win.setMinimizable(false)
      win.setSkipTaskbar(true)
      win.setKiosk(true)
      win.setAlwaysOnTop(true, "screen-saver")
      win.setVisibleOnAllWorkspaces(true)
      for (const accelerator of HARD_LOCK_SHORTCUTS) {
        try {
          globalShortcut.register(accelerator, () => this.refocus())
        } catch {
          // o Windows não deixa registar alguns atalhos; o regresso ao foco cobre o resto
        }
      }
      // No Windows o globalShortcut não consegue Alt+Tab nem Win+D: se outra janela ficar à frente, volta logo
      this.holdTimer = setInterval(() => this.keepInFront(), 300)
      this.coverOtherDisplays()
      if (!this.watchingDisplays) {
        this.watchingDisplays = true // `screen` só depois de a app estar pronta
        screen.on("display-added", () => this.hardLocked && this.coverOtherDisplays())
        screen.on("display-removed", () => this.hardLocked && this.coverOtherDisplays())
      }
      this.refocus()
    } else {
      if (this.holdTimer) clearInterval(this.holdTimer)
      this.holdTimer = null
      globalShortcut.unregisterAll()
      for (const cover of this.covers) if (!cover.isDestroyed()) cover.destroy()
      this.covers = []
      win.setAlwaysOnTop(false)
      win.setVisibleOnAllWorkspaces(false)
      win.setKiosk(false)
      win.setSkipTaskbar(false)
      win.setMinimizable(true)
      if (this.active) win.setFullScreen(true)
    }
    return on
  }

  /** Com o ecrã bloqueado, traz a janela de volta para a frente. */
  refocus() {
    const win = this.getWindow()
    if (!this.hardLocked || !win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.setAlwaysOnTop(true, "screen-saver")
    win.show()
    win.moveTop()
    win.focus()
    try {
      forceForeground(win.getNativeWindowHandle()) // no Windows, focus() vindo de segundo plano é recusado
    } catch (error) {
      console.warn("Não foi possível trazer a janela para a frente", error)
    }
  }

  /** Enquanto bloqueado: se a janela deixou de estar à frente, traz de volta. */
  private keepInFront() {
    const win = this.getWindow()
    if (!this.hardLocked || !win || win.isDestroyed()) return
    let front: boolean | null = null
    try {
      front = isForeground(win.getNativeWindowHandle())
    } catch {
      front = null
    }
    if (front === false || (front === null && !win.isFocused())) this.refocus()
  }

  private coverOtherDisplays() {
    for (const cover of this.covers) if (!cover.isDestroyed()) cover.destroy()
    this.covers = []
    const win = this.getWindow()
    if (!win) return
    const main = screen.getDisplayMatching(win.getBounds())
    for (const display of screen.getAllDisplays()) if (display.id !== main.id) this.covers.push(this.createCover(display))
  }

  private createCover(display: Display) {
    const cover = new BrowserWindow({
      ...display.bounds,
      frame: false,
      show: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      closable: false,
      backgroundColor: "#000000",
      webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
    })
    cover.setAlwaysOnTop(true, "screen-saver")
    cover.setFullScreen(true)
    void cover.loadURL("data:text/html;charset=utf-8,<body style='background:#000'></body>")
    cover.once("ready-to-show", () => cover.showInactive())
    return cover
  }
}
