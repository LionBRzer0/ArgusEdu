import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"
import type { StudentSession } from "@/lib/classroom-data"
import { leaveLock, leaveSupervision, sendHeartbeat, type HeartbeatResult } from "@/lib/classroom-db"
import { ALL_STUDENTS, COMMAND_EVENT, commandTopic, parseEnvelope, type Command } from "@/lib/commands"
import { openBroadcastChannel } from "@/lib/realtime-channel"
import type { ArgusBridge } from "../shared/bridge"
import { ScreenBroadcaster } from "./screen-broadcaster"

export type EndReason = "ended" | "removed" | "left"

export type ExamEvents = {
  onLock: (locked: boolean) => void
  onMessage: (text: string) => void
  onOpenUrl: (url: string) => void
  onConnection: (online: boolean) => void
  onSharing: (sharing: boolean) => void
  onEnded: (reason: EndReason) => void
}

const HEARTBEAT_MS = 10_000
/** Depois de sair da janela, o alerta fica pelo menos este tempo no painel do professor. */
const MIN_ALERT_MS = 5_000
/** Logo depois de entrar em ecrã inteiro o Windows mexe no foco; ignoramos esse primeiro instante. */
const LOCKDOWN_GRACE_MS = 2_000

/**
 * Sessão de exame do lado do aluno: comandos do professor, batimento, foco e partilha de ecrã.
 * O ecrã só é libertado quando a BASE DE DADOS confirma que a sessão terminou (ou que o aluno foi
 * removido). Mensagens de Realtime servem para reagir depressa, mas não chegam para libertar.
 */
