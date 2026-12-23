/** Canais IPC entre o processo principal (Electron) e a interface. */
export const IPC = {
  oauth: "argus:oauth",
  lockdown: "argus:lockdown",
  hardLock: "argus:hard-lock",
  focusChanged: "argus:focus-changed",
  isFocused: "argus:is-focused",
  examOpen: "argus:exam-open",
  examVisible: "argus:exam-visible",
  examClose: "argus:exam-close",
  examBlocked: "argus:exam-blocked",
  topInset: "argus:top-inset",
  iceServers: "argus:ice-servers",
  deepLink: "argus:deep-link",
  attention: "argus:attention",
  quit: "argus:quit",
  leaveRequested: "argus:leave-requested",
} as const

/** Porta fixa do servidor local que recebe o regresso do login Google (tem de estar nas Redirect URLs do Supabase). */
export const OAUTH_PORT = 47615
export const OAUTH_REDIRECT_URL = `http://127.0.0.1:${OAUTH_PORT}/auth/callback`

export type OAuthResult = { code: string } | { error: string }

export type LockdownReport = { active: boolean }

/** API exposta à interface pelo preload (window.argus). */
export type ArgusBridge = {
  /** Abre o login Google no navegador do sistema e devolve o `code` PKCE. */
  oauth: (authUrl: string) => Promise<OAuthResult>
  /** Liga/desliga o modo exame (ecrã inteiro, sem prender o aluno). */
  lockdown: (active: boolean) => Promise<LockdownReport>
  /** Ecrã bloqueado pelo professor: prende a janela (sem Alt+Tab) até sair do bloqueio. */
  hardLock: (on: boolean) => Promise<boolean>
  /** A janela de exame ganhou ou perdeu o foco do sistema operativo. */
  onFocusChange: (cb: (focused: boolean) => void) => () => void
  isFocused: () => Promise<boolean>
  /** Página da prova enviada pelo professor, mostrada dentro da janela de exame. */
  exam: {
    open: (url: string) => Promise<boolean>
    setVisible: (visible: boolean) => void
    close: () => void
    /** A página da prova tentou abrir um site que o professor não enviou (devolve o endereço bloqueado). */
    onBlocked: (cb: (host: string) => void) => () => void
  }
  /** Altura (px) da barra da app por cima da página da prova. */
  setTopInset: (px: number) => void
  /** STUN/TURN a partir do painel web (`/api/ice-servers`), com o token do aluno. */
  iceServers: (accessToken: string) => Promise<RTCIceServer[]>
  /** Código de sala recebido por `argusedu://entrar?codigo=...`. */
  onDeepLink: (cb: (code: string) => void) => () => void
  /** Pisca a janela / traz para a frente (mensagem do professor). */
  attention: () => void
  /** Fecha a app. Em modo exame, primeiro sai da supervisão (o professor é avisado). */
  quit: () => void
  /** O aluno fechou a janela durante a prova: a interface pergunta se quer sair da supervisão. */
  onLeaveRequested: (cb: () => void) => () => void
}
