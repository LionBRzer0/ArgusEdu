import { BrowserWindow, globalShortcut, powerSaveBlocker, screen, type Display, type Input } from "electron"
import type { LockdownReport } from "../shared/bridge"

/**
 * Modo exame no Windows, dentro do que uma app sem privilégios de administrador consegue fazer:
 *  - janela em kiosk (ecrã inteiro, sem moldura, esconde a barra de tarefas) e sempre por cima de tudo;
 *  - os outros monitores ficam tapados;
 *  - atalhos globais que o Windows deixa registar ficam "engolidos" (Alt+Tab, Win+D, F12…);
 *  - a janela não fecha, não minimiza e volta à frente se perder o foco (e o professor é avisado).
 *
 * O que NÃO dá para bloquear a partir de uma app: Ctrl+Alt+Del (e o Gestor de Tarefas a partir dele),
 * Win+L e o botão de energia. Para isso é preciso uma política de grupo / conta de exame no Windows.
 * Se o aluno fechar a app à força, o batimento para e o painel marca-o "sem sinal".
 */

const SHORTCUTS = [
  "Alt+Tab",
  "Alt+Shift+Tab",
  "Alt+Esc",
  "Alt+F4",
  "Alt+Space",
  "Ctrl+Esc",
  "Ctrl+Shift+Esc",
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
  "Super+Shift+S",
  "Super+PrintScreen",
  "PrintScreen",
  "F11",
  "F12",
  "Ctrl+Shift+I",
  "CommandOrControl+R",
  "CommandOrControl+W",
  "CommandOrControl+Q",
  "CommandOrControl+N",
  "CommandOrControl+T",
]

/** Teclas bloqueadas dentro da própria janela (antes de chegarem à página). */
export function isBlockedInput(input: Input): boolean {
  if (input.type !== "keyDown") return false
  const key = input.key.toLowerCase()
  const ctrl = input.control || input.meta
  if (input.alt && key === "f4") return true
  if (key === "f5" || key === "f11" || key === "f12") return true
  if (ctrl && ["r", "w", "q", "n", "t", "p", "s", "o", "u", "j"].includes(key)) return true
  if (ctrl && input.shift && ["i", "j", "c", "delete"].includes(key)) return true
  return false
}

export class Lockdown {
  active = false
  private covers: BrowserWindow[] = []
  private powerBlocker: number | null = null
  private report: LockdownReport = { active: false, blocked: [], notBlocked: [] }

  private watchingDisplays = false

  constructor(private readonly getWindow: () => BrowserWindow | null) {}

  enable(): LockdownReport {
    const win = this.getWindow()
    if (!win) return this.report
    this.active = true

    win.setMinimizable(false)
    win.setClosable(false)
    win.setResizable(false)
    win.setMovable(false)
    win.setSkipTaskbar(true)
    win.setKiosk(true)
    win.setFullScreen(true)
    win.setAlwaysOnTop(true, "screen-saver")
    win.setVisibleOnAllWorkspaces(true)
    win.show()
    win.focus()

    this.coverOtherDisplays()
    if (!this.watchingDisplays) {
      // `screen` só pode ser usado depois de a app estar pronta, por isso só agora
      this.watchingDisplays = true
      screen.on("display-added", () => this.active && this.coverOtherDisplays())
      screen.on("display-removed", () => this.active && this.coverOtherDisplays())
    }

    const blocked: string[] = []
    const notBlocked: string[] = []
    for (const accelerator of SHORTCUTS) {
      try {
        if (globalShortcut.register(accelerator, () => this.refocus())) blocked.push(accelerator)
        else notBlocked.push(accelerator)
      } catch {
        notBlocked.push(accelerator)
      }
    }
    notBlocked.push("Ctrl+Alt+Del", "Win+L")

    if (this.powerBlocker === null) this.powerBlocker = powerSaveBlocker.start("prevent-display-sleep")

    this.report = { active: true, blocked, notBlocked }
    return this.report
  }

  disable(): LockdownReport {
    this.active = false
    globalShortcut.unregisterAll()
    for (const cover of this.covers) if (!cover.isDestroyed()) cover.destroy()
    this.covers = []
    if (this.powerBlocker !== null) {
      powerSaveBlocker.stop(this.powerBlocker)
      this.powerBlocker = null
    }

    const win = this.getWindow()
    if (win && !win.isDestroyed()) {
      win.setAlwaysOnTop(false)
      win.setKiosk(false)
      win.setFullScreen(false)
      win.setSkipTaskbar(false)
      win.setVisibleOnAllWorkspaces(false)
      win.setMinimizable(true)
      win.setClosable(true)
      win.setResizable(true)
      win.setMovable(true)
    }
    this.report = { active: false, blocked: [], notBlocked: [] }
    return this.report
  }

  /** Traz a janela de exame de volta para a frente. */
  refocus() {
    const win = this.getWindow()
    if (!this.active || !win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    if (!win.isFullScreen()) win.setFullScreen(true)
    win.setAlwaysOnTop(true, "screen-saver")
    win.show()
    win.moveTop()
    win.focus()
  }

  /** Tapa com uma janela preta cada monitor que não seja o da janela de exame. */
  private coverOtherDisplays() {
    for (const cover of this.covers) if (!cover.isDestroyed()) cover.destroy()
    this.covers = []
    const win = this.getWindow()
    if (!win) return
    const main = screen.getDisplayMatching(win.getBounds())
    for (const display of screen.getAllDisplays()) {
      if (display.id !== main.id) this.covers.push(this.createCover(display))
    }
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
