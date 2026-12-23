import type { SupabaseClient } from "@supabase/supabase-js"
import type { Student, StudentSession, StudentStatus, Turma, TurmaListItem } from "@/lib/classroom-data"

type Client = SupabaseClient

// ─── Linhas tal como estão no Supabase (colunas em português) ───────────────

export type TurmaRow = {
  id: string
  professor_id: string
  nome: string
  codigo: string
  codigo_professor: string
  sessao_ativa: boolean
  iniciada_em: string
  encerrada_em: string | null
}

export type AlunoRow = {
  id: string
  turma_id: string
  nome: string
  email: string | null
  mesa: string
  estado: StudentStatus
  janela_ativa: string
  bloqueado: boolean
  motivo_alerta: string | null
  partilha_ativa: boolean | null
  ultimo_sinal: string | null
}

const TURMA_COLUMNS =
  "id, professor_id, nome, codigo, codigo_professor, sessao_ativa, iniciada_em, encerrada_em"

const ALUNO_COLUMNS =
  "id, turma_id, nome, email, mesa, estado, janela_ativa, bloqueado, motivo_alerta, partilha_ativa, ultimo_sinal"

// ─── Conversões linha ⇄ tipos da app ────────────────────────────────────────

export function rowToTurma(row: TurmaRow): Turma {
  return {
    id: row.id,
    name: row.nome,
    code: row.codigo,
    teacherCode: row.codigo_professor,
    ownerId: row.professor_id,
    active: row.sessao_ativa,
    startedAt: row.iniciada_em,
    endedAt: row.encerrada_em,
  }
}

export function rowToStudent(row: AlunoRow): Student {
  return {
    id: row.id,
    name: row.nome,
    desk: row.mesa,
    status: row.estado,
    activeWindow: row.janela_ativa,
    locked: row.bloqueado,
    alertReason: row.motivo_alerta ?? undefined,
    sharing: row.partilha_ativa ?? false,
    lastSeen: row.ultimo_sinal ?? null,
  }
}

function studentPatchToRow(patch: Partial<Student>): Partial<AlunoRow> {
  const row: Partial<AlunoRow> = {}
  if ("name" in patch) row.nome = patch.name
  if ("desk" in patch) row.mesa = patch.desk
  if ("status" in patch) row.estado = patch.status
  if ("activeWindow" in patch) row.janela_ativa = patch.activeWindow
  if ("locked" in patch) row.bloqueado = patch.locked
  if ("alertReason" in patch) row.motivo_alerta = patch.alertReason ?? null
  return row
}

// ─── Utilitários ────────────────────────────────────────────────────────────

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

export function randomCode() {
  const chars = Array.from({ length: 6 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)])
  return `${chars.slice(0, 3).join("")}-${chars.slice(3).join("")}`
}

/** Mesas em filas de 4: A1–A4, B1–B4, … */
export function deskFor(index: number) {
  return `${String.fromCharCode(65 + Math.floor(index / 4))}${(index % 4) + 1}`
}

// ─── Leitura ────────────────────────────────────────────────────────────────

/** Devolve a turma pedida; sem `id`, a sessão ativa mais recente (ou a última criada). */
export async function fetchTurma(supabase: Client, id?: string): Promise<Turma | null> {
  let query = supabase.from("turmas").select(TURMA_COLUMNS)
  query = id
    ? query.eq("id", id)
    : query.order("sessao_ativa", { ascending: false }).order("created_at", { ascending: false })
  const { data, error } = await query.limit(1).maybeSingle()
  if (error) throw error
  return data ? rowToTurma(data as unknown as TurmaRow) : null
}

export async function fetchStudents(supabase: Client, turmaId: string): Promise<Student[]> {
  const { data, error } = await supabase.from("alunos").select(ALUNO_COLUMNS).eq("turma_id", turmaId).order("mesa")
  if (error) throw error
  return ((data ?? []) as unknown as AlunoRow[]).map(rowToStudent)
}

// ─── Escrita ────────────────────────────────────────────────────────────────

type NewTurma = {
  name: string
  code: string
  roster: { name: string; email: string }[]
}

