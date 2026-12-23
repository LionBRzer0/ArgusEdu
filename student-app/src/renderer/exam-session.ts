import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"
import type { StudentSession } from "@/lib/classroom-data"
import {
  fetchPrivateMessages,
  leaveLock,
  leaveSupervision,
  raiseHand,
  rowToPrivateMessage,
  sendHeartbeat,
  sendPrivateMessage,
  type HeartbeatResult,
  type PrivateMessage,
  type PrivateMessageRow,
} from "@/lib/classroom-db"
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
  /** Estado confirmado pela base de dados: tempo, bloqueio de IA, calculadora, mão levantada. */
  onState: (state: HeartbeatResult) => void
  /** Serviço de IA aberto neste PC (null = já não há). `reported` = o professor é avisado. */
  onAi: (service: string | null, reported: boolean) => void
  /** Conversa privada com o professor (todas as mensagens desta sessão). */
  onConversation: (messages: PrivateMessage[]) => void
  onEnded: (reason: EndReason) => void
}

const HEARTBEAT_MS = 10_000
/** Depois de sair da janela, o alerta fica pelo menos este tempo no painel do professor. */
const MIN_ALERT_MS = 5_000
/** Logo depois de entrar em ecrã inteiro o Windows mexe no foco; ignoramos esse primeiro instante. */
const LOCKDOWN_GRACE_MS = 2_000
const CONVERSATION_MS = 30_000
const AI_SCAN_MS = 5_000
/** Ao ligar o bloqueio de IA, o aluno tem este tempo para fechar o que já estava aberto antes de haver aviso. */
const AI_GRACE_MS = 20_000
/** Sem rede, a app para sozinha este tempo depois da hora de fim (com rede é o servidor que encerra). */
const OFFLINE_END_MS = 60_000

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
  private conversation: RealtimeChannel | null = null
  private conversationTimer: ReturnType<typeof setInterval> | null = null
  private messages: PrivateMessage[] = []
  private aiTimer: ReturnType<typeof setInterval> | null = null
  private aiSince = 0
  private ai: string | null = null
  private endTimer: ReturnType<typeof setTimeout> | null = null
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
    void this.beat().then((state) => this.startConversation(state?.startedAt ?? null))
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

  /** Pede ajuda ao professor (ou baixa a mão). */
  async setHand(raised: boolean) {
    await raiseHand(this.supabase, this.info.turmaId, raised)
    await this.beat()
  }

  /** Pergunta privada: só os professores da turma a leem. */
  async ask(text: string) {
    this.addMessages([await sendPrivateMessage(this.supabase, this.info.turmaId, this.info.studentId, text)])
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
    if (this.endTimer) clearTimeout(this.endTimer)
    if (this.conversationTimer) clearInterval(this.conversationTimer)
    this.stopAiScan()
    this.unsubscribeFocus?.()
    await this.screen.stop()
    if (this.conversation) await this.supabase.removeChannel(this.conversation)
    this.conversation = null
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
      case "SESSION_UPDATED": // o professor mudou o tempo, o bloqueio de IA ou a calculadora
        void this.beat()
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
        ai: this.ai,
      })
      this.events.onConnection(true)
      if (this.finished) return result
      if (!result.inTurma) this.finish("removed")
      else if (!result.sessionActive) this.finish("ended")
      else {
        this.events.onLock(result.locked)
        this.applyState(result)
      }
      return result
    } catch (error) {
      console.warn("Batimento falhou", error)
      this.events.onConnection(false)
      return null
    }
  }

  private applyState(state: HeartbeatResult) {
    this.events.onState(state)
    this.bridge.setAiBlock(state.restrictAi)
    if (state.restrictAi) this.startAiScan()
    else this.stopAiScan()

    if (this.endTimer) clearTimeout(this.endTimer)
    this.endTimer = null
    if (!state.endsAt || !state.serverNow) return
    const left = Date.parse(state.endsAt) - Date.parse(state.serverNow)
    // À hora de fim pergunta ao servidor, que encerra a sessão. setTimeout não aceita mais de ~24 dias.
    if (left < 24 * 3600_000) this.endTimer = setTimeout(() => void this.reachedEnd(), Math.max(0, left) + 500)
  }

  private async reachedEnd() {
    const state = await this.beat()
    if (this.finished || state) return // terminou, ou o professor prolongou (applyState marcou a nova hora)
    // Sem rede: não fica a transmitir depois da hora
    this.endTimer = setTimeout(() => void this.beat().then((again) => !again && this.finish("ended")), OFFLINE_END_MS)
  }

  // ─── Bloqueio de IA ───────────────────────────────────────────────────────

  private startAiScan() {
    if (this.aiTimer) return
    this.aiSince = Date.now()
    this.aiTimer = setInterval(() => void this.scanAi(), AI_SCAN_MS)
    void this.scanAi()
  }

  private stopAiScan() {
    if (this.aiTimer) clearInterval(this.aiTimer)
    this.aiTimer = null
    if (this.ai !== null && !this.finished) this.events.onAi(null, false)
    this.ai = null
  }

  private async scanAi() {
    const service = await this.bridge.scanAi()
    if (this.finished || !this.aiTimer) return
    const reported = Date.now() - this.aiSince >= AI_GRACE_MS
    this.events.onAi(service, reported)
    const next = reported ? service : null
    if (next === this.ai) return
    this.ai = next
    void this.beat()
  }

  // ─── Conversa privada com o professor ─────────────────────────────────────

  private startConversation(since: string | null) {
    if (this.finished) return
    const load = () => {
      if (this.finished) return
      fetchPrivateMessages(this.supabase, this.info.studentId, since)
        .then((messages) => this.addMessages(messages))
        .catch((error) => console.warn("Não foi possível ler a conversa", error))
    }
    this.conversation = this.supabase
      .channel(`conversa-${this.info.studentId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "mensagens", filter: `aluno_id=eq.${this.info.studentId}` },
        ({ new: row }) => this.addMessages([rowToPrivateMessage(row as PrivateMessageRow)]),
      )
      // O canal fica «SUBSCRIBED» antes de a base de dados começar mesmo a enviar: relê quando ela confirma
      .on("system", {}, load)
      .subscribe((status) => status === "SUBSCRIBED" && load())
    // Rede de segurança: uma resposta do professor nunca se perde, mesmo que o tempo real falhe
    this.conversationTimer = setInterval(load, CONVERSATION_MS)
  }

  private addMessages(incoming: PrivateMessage[]) {
    const known = new Set(this.messages.map((m) => m.id))
    const fresh = incoming.filter((m) => !known.has(m.id))
    if (this.finished || fresh.length === 0) return
    this.messages = [...this.messages, ...fresh].sort((a, b) => a.at.localeCompare(b.at))
    this.events.onConversation(this.messages)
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
