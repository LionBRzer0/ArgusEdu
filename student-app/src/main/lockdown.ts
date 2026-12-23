import { BrowserWindow, powerSaveBlocker, type Input } from "electron"
import type { LockdownReport } from "../shared/bridge"

/**
 * Modo exame transparente: a janela fica em ecrã inteiro e o ecrã não adormece, mas NADA é imposto
 * ao aluno. Não rouba o foco, não bloqueia atalhos do sistema e não tapa outros monitores: o aluno pode
 * sair quando quiser (botão «Sair da supervisão», fechar a janela) e o professor é avisado.
 */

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
  private powerBlocker: number | null = null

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
    this.active = false
    if (this.powerBlocker !== null) {
      powerSaveBlocker.stop(this.powerBlocker)
      this.powerBlocker = null
    }
    const win = this.getWindow()
    if (win && !win.isDestroyed()) win.setFullScreen(false)
    return { active: false }
  }
}