/** Cria a turma e a lista de alunos. Se o código já existir, gera outro. */
export async function createTurma(supabase: Client, input: NewTurma): Promise<Turma> {
  let code = input.code
  let turma: Turma | undefined

  // Contas antigas (ou que entraram antes do SQL de papéis) podem ainda não ter o papel guardado
  if ((await ensureMyRole(supabase, "professor")) !== "professor") {
    throw new Error("Esta conta está como aluno. Use «Sou professor» para criar turmas.")
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase
      .from("turmas")
      .insert({
        nome: input.name,
        codigo: code,
      })
      .select(TURMA_COLUMNS)
      .single()

    if (!error) {
      turma = rowToTurma(data as unknown as TurmaRow)
      break
    }
    if (error.code !== "23505") throw teacherRoleError(error) // 23505 = código de sala repetido
    code = randomCode()
  }

  if (!turma) throw new Error("Não foi possível gerar um código de sala único. Tente novamente.")
  const created = turma

  if (input.roster.length > 0) {
    const rows = input.roster.map((s, i) => ({
      turma_id: created.id,
      nome: s.name,
      email: s.email || null,
      mesa: deskFor(i),
    }))
    const { error } = await supabase.from("alunos").insert(rows)
    if (error) {
      await supabase.from("turmas").delete().eq("id", created.id) // não deixa uma turma vazia a meio
      throw error
    }
  }

  return created
}

export async function updateStudent(supabase: Client, id: string, patch: Partial<Student>) {
  const row = studentPatchToRow(patch)
  if (Object.keys(row).length === 0) return
  const { error } = await supabase.from("alunos").update(row).eq("id", id)
  if (error) throw error
}

export async function deleteStudent(supabase: Client, id: string) {
  const { error } = await supabase.from("alunos").delete().eq("id", id)
  if (error) throw error
}

/** Encerra a sessão e desliga todas as estações. */
export async function saveEndSession(supabase: Client, turmaId: string, endedAt: string) {
  const { error } = await supabase
    .from("turmas")
    .update({ sessao_ativa: false, encerrada_em: endedAt })
    .eq("id", turmaId)
  if (error) throw error
  const { error: studentsError } = await supabase
    .from("alunos")
    .update({
      estado: "offline",
      janela_ativa: "Desconectado",
      bloqueado: false,
      motivo_alerta: null,
      partilha_ativa: false,
    })
    .eq("turma_id", turmaId)
  if (studentsError) throw studentsError
}

// ─── App desktop do aluno (funções seguras no Supabase; o aluno não acede às tabelas) ──

type JoinRow = {
  out_turma_id: string
  out_turma_nome: string
  out_aluno_id: string
  out_aluno_nome: string
  out_mesa: string
  out_bloqueado: boolean
}

/** Entra numa turma com o código de sala. Liga a conta do aluno à sua linha em `alunos` e marca-o online. */
export async function joinTurma(supabase: Client, code: string): Promise<StudentSession> {
  const { data, error } = await supabase.rpc("entrar_na_turma", { p_codigo: code })
  if (error) throw error
  const row = (data as JoinRow[] | null)?.[0]
  if (!row) throw new Error("Não foi possível entrar na turma.")
  return {
    turmaId: row.out_turma_id,
    turmaName: row.out_turma_nome,
    studentId: row.out_aluno_id,
    name: row.out_aluno_nome,
    desk: row.out_mesa,
    locked: row.out_bloqueado,
  }
}

/** O aluno saiu da supervisão (a app para de transmitir). O cartão do professor mostra «Saiu da supervisão». */
export async function leaveSupervision(supabase: Client, turmaId: string) {
  const { error } = await supabase.rpc("sair_da_supervisao", { p_turma: turmaId })
  if (error) throw error
}

/** O aluno saiu do ecrã de bloqueio. O professor recebe um alerta. */
export async function leaveLock(supabase: Client, turmaId: string) {
  const { error } = await supabase.rpc("sair_do_bloqueio", { p_turma: turmaId })
  if (error) throw error
}

/** Resposta ao batimento da app desktop: o estado real da sessão segundo a base de dados. */
export type HeartbeatResult = {
  sessionActive: boolean
  locked: boolean
  inTurma: boolean
  startedAt: string | null
  /** Fim marcado pelo professor (null = sem duração definida). */
  endsAt: string | null
  /** Hora do servidor: a contagem não depende do relógio do PC do aluno. */
  serverNow: string | null
  /** O professor ligou o bloqueio de IA. */
  restrictAi: boolean
  /** Prova (true) ou aula (false). */
  examMode: boolean
  allowCalculator: boolean
  handRaised: boolean
}

type HeartbeatRow = {
  sessao_ativa?: boolean
  bloqueado?: boolean
  na_turma?: boolean
  iniciada_em?: string | null
  termina_em?: string | null
  agora?: string | null
  restringir_ia?: boolean
  modo_prova?: boolean
  permitir_calculadora?: boolean
  mao_levantada?: boolean
}

