import path from "node:path"
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  screen,
  session,
  WebContentsView,
  type WebContents,
} from "electron"
import { aiServiceForTitle, aiServiceForUrl } from "../shared/ai"
import { IPC, type BlockedPage, type ExamNavigation } from "../shared/bridge"
import { isBlockedInput, Lockdown } from "./lockdown"
import { startOAuth } from "./oauth"

const PROTOCOL = "argusedu"
const EXAM_PARTITION = "persist:argus-exame"

let win: BrowserWindow | null = null
let examView: WebContentsView | null = null
let examVisible = false
let insets = { top: 64, right: 0 }
/** Bloqueio de IA ligado pelo professor (só durante a sessão). */
let aiBlocked = false
let quitting = false
let pendingDeepLink: string | null = null

const lockdown = new Lockdown(() => win)

// ─── Uma só instância + endereço argusedu:// ────────────────────────────────

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on("second-instance", (_event, argv) => {
    handleDeepLink(argv.find((arg) => arg.startsWith(`${PROTOCOL}://`)))
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
}

if (process.defaultApp && process.argv.length >= 2) {
  // Em desenvolvimento (electron .) o Windows tem de saber qual script abrir
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])])
} else {
  app.setAsDefaultProtocolClient(PROTOCOL)
}

/** argusedu://entrar?codigo=K7X-92Q → envia o código à interface. */
function handleDeepLink(raw: string | undefined) {
  if (!raw) return
  try {
    const url = new URL(raw)
    const code = url.searchParams.get("codigo")?.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 7)
    if (!code) return
    if (win && !win.webContents.isLoading()) win.webContents.send(IPC.deepLink, code)
    else pendingDeepLink = code
  } catch {}
}
handleDeepLink(process.argv.find((arg) => arg.startsWith(`${PROTOCOL}://`)))

// ─── Janela principal ───────────────────────────────────────────────────────

function hardenWebContents(contents: WebContents) {
  // Recarregar a interface a meio da prova perdia o estado; o resto do teclado funciona normalmente
  contents.on("before-input-event", (event, input) => {
    if (isBlockedInput(input)) event.preventDefault()
  })
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 800,
    minHeight: 600,
    title: "ArgusEdu Aluno",
    backgroundColor: "#09090b",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: __DEV__,
      backgroundThrottling: false, // o batimento e a partilha de ecrã continuam com a janela tapada
    },
  })
  Menu.setApplicationMenu(null)
  hardenWebContents(win.webContents)

  // A interface é local: qualquer navegação para fora é recusada
  win.webContents.on("will-navigate", (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }))

  win.once("ready-to-show", () => win?.show())
  win.webContents.on("did-finish-load", () => {
    if (pendingDeepLink) {
      win?.webContents.send(IPC.deepLink, pendingDeepLink)
      pendingDeepLink = null
    }
  })

  // Foco: o professor é avisado se o aluno sair da janela de exame (a app não o impede)
  const sendFocus = (focused: boolean) => win?.webContents.send(IPC.focusChanged, focused)
  win.on("focus", () => sendFocus(true))
  win.on("blur", () => {
    sendFocus(false)
    // Só com o ecrã bloqueado pelo professor: volta logo à frente
    if (lockdown.hardLocked) setTimeout(() => lockdown.refocus(), 150)
  })
  win.on("minimize", () => {
    sendFocus(false)
    if (lockdown.hardLocked) setTimeout(() => lockdown.refocus(), 150)
  })
  win.on("restore", () => win?.isFocused() && sendFocus(true))
  win.on("resize", layoutExamView)
  // Fechar a janela durante a prova = pedir para sair da supervisão (a interface confirma e avisa o professor)
  win.on("close", (event) => {
    if (!lockdown.active || quitting) return
    event.preventDefault()
    win?.webContents.send(IPC.leaveRequested)
  })
  win.on("closed", () => {
    win = null
    examView = null
  })

  void win.loadFile(path.join(__dirname, "renderer", "index.html"))
}

// ─── Página da prova (link enviado pelo professor) ──────────────────────────

/** Sites que o professor enviou nesta prova: a página da prova só pode navegar dentro deles. */
const allowedSites = new Set<string>()

/**
 * "Site" de um endereço: o domínio principal com os subdomínios (docs.google.com e accounts.google.com
 * são ambos google.com; escola.edu.pt fica escola.edu.pt). Assim o login do próprio site continua a funcionar.
 */
