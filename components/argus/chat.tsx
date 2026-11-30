"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { Lock, MessageSquare, Send, Users } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  MAX_MESSAGE_LENGTH,
  fetchMessages,
  sendChatMessage,
  subscribeToMessages,
  type ChatMessage,
} from "@/lib/chat"
import { cn } from "@/lib/utils"
import { createClient } from "@/utils/supabase/client"

// ─── Dados ────────────────────────────────────────────────────────────────

/** Carrega e ouve as mensagens da turma. `onIncoming` é chamado para mensagens novas de outras pessoas. */
export function useChat(turmaId: string | null, onIncoming?: (message: ChatMessage) => void) {
  const supabase = useMemo(() => createClient(), [])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [userId, setUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const incomingRef = useRef(onIncoming)
  const userIdRef = useRef<string | null>(null)
  useEffect(() => {
    incomingRef.current = onIncoming
  })

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => {
      userIdRef.current = data.user?.id ?? null
      setUserId(data.user?.id ?? null)
    })
  }, [supabase])

  useEffect(() => {
    if (!turmaId) return
    let cancelled = false
    setLoading(true)
    setMessages([])

    const add = (message: ChatMessage) =>
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]))

    const unsubscribe = subscribeToMessages(supabase, turmaId, (message) => {
      if (cancelled) return
      add(message)
      if (message.authorId !== userIdRef.current) incomingRef.current?.(message)
    })

    fetchMessages(supabase, turmaId)
      .then((list) => {
        if (cancelled) return
        // Junta com o que já chegou em tempo real enquanto carregava
        setMessages((prev) => {
          const ids = new Set(list.map((m) => m.id))
          return [...list, ...prev.filter((m) => !ids.has(m.id))]
        })
      })
      .catch((error) => {
        console.error(error)
        if (!cancelled) toast.error("Não foi possível carregar o chat")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [supabase, turmaId])

  const send = useCallback(
    async (alunoId: string | null, text: string) => {
      if (!turmaId) return false
      try {
        const sent = await sendChatMessage(supabase, turmaId, alunoId, text)
        setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]))
        return true
      } catch (error) {
        console.error(error)
        toast.error("Não foi possível enviar a mensagem")
        return false
      }
    },
    [supabase, turmaId],
  )

  return { messages, send, userId, loading }
}

// ─── Conversa ─────────────────────────────────────────────────────────────

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })
}

type ChatThreadProps = {
  messages: ChatMessage[]
  userId: string | null
  loading?: boolean
  emptyText: string
  placeholder: string
  onSend: (text: string) => Promise<boolean>
  className?: string
}

export function ChatThread({ messages, userId, loading, emptyText, placeholder, onSend, className }: ChatThreadProps) {
  const [text, setText] = useState("")
  const [sending, setSending] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" })
  }, [messages.length])

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    const value = text.trim()
    if (!value || sending) return
    setSending(true)
    const ok = await onSend(value)
    setSending(false)
    if (ok) setText("")
  }

  function handleKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      void submit()
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="min-h-0 flex-1 overflow-y-auto p-3" aria-live="polite">
        {loading ? (
          <p className="p-4 text-center text-xs text-muted-foreground">A carregar…</p>
        ) : messages.length === 0 ? (
          <p className="p-4 text-center text-xs text-muted-foreground">{emptyText}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {messages.map((m) => {
              const mine = m.authorId !== null && m.authorId === userId
              return (
                <li key={m.id} className={cn("flex flex-col gap-0.5", mine ? "items-end" : "items-start")}>
                  <span className="flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                    {!mine && <span className="font-medium text-foreground/80">{m.authorName}</span>}
                    {!mine && m.authorRole === "professor" && (
                      <span className="rounded bg-primary/15 px-1 text-[9px] font-medium uppercase text-primary">Professor</span>
                    )}
                    <time dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
                  </span>
                  <p
                    className={cn(
                      "max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-1.5 text-sm",
                      mine ? "bg-primary text-primary-foreground" : "border bg-background",
                    )}
                  >
                    {m.text}
                  </p>
                </li>
              )
            })}
          </ul>
        )}
        <div ref={endRef} />
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t p-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKey}
          placeholder={placeholder}
          maxLength={MAX_MESSAGE_LENGTH}
          aria-label={placeholder}
        />
        <Button type="submit" size="icon" disabled={!text.trim() || sending} aria-label="Enviar mensagem">
          <Send />
        </Button>
      </form>
    </div>
  )
}

