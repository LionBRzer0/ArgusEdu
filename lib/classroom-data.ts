export type StudentStatus = "online" | "alert" | "offline"

export type Turma = {
  id: string
  name: string
  code: string
  /** Código para outros professores entrarem e gerirem a turma. */
  teacherCode: string
  /** Id da conta do professor que criou a turma (só ele a pode apagar). */
  ownerId: string
  active: boolean
  startedAt: string
  endedAt: string | null
  /** Hora a que o servidor encerra a sessão sozinho (null = sem fim marcado). */
  endsAt: string | null
  /** Última vez que o professor confirmou que a aula continua (aviso dos 45 minutos). */
  confirmedAt: string
} & SessionOptions

/** O que o professor escolhe ao iniciar (ou reabrir) uma sessão. */
export type SessionOptions = {
  /** Minutos até acabar sozinha; null = sem fim marcado. */
  durationMin: number | null
  examMode: boolean
  /** Bloqueia sites de IA na app do aluno e avisa se ele abrir uma ferramenta de IA no PC. */
  restrictAi: boolean
  allowCalculator: boolean
}

export const DEFAULT_OPTIONS: SessionOptions = {
  durationMin: 45,
  examMode: false,
  restrictAi: false,
  allowCalculator: true,
}

/** Sem fim marcado, o painel pergunta de tanto em tanto tempo se a aula continua. */
export const REMINDER_MS = 45 * 60_000

/** Dados do aluno depois de entrar numa turma com o código de sala (app desktop). */
export type StudentSession = {
  turmaId: string
  turmaName: string
  studentId: string
  name: string
  desk: string
  locked: boolean
}

/** Turma + número de alunos, para a lista de salas guardadas. */
export type TurmaListItem = Turma & { studentCount: number }

export type Student = {
  id: string
  name: string
  desk: string
  status: StudentStatus
  activeWindow: string
  locked: boolean
  alertReason?: string
  /** Aviso que fica no cartão até o professor o abrir (ex.: «Saiu do ecrã de bloqueio · 10:34»). */
  notice?: string
  /** Nome da ferramenta de IA aberta no PC (só com o bloqueio de IA ligado). */
  aiTool: string | null
  /** Pediu ajuda ao professor. */
  handRaisedAt: string | null
  /** A app do aluno está a enviar o ecrã. */
  sharing: boolean
  /** Último batimento (heartbeat) enviado pela app desktop do aluno. */
  lastSeen: string | null
}

/** Sem batimento há mais do que isto, a app do aluno foi fechada à força ou perdeu a rede. */
export const HEARTBEAT_STALE_MS = 35_000