function siteOf(raw: string): string | null {
  try {
    const host = new URL(raw).hostname.toLowerCase()
    if (/^[\d.]+$/.test(host) || host.includes(":") || !host.includes(".")) return host // IP ou localhost
    const parts = host.split(".")
    const secondLevel = parts.length >= 3 && parts[parts.length - 2].length <= 3 && parts[parts.length - 1].length === 2
    return parts.slice(secondLevel ? -3 : -2).join(".")
  } catch {
    return null
  }
}

function isAllowedExamUrl(raw: string) {
  if (aiBlocked && aiServiceForUrl(raw)) return false
  const site = isWebUrl(raw) ? siteOf(raw) : null
  return site !== null && allowedSites.has(site)
}

function reportBlocked(raw: string) {
  let host = raw
  try {
    host = new URL(raw).hostname
  } catch {}
  const page: BlockedPage = { host, ai: aiBlocked ? aiServiceForUrl(raw) : null }
  win?.webContents.send(IPC.examBlocked, page)
}

function isWebUrl(raw: string) {
  try {
    const url = new URL(raw)
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}

function ensureExamView() {
  if (examView || !win) return examView
  const examSession = session.fromPartition(EXAM_PARTITION)
  // Páginas da prova não podem pedir câmara, microfone, ecrã, notificações, etc.
  examSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === "fullscreen"))
  examSession.setPermissionCheckHandler(() => false)
  examSession.setDisplayMediaRequestHandler((_req, callback) => callback({}))
  // User-agent de Chrome normal: alguns sites (ex.: Google Forms) recusam o "Electron" no user-agent
  examSession.setUserAgent(examSession.getUserAgent().replace(/\s(Electron|argusedu-student)\/\S+/g, ""))

  // Com o bloqueio de IA, os sites de IA também não abrem dentro de molduras (iframes) da página da prova
  examSession.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: aiBlocked && aiServiceForUrl(details.url) !== null }),
  )

  examView = new WebContentsView({
    webPreferences: {
      partition: EXAM_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: __DEV__,
    },
  })
  const contents = examView.webContents
  hardenWebContents(contents)
  // Links que abririam outra janela abrem no mesmo sítio, dentro da janela de exame (se forem do site da prova)
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExamUrl(url)) void contents.loadURL(url)
    else reportBlocked(url)
    return { action: "deny" }
  })
  // Só se navega dentro dos sites que o professor enviou (também em redirecionamentos do servidor)
  const guard = (event: Electron.Event, url: string) => {
    if (isAllowedExamUrl(url)) return
    event.preventDefault()
    reportBlocked(url)
  }
  contents.on("will-navigate", (event, url) => guard(event, url))
  contents.on("will-redirect", (event, url) => guard(event, url))
  win.contentView.addChildView(examView)
  layoutExamView()
  return examView
}

function layoutExamView() {
  if (!win || !examView) return
  const [width, height] = win.getContentSize()
  examView.setBounds({
    x: 0,
    y: insets.top,
    width: Math.max(0, width - insets.right),
    height: Math.max(0, height - insets.top),
  })
  examView.setVisible(examVisible)
}

// ─── IPC ────────────────────────────────────────────────────────────────────

function fromMainWindow(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  return win !== null && event.sender === win.webContents
}