// ─── Seletor de conversa ──────────────────────────────────────────────────

type Conversation = { id: string | null; label: string; icon: typeof Users; unread?: number }

function ConversationTabs({
  items,
  value,
  onChange,
}: {
  items: Conversation[]
  value: string | null
  onChange: (id: string | null) => void
}) {
  return (
    <div role="tablist" aria-label="Conversas" className="flex gap-1 overflow-x-auto border-b p-2">
      {items.map(({ id, label, icon: Icon, unread }) => {
        const active = value === id
        return (
          <button
            key={id ?? "turma"}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={cn(
              "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-primary/15 text-primary ring-1 ring-primary/30" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            <span className="max-w-32 truncate">{label}</span>
            {!!unread && (
              <span className="rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-white">{unread}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/** Conta mensagens de outras pessoas por conversa depois do último momento em que foi aberta. */
function useUnread(messages: ChatMessage[], userId: string | null, openId: string | null | undefined) {
  const [seen, setSeen] = useState<Record<string, number>>({})
  const key = (id: string | null) => id ?? "turma"

  useEffect(() => {
    if (openId === undefined) return
    setSeen((prev) => ({ ...prev, [key(openId)]: Date.now() }))
  }, [openId, messages.length])

  return (id: string | null) =>
    messages.filter(
      (m) => m.alunoId === id && m.authorId !== userId && new Date(m.createdAt).getTime() > (seen[key(id)] ?? 0),
    ).length
}

// ─── Chat do aluno: turma + professor ─────────────────────────────────────

export function StudentChat({ turmaId, studentId, className }: { turmaId: string; studentId: string; className?: string }) {
  const [active, setActive] = useState<string | null>(null)
  const { messages, send, userId, loading } = useChat(turmaId, (m) => {
    if (m.alunoId === studentId && m.authorRole === "professor" && active !== studentId) {
      toast.info("Nova mensagem privada do professor", { description: m.text })
    }
  })
  const unread = useUnread(messages, userId, active)
  const shown = messages.filter((m) => m.alunoId === active)

  return (
    <section aria-label="Chat" className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card", className)}>
      <ConversationTabs
        value={active}
        onChange={setActive}
        items={[
          { id: null, label: "Turma", icon: Users, unread: active === null ? 0 : unread(null) },
          { id: studentId, label: "Professor (privado)", icon: Lock, unread: active === studentId ? 0 : unread(studentId) },
        ]}
      />
      <ChatThread
        className="flex-1"
        messages={shown}
        userId={userId}
        loading={loading}
        emptyText={active ? "Só o professor vê esta conversa." : "Ainda não há mensagens na turma."}
        placeholder={active ? "Mensagem privada ao professor" : "Mensagem para a turma"}
        onSend={(text) => send(active, text)}
      />
    </section>
  )
}

// ─── Chat do professor: turma + conversa privada com cada aluno ───────────

export function TeacherChat({
  turmaId,
  students,
  className,
  onIncoming,
}: {
  turmaId: string
  students: { id: string; name: string; desk: string }[]
  className?: string
  onIncoming?: (message: ChatMessage) => void
}) {
  const [active, setActive] = useState<string | null>(null)
  const { messages, send, userId, loading } = useChat(turmaId, onIncoming)
  const unread = useUnread(messages, userId, active)
  const shown = messages.filter((m) => m.alunoId === active)
  const activeStudent = students.find((s) => s.id === active)

  return (
    <section aria-label="Chat da turma" className={cn("flex min-h-0 flex-col overflow-hidden", className)}>
      <ConversationTabs
        value={active}
        onChange={setActive}
        items={[
          { id: null, label: "Turma", icon: Users, unread: active === null ? 0 : unread(null) },
          ...students.map((s) => ({
            id: s.id,
            label: `${s.desk} · ${s.name}`,
            icon: MessageSquare,
            unread: active === s.id ? 0 : unread(s.id),
          })),
        ]}
      />
      <ChatThread
        className="flex-1"
        messages={shown}
        userId={userId}
        loading={loading}
        emptyText={activeStudent ? `Conversa privada com ${activeStudent.name}.` : "Ainda não há mensagens na turma."}
        placeholder={activeStudent ? `Mensagem privada para ${activeStudent.name}` : "Mensagem para toda a turma"}
        onSend={(text) => send(active, text)}
      />
    </section>
  )
}