/**
 * Batimento (heartbeat) da app desktop do aluno: diz se a app está em primeiro plano, a partilhar o ecrã e,
 * com o bloqueio de IA ligado, o nome do serviço de IA aberto (nunca o título da janela nem o endereço).
 * Devolve o estado real da sessão.
 */
export async function sendHeartbeat(
  supabase: Client,
  turmaId: string,
  state: { focused: boolean; sharing: boolean; ai: string | null },
): Promise<HeartbeatResult> {
  const { data, error } = await supabase.rpc("batimento", {
    p_turma: turmaId,
    p_focado: state.focused,
    p_partilha: state.sharing,
    p_ia: state.ai,
  })
  if (error) throw error
  const row = (data ?? {}) as HeartbeatRow
  return {
    sessionActive: row.sessao_ativa ?? false,
    locked: row.bloqueado ?? false,
    inTurma: row.na_turma ?? false,
    startedAt: row.iniciada_em ?? null,
    endsAt: row.termina_em ?? null,
    serverNow: row.agora ?? null,
    restrictAi: row.restringir_ia ?? false,
    examMode: row.modo_prova ?? false,
    allowCalculator: row.permitir_calculadora ?? true,
    handRaised: row.mao_levantada ?? false,
  }
}

/** O aluno pede ajuda (ou baixa a mão). */
export async function raiseHand(supabase: Client, turmaId: string, raised: boolean) {
  const { error } = await supabase.rpc("levantar_mao", { p_turma: turmaId, p_levantada: raised })
  if (error) throw error
}

/** Uma turma na lista do aluno (menu inicial da app). */
export type MyTurma = {
  id: string
  name: string
  /** Código de sala: só vem com a sessão ativa, para voltar a entrar sem o escrever. */
  code: string | null
  teacher: string
  desk: string
  active: boolean
  examMode: boolean
  restrictAi: boolean
  startedAt: string | null
  endsAt: string | null
  /** Última vez que o aluno esteve ligado a esta turma. */
  lastSeen: string | null
}

type MyTurmaRow = {
  out_turma_id: string
  out_nome: string
  out_codigo: string | null
  out_professor: string | null
  out_mesa: string | null
  out_sessao_ativa: boolean
  out_modo_prova: boolean | null
  out_restringir_ia: boolean | null
  out_iniciada_em: string | null
  out_termina_em: string | null
  out_ultimo_sinal: string | null
}

/** As turmas onde o aluno já entrou. */
export async function fetchMyTurmas(supabase: Client): Promise<MyTurma[]> {
  const { data, error } = await supabase.rpc("minhas_turmas")
  if (error) throw error
  return ((data ?? []) as MyTurmaRow[]).map((row) => ({
    id: row.out_turma_id,
    name: row.out_nome,
    code: row.out_codigo,
    teacher: row.out_professor ?? "",
    desk: row.out_mesa ?? "",
    active: row.out_sessao_ativa,
    examMode: row.out_modo_prova ?? false,
    restrictAi: row.out_restringir_ia ?? false,
    startedAt: row.out_iniciada_em,
    endsAt: row.out_termina_em,
    lastSeen: row.out_ultimo_sinal,
  }))
}

/** O aluno tira da sua lista uma turma já encerrada. */
export async function forgetTurma(supabase: Client, turmaId: string) {
  const { error } = await supabase.rpc("esquecer_turma", { p_turma: turmaId })
  if (error) throw error
}

/** Mensagem da conversa privada entre o aluno e os professores da turma. */
export type PrivateMessage = { id: string; text: string; fromTeacher: boolean; author: string; at: string }

export type PrivateMessageRow = { id: string; texto: string; autor_papel: string; autor_nome: string; created_at: string }

export function rowToPrivateMessage(row: PrivateMessageRow): PrivateMessage {
  return { id: row.id, text: row.texto, fromTeacher: row.autor_papel === "professor", author: row.autor_nome, at: row.created_at }
}

/** Conversa privada do aluno com os professores, desde o início desta sessão. */
export async function fetchPrivateMessages(supabase: Client, studentId: string, since: string | null): Promise<PrivateMessage[]> {
  let query = supabase.from("mensagens").select("id, texto, autor_papel, autor_nome, created_at").eq("aluno_id", studentId)
  if (since) query = query.gte("created_at", since)
  const { data, error } = await query.order("created_at", { ascending: false }).limit(100)
  if (error) throw error
  return ((data ?? []) as PrivateMessageRow[]).map(rowToPrivateMessage).reverse()
}

