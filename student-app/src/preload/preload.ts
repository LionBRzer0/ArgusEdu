import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron"
import { IPC, type ArgusBridge, type BlockedPage } from "../shared/bridge"

function listen<T>(channel: string, cb: (value: T) => void) {
  const handler = (_event: IpcRendererEvent, value: T) => cb(value)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const bridge: ArgusBridge = {
  oauth: (authUrl) => ipcRenderer.invoke(IPC.oauth, authUrl),
  lockdown: (active) => ipcRenderer.invoke(IPC.lockdown, active),
  hardLock: (on) => ipcRenderer.invoke(IPC.hardLock, on),
  onFocusChange: (cb) => listen<boolean>(IPC.focusChanged, cb),
  isFocused: () => ipcRenderer.invoke(IPC.isFocused),
  exam: {
    open: (url) => ipcRenderer.invoke(IPC.examOpen, url),
    setVisible: (visible) => ipcRenderer.send(IPC.examVisible, visible),
    navigate: (action) => ipcRenderer.send(IPC.examNav, action),
    close: () => ipcRenderer.send(IPC.examClose),
    onBlocked: (cb) => listen<BlockedPage>(IPC.examBlocked, cb),
  },
  setInsets: (top, right) => ipcRenderer.send(IPC.insets, top, right),
  setAiBlock: (on) => ipcRenderer.send(IPC.aiBlock, on),
  scanAi: () => ipcRenderer.invoke(IPC.aiScan),
  iceServers: (accessToken) => ipcRenderer.invoke(IPC.iceServers, accessToken),
  onDeepLink: (cb) => listen<string>(IPC.deepLink, cb),
  attention: () => ipcRenderer.send(IPC.attention),
  quit: () => ipcRenderer.send(IPC.quit),
  onLeaveRequested: (cb) => listen<void>(IPC.leaveRequested, () => cb()),
}

contextBridge.exposeInMainWorld("argus", bridge)
