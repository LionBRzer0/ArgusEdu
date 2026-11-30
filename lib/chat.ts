import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Chat guardado na tabela `mensagens` (ver utils/supabase/papeis-chat.sql).
 * `alunoId` null = chat de toda a turma; preenchido = conversa privada desse aluno com os professores.
 * O autor, o nome e o papel são preenchidos pela base de dados (não se podem falsificar).
 */
export type ChatMessage = {
  id: string
  turmaId: string
  alunoId: string | null
  authorId: string | null
  authorName: string
  authorRole: "professor" | "aluno"
  text: string
  createdAt: string
}

type MensagemRow = {
  id: string
  turma_id: string
  aluno_id: string | null
  autor_id: string | null
  autor_nome: string
  autor_papel: "professor" | "aluno"
  texto: string
  created_at: string
}

const COLUMNS = "id, turma_id, aluno_id, autor_id, autor_nome, autor_papel, texto, created_at"
export const MAX_MESSAGE_LENGTH = 1000

export function rowToMessage(row: MensagemRow): ChatMessage {
  return {
    id: row.id,
    turmaId: row.turma_id,
    alunoId: row.aluno_id,
    authorId: row.autor_id,
    authorName: row.autor_nome,
    authorRole: row.autor_papel,
    text: row.texto,
    createdAt: row.created_at,
  }
}

/** Todas as mensagens que esta conta pode ver na turma (as regras da BD filtram as privadas). */
export async function fetchMessages(supabase: SupabaseClient, turmaId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("mensagens")
    .select(COLUMNS)
    .eq("turma_id", turmaId)
    .order("created_at", { ascending: true })
    .limit(1000)
  if (error) throw error
  return ((data ?? []) as MensagemRow[]).map(rowToMessage)
}

export async function sendChatMessage(
  supabase: SupabaseClient,
  turmaId: string,
  alunoId: string | null,
  text: string,
): Promise<ChatMessage> {
  const { data, error } = await supabase
    .from("mensagens")
    .insert({ turma_id: turmaId, aluno_id: alunoId, texto: text.trim().slice(0, MAX_MESSAGE_LENGTH) })
    .select(COLUMNS)
    .single()
  if (error) throw error
  return rowToMessage(data as MensagemRow)
}

/**
 * Ouve mensagens novas da turma em tempo real. Devolve a função para deixar de ouvir.
 * O Supabase só entrega as mensagens que as regras (RLS) deixam esta conta ver.
 */
export function subscribeToMessages(
  supabase: SupabaseClient,
  turmaId: string,
  onMessage: (message: ChatMessage) => void,
): () => void {
  const channel = supabase
    .channel(`mensagens-${turmaId}-${Math.random().toString(36).slice(2)}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "mensagens", filter: `turma_id=eq.${turmaId}` },
      (payload) => onMessage(rowToMessage(payload.new as MensagemRow)),
    )
    .subscribe()
  return () => {
    void supabase.removeChannel(channel)
  }
}
