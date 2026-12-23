import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"
import { openSignalChannel, sendSignal, SIGNAL_EVENT, type Signal } from "@/lib/screen-share"

/**
 * Envia o ecrã do aluno ao painel do professor por WebRTC, com a mesma sinalização
 * (Supabase Broadcast) que o TeacherScreenViewer do painel web espera.
 * Na app desktop o ecrã é entregue sem janela de escolha (setDisplayMediaRequestHandler no main).
 */
export class ScreenBroadcaster {
  private channel: RealtimeChannel | null = null
  private stream: MediaStream | null = null
  private peers = new Map<string, RTCPeerConnection>() // um por professor a ver
  private pending = new Map<string, RTCIceCandidateInit[]>() // candidatos que chegaram cedo demais
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  /** O aluno parou a partilha: não volta a capturar sozinho. */
  private paused = false

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly turmaId: string,
    private readonly alunoId: string,
    private readonly getIceServers: () => Promise<RTCIceServer[]>,
    private readonly onSharingChange: (sharing: boolean) => void,
  ) {}

  get sharing() {
    return this.stream !== null
  }

  async start() {
    const channel = await openSignalChannel(this.supabase, this.turmaId, this.alunoId)
    if (this.stopped) {
      void this.supabase.removeChannel(channel)
      return
    }
    this.channel = channel
    channel
      .on("broadcast", { event: SIGNAL_EVENT }, ({ payload }) => void this.handleSignal(payload as Signal))
      .subscribe((status) => {
        // Canal pronto (ou religado): se já estamos a partilhar, o professor volta a pedir o ecrã
        if (status === "SUBSCRIBED" && this.stream) this.send({ type: "sharing" })
      })
    await this.capture()
  }

  async stop() {
    this.stopped = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    const wasSharing = this.stream !== null
    this.dropStream()
    if (wasSharing) this.send({ type: "stopped" })
    if (this.channel) await this.supabase.removeChannel(this.channel)
    this.channel = null
  }

  /** O aluno para a partilha (o professor vê «Sem partilha de ecrã»). */
  pause() {
    this.paused = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    const wasSharing = this.stream !== null
    this.dropStream()
    if (wasSharing) this.send({ type: "stopped" })
  }

  /** O aluno volta a partilhar. */
  async resume() {
    this.paused = false
    await this.capture()
  }

  private send(payload: Signal) {
    sendSignal(this.channel, payload)
  }

  private async capture() {
    if (this.stopped || this.paused || this.stream) return
    try {
      // Poucas imagens por segundo: chega para vigiar e poupa a rede da escola
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 10 } },
        audio: false,
      })
      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        this.dropStream()
        this.send({ type: "stopped" })
        this.scheduleRetry(3000)
      })
      this.onSharingChange(true)
      this.send({ type: "sharing" }) // o professor responde com `watch`
    } catch (error) {
      console.warn("Não foi possível capturar o ecrã", error)
      this.onSharingChange(false)
      this.scheduleRetry(10000)
    }
  }

  private scheduleRetry(ms: number) {
    if (this.stopped || this.paused) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => void this.capture(), ms)
  }

  private dropStream() {
    const had = this.stream !== null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.peers.forEach((pc) => pc.close())
    this.peers.clear()
    this.pending.clear()
    if (had) this.onSharingChange(false)
  }

  private closePeer(viewerId: string) {
    this.peers.get(viewerId)?.close()
    this.peers.delete(viewerId)
    this.pending.delete(viewerId)
  }

  /** Um professor pediu para ver: ligação só para ele, com a offer criada aqui. */
  private async connectViewer(viewerId: string) {
    const stream = this.stream
    if (!stream) return
    this.closePeer(viewerId)
    const iceServers = await this.getIceServers()
    if (this.stream !== stream) return
    this.closePeer(viewerId)

    const pc = new RTCPeerConnection({ iceServers })
    this.peers.set(viewerId, pc)
    stream.getTracks().forEach((track) => pc.addTrack(track, stream))
    pc.onicecandidate = (event) => {
      if (event.candidate) this.send({ type: "candidate", viewerId, from: "student", candidate: event.candidate.toJSON() })
    }
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === "failed" || pc.connectionState === "closed") && this.peers.get(viewerId) === pc) {
        this.closePeer(viewerId)
      }
    }
    try {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      this.send({ type: "offer", viewerId, sdp: { type: offer.type, sdp: offer.sdp } })
    } catch (error) {
      console.error("Falha ao criar a offer", error)
      this.closePeer(viewerId)
    }
  }

  private async handleSignal(msg: Signal) {
    if (msg.type === "watch") {
      await this.connectViewer(msg.viewerId)
      return
    }
    const pc = "viewerId" in msg ? this.peers.get(msg.viewerId) : undefined
    if (!pc) return
    try {
      if (msg.type === "answer") {
        await pc.setRemoteDescription(msg.sdp)
        const queued = this.pending.get(msg.viewerId) ?? []
        this.pending.delete(msg.viewerId)
        for (const candidate of queued) await pc.addIceCandidate(candidate)
      } else if (msg.type === "candidate" && msg.from === "teacher") {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(msg.candidate)
        } else {
          const queue = this.pending.get(msg.viewerId) ?? []
          queue.push(msg.candidate)
          this.pending.set(msg.viewerId, queue)
        }
      }
    } catch (error) {
      console.warn("Sinal WebRTC ignorado", error)
    }
  }
}