export class ExamSession {
  private commands: RealtimeChannel | null = null
  private screen: ScreenBroadcaster
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private restoreTimer: ReturnType<typeof setTimeout> | null = null
  private unsubscribeFocus: (() => void) | null = null
  private focused = true
  private awaySince = 0
  private startedAt = Date.now()
  private finished = false
  private iceCache: { servers: RTCIceServer[]; at: number } | null = null

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly bridge: ArgusBridge,
    readonly info: StudentSession,
    private readonly events: ExamEvents,
  ) {
    this.screen = new ScreenBroadcaster(
      supabase,
      info.turmaId,
      info.studentId,
      () => this.iceServers(),
      (sharing) => {
        events.onSharing(sharing)
        void this.beat()
      },
    )
  }

  async start() {
    this.startedAt = Date.now()
    this.events.onLock(this.info.locked)

    this.unsubscribeFocus = this.bridge.onFocusChange((focused) => this.handleFocus(focused))
    this.focused = await this.bridge.isFocused()

    const channel = await openBroadcastChannel(this.supabase, commandTopic(this.info.turmaId))
    this.commands = channel
    channel
      .on("broadcast", { event: COMMAND_EVENT }, ({ payload }) => {
        const envelope = parseEnvelope(payload)
        if (!envelope || (envelope.to !== ALL_STUDENTS && envelope.to !== this.info.studentId)) return
        this.handleCommand(envelope.command)
      })
      .subscribe()

    void this.screen.start()
    void this.beat()
    this.heartbeatTimer = setInterval(() => void this.beat(), HEARTBEAT_MS)
  }

  get turmaId() {
    return this.info.turmaId
  }

  get sharing() {
    return this.screen.sharing
  }

  /** O aluno para ou retoma a partilha do ecrã. O professor vê o estado no cartão. */
  async setSharing(on: boolean) {
    if (on) await this.screen.resume()
    else this.screen.pause()
    await this.beat()
  }

  /** O aluno sai do ecrã de bloqueio sozinho: desbloqueia na hora e o professor recebe um alerta. */
  async leaveLock() {
    this.events.onLock(false)
    await leaveLock(this.supabase, this.info.turmaId).catch((error) => console.warn("Não foi possível avisar o professor", error))
  }

  /**
   * O aluno sai da supervisão: para já a transmissão e os batimentos e avisa o professor.
   * Não espera mais de 3 s pela rede. Devolve se o professor foi mesmo avisado (sem ligação, quem chama
   * guarda o aviso para enviar quando a rede voltar; até lá o painel mostra «sem sinal» ao fim de ~35 s).
   */
  async leave(): Promise<boolean> {
    const stopping = this.stop().catch((error) => console.warn("Erro ao fechar a sessão", error))
    const notify = leaveSupervision(this.supabase, this.info.turmaId).then(
      () => true,
      (error) => {
        console.warn("Não foi possível avisar o professor", error)
        return false
      },
    )
    const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000))
    return Promise.race([Promise.all([stopping, notify]).then(([, notified]) => notified), timeout])
  }

  /** Para tudo sem libertar o ecrã (isso é com quem chamou). */
  async stop() {
    this.finished = true
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.restoreTimer) clearTimeout(this.restoreTimer)
    this.unsubscribeFocus?.()
    await this.screen.stop()
    if (this.commands) await this.supabase.removeChannel(this.commands)
    this.commands = null
  }

  private handleCommand(command: Command) {
    switch (command.type) {
      case "LOCK_SCREEN":
        this.events.onLock(true)
        break
      case "UNLOCK_SCREEN":
        // Só desbloqueia se a base de dados o confirmar (um comando falso não chega)
        void this.confirmWithRetries((r) => !r.locked)
        break
      case "MESSAGE":
        this.events.onMessage(command.text)
        break
      case "NAVIGATE_TO":
        this.events.onOpenUrl(command.url)
        break
      case "END_SESSION":
      case "REMOVE_STUDENT":
        void this.confirmWithRetries((r) => !r.sessionActive || !r.inTurma)
        break
    }
  }

  /** O professor grava na base de dados quase ao mesmo tempo que envia o comando: tenta algumas vezes. */
  private async confirmWithRetries(done: (r: HeartbeatResult) => boolean) {
    for (const wait of [300, 1500, 4000, 8000]) {
      await new Promise((r) => setTimeout(r, wait))
      const result = await this.beat()
      if (this.finished || (result && done(result))) return
    }
  }

  private handleFocus(focused: boolean) {
    if (this.finished) return
    if (!focused) {
      if (Date.now() - this.startedAt < LOCKDOWN_GRACE_MS) return
      if (this.restoreTimer) {
        clearTimeout(this.restoreTimer)
        this.restoreTimer = null
      }
      if (this.focused) {
        this.focused = false
        this.awaySince = Date.now()
        void this.beat()
      }
      return
    }
    if (this.focused || this.restoreTimer) return
    // Volta a "online" só depois de o alerta ter estado visível um bocado
    const wait = Math.max(0, MIN_ALERT_MS - (Date.now() - this.awaySince))
    this.restoreTimer = setTimeout(() => {
      this.restoreTimer = null
      this.focused = true
      void this.beat()
    }, wait)
  }

  /** Batimento: atualiza o cartão do professor e lê o estado real da sessão. */
  private async beat(): Promise<HeartbeatResult | null> {
    if (this.finished) return null
    try {
      const result = await sendHeartbeat(this.supabase, this.info.turmaId, {
        focused: this.focused,
        sharing: this.screen.sharing,
      })
      this.events.onConnection(true)
      if (this.finished) return result
      if (!result.inTurma) this.finish("removed")
      else if (!result.sessionActive) this.finish("ended")
      else this.events.onLock(result.locked)
      return result
    } catch (error) {
      console.warn("Batimento falhou", error)
      this.events.onConnection(false)
      return null
    }
  }

  private finish(reason: EndReason) {
    if (this.finished) return
    this.finished = true
    this.events.onEnded(reason)
  }

  private async iceServers() {
    if (this.iceCache && Date.now() - this.iceCache.at < 30 * 60 * 1000) return this.iceCache.servers
    const { data } = await this.supabase.auth.getSession()
    const servers = await this.bridge.iceServers(data.session?.access_token ?? "")
    this.iceCache = { servers, at: Date.now() }
    return servers
  }
}