ipcMain.handle(IPC.oauth, (event, authUrl: string) => {
  if (!fromMainWindow(event)) return { error: "Pedido recusado." }
  return startOAuth(String(authUrl), () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
})

ipcMain.handle(IPC.lockdown, (event, active: boolean) => {
  if (!fromMainWindow(event)) return null
  if (active) return lockdown.enable()
  examVisible = false
  aiBlocked = false
  allowedSites.clear()
  layoutExamView()
  return lockdown.disable()
})

ipcMain.handle(IPC.hardLock, (event, on: boolean) => {
  if (!fromMainWindow(event)) return false
  return lockdown.setHardLock(Boolean(on))
})

ipcMain.handle(IPC.isFocused, () => Boolean(win?.isFocused() && !win.isMinimized()))

ipcMain.handle(IPC.examOpen, async (event, url: string) => {
  if (!fromMainWindow(event) || !lockdown.active || !isWebUrl(String(url))) return false
  if (aiBlocked && aiServiceForUrl(String(url))) {
    reportBlocked(String(url))
    return false
  }
  const site = siteOf(String(url))
  if (site) allowedSites.add(site)
  const view = ensureExamView()
  if (!view) return false
  examVisible = true
  layoutExamView()
  try {
    await view.webContents.loadURL(String(url))
  } catch (error) {
    // Erros de carregamento (ex.: sem rede) aparecem na própria página; a vista fica aberta
    console.warn("Falha ao abrir a página da prova", error)
  }
  return true
})

ipcMain.on(IPC.examVisible, (event, visible: boolean) => {
  if (!fromMainWindow(event)) return
  examVisible = Boolean(visible) && examView !== null && lockdown.active
  layoutExamView()
})

ipcMain.on(IPC.examClose, (event) => {
  if (!fromMainWindow(event) || !examView || !win) return
  win.contentView.removeChildView(examView)
  examView.webContents.close()
  examView = null
  examVisible = false
  allowedSites.clear()
})

ipcMain.on(IPC.examNav, (event, action: ExamNavigation) => {
  if (!fromMainWindow(event) || !examView) return
  const contents = examView.webContents
  if (action === "back") contents.navigationHistory.goBack()
  else if (action === "forward") contents.navigationHistory.goForward()
  else if (action === "reload") contents.reload()
})

ipcMain.on(IPC.insets, (event, top: number, right: number) => {
  if (!fromMainWindow(event)) return
  const clamp = (px: number, max: number) => Math.max(0, Math.min(max, Math.round(Number(px) || 0)))
  insets = { top: clamp(top, 600), right: clamp(right, 800) }
  layoutExamView()
})

ipcMain.on(IPC.aiBlock, (event, on: boolean) => {
  if (!fromMainWindow(event)) return
  aiBlocked = Boolean(on) && lockdown.active
  // Já estava num site de IA quando o professor ligou o bloqueio: sai dele
  const current = examView?.webContents.getURL() ?? ""
  if (aiBlocked && aiServiceForUrl(current)) {
    reportBlocked(current)
    void examView?.webContents.loadURL("about:blank")
  }
})

/**
 * Só responde com o bloqueio de IA ligado e a sessão a decorrer. Os títulos das janelas são comparados
 * aqui e deitados fora: a interface (e o professor) só recebe o nome do serviço, ou nada.
 */
ipcMain.handle(IPC.aiScan, async (event): Promise<string | null> => {
  if (!fromMainWindow(event) || !aiBlocked || !lockdown.active) return null
  try {
    const windows = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } })
    for (const { name } of windows) {
      const service = aiServiceForTitle(name)
      if (service) return service
    }
  } catch (error) {
    console.warn("Não foi possível verificar o uso de IA", error)
  }
  return null
})

ipcMain.on(IPC.attention, (event) => {
  if (!fromMainWindow(event) || !win) return
  win.flashFrame(true)
  setTimeout(() => win?.flashFrame(false), 3000)
})

ipcMain.handle(IPC.iceServers, async (event, accessToken: string) => {
  const stun: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }]
  if (!fromMainWindow(event) || !__WEB_URL__) return stun
  try {
    const res = await fetch(new URL("/api/ice-servers", __WEB_URL__), {
      headers: { Authorization: `Bearer ${String(accessToken)}` },
    })
    const data = (await res.json()) as { iceServers?: RTCIceServer[] }
    return Array.isArray(data.iceServers) && data.iceServers.length > 0 ? data.iceServers : stun
  } catch (error) {
    console.warn("Não foi possível obter servidores TURN; a usar só STUN", error)
    return stun
  }
})

ipcMain.on(IPC.quit, (event) => {
  if (!fromMainWindow(event)) return
  if (lockdown.active) {
    win?.webContents.send(IPC.leaveRequested) // sai primeiro da supervisão
    return
  }
  quitting = true
  app.quit()
})

// ─── Arranque ───────────────────────────────────────────────────────────────

app.on("before-quit", (event) => {
  if (!lockdown.active || quitting) return
  event.preventDefault()
  win?.webContents.send(IPC.leaveRequested)
})

app.on("window-all-closed", () => app.quit())

app.whenReady().then(() => {
  if (!gotLock) return
  // A interface pede o ecrã com getDisplayMedia: entregamos o ecrã principal sem janela de escolha
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!win || (request.frame?.url && !request.frame.url.startsWith("file://"))) {
      callback({})
      return
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
      const display = screen.getDisplayMatching(win.getBounds())
      const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
      callback(source ? { video: source } : {})
    } catch (error) {
      console.error("Não foi possível capturar o ecrã", error)
      callback({})
    }
  })
  // A interface só precisa de captura de ecrã (câmara, microfone, notificações… recusados)
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) =>
    callback((permission === "display-capture" || permission === "media") && wc === win?.webContents),
  )

  createWindow()
})