/** Pergunta privada do aluno aos professores (o autor é preenchido pela base de dados). */
export async function sendPrivateMessage(supabase: Client, turmaId: string, studentId: string, text: string): Promise<PrivateMessage> {
  const { data, error } = await supabase
    .from("mensagens")
    .insert({ turma_id: turmaId, aluno_id: studentId, texto: text })
    .select("id, texto, autor_papel, autor_nome, created_at")
    .single()
  if (error) throw error
  return rowToPrivateMessage(data as PrivateMessageRow)
}

// ─── Papel da conta (professor / aluno) ─────────────────────────────────────

export type AccountRole = "professor" | "aluno"

/** Papel guardado na base de dados para esta conta (null se ainda não escolheu). */
export async function fetchMyRole(supabase: Client): Promise<AccountRole | null> {
  const { data, error } = await supabase.rpc("meu_papel")
  if (error) throw error
  return data === "professor" || data === "aluno" ? data : null
}

/** Define ou troca o papel da conta. */
export async function saveMyRole(supabase: Client, role: AccountRole): Promise<AccountRole> {
  const { error } = await supabase.rpc("definir_papel", { p_papel: role })
  if (error) throw error
  return role
}

/**
 * Garante que a conta tem um papel guardado (sem trocar um papel que já exista).
 * Devolve o papel que ficou na base de dados.
 */
export async function ensureMyRole(supabase: Client, role: AccountRole): Promise<AccountRole> {
  const saved = await fetchMyRole(supabase)
  if (saved) return saved
  return saveMyRole(supabase, role)
}

/** Erro mais claro quando a base de dados recusa uma ação de professor. */
function teacherRoleError(error: { code?: string; message?: string }) {
  if (error.code === "42501") {
    return new Error("A sua conta não está registada como professor. Recarregue a página e tente de novo.")
  }
  return error
}

/** Um professor entra numa turma de outro professor com o código de professor. */
export async function joinAsTeacher(supabase: Client, code: string): Promise<{ id: string; name: string }> {
  const { data, error } = await supabase.rpc("entrar_como_professor", { p_codigo: code })
  if (error) throw error
  const row = (data as { out_turma_id: string; out_turma_nome: string }[] | null)?.[0]
  if (!row) throw new Error("Não foi possível entrar na turma.")
  return { id: row.out_turma_id, name: row.out_turma_nome }
}

// ─── Salas guardadas: reabrir e apagar ──────────────────────────────────────

/** Todas as turmas do professor (as ativas primeiro). */
export async function fetchTurmas(supabase: Client): Promise<TurmaListItem[]> {
  const { data, error } = await supabase
    .from("turmas")
    .select(`${TURMA_COLUMNS}, alunos(count)`)
    .order("sessao_ativa", { ascending: false })
    .order("created_at", { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as (TurmaRow & { alunos: { count: number }[] })[]).map((row) => ({
    ...rowToTurma(row),
    studentCount: row.alunos?.[0]?.count ?? 0,
  }))
}

/** Volta a abrir uma sala encerrada, com o mesmo código. O cronómetro recomeça. */
export async function reopenTurma(supabase: Client, id: string): Promise<Turma> {
  const { data, error } = await supabase
    .from("turmas")
    .update({ sessao_ativa: true, encerrada_em: null, iniciada_em: new Date().toISOString() })
    .eq("id", id)
    .select(TURMA_COLUMNS)
    .single()
  if (error) throw error
  return rowToTurma(data as unknown as TurmaRow)
}

/** Apaga a turma e (em cascata) todos os seus alunos. */
export async function deleteTurma(supabase: Client, id: string) {
  const { data, error } = await supabase.from("turmas").delete().eq("id", id).select("id")
  if (error) throw error
  if (!data?.length) throw new Error("Só o professor que criou a turma a pode apagar.")
}

/** Um professor convidado deixa de gerir a turma (a turma continua a existir). */
export async function leaveTeacherTurma(supabase: Client, turmaId: string, userId: string) {
  const { error } = await supabase.from("turma_professores").delete().eq("turma_id", turmaId).eq("user_id", userId)
  if (error) throw error
}

/** Apaga todas as turmas já encerradas. */
export async function deleteClosedTurmas(supabase: Client, ownerId: string) {
  const { error } = await supabase.from("turmas").delete().eq("sessao_ativa", false).eq("professor_id", ownerId)
  if (error) throw error
}

/** Bloqueia/desbloqueia todas as estações ligadas. */
export async function saveLockAll(supabase: Client, turmaId: string, locked: boolean) {
  const { error } = await supabase
    .from("alunos")
    .update({ bloqueado: locked })
    .eq("turma_id", turmaId)
    .neq("estado", "offline")
  if (error) throw error
}
