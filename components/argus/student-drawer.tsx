"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { AlertTriangle, Hand, Link2, Lock, LockOpen, Send, UserMinus, X } from "lucide-react"
import { ConfirmButton } from "@/components/argus/confirm-button"
import { StatusDot } from "@/components/argus/desk-card"
import { TeacherScreenViewer } from "@/components/argus/TeacherScreenViewer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import type { Student } from "@/lib/classroom-data"
import type { ChatMessage } from "@/lib/classroom-db"
import { timeOf } from "@/lib/use-server-now"
import { cn } from "@/lib/utils"

type StudentDrawerProps = {
  turmaId: string
  student: Student | null
  messages: ChatMessage[]
  open: boolean
  disabled: boolean
  onOpenChange: (open: boolean) => void
  onToggleLock: (id: string) => void
  onLowerHand: (id: string) => void
  /** Aviso rápido que aparece por cima do que o aluno está a fazer. */
  onSendNotice: (id: string, text: string) => Promise<boolean>
  onSendMessage: (id: string, text: string) => Promise<boolean>
  onSendLink: (id: string, url: string) => Promise<boolean>
  onRemove: (id: string) => void
}

const quickNotices = ["Volte à atividade, por favor.", "Faltam 10 minutos.", "Guarde o trabalho."]

export function StudentDrawer({
  turmaId,
  student,
  messages,
  open,
  disabled,
  onOpenChange,
  onToggleLock,
  onLowerHand,
  onSendNotice,
  onSendMessage,
  onSendLink,
  onRemove,
}: StudentDrawerProps) {
  const [message, setMessage] = useState("")
  const [link, setLink] = useState("")
  const listRef = useRef<HTMLOListElement>(null)
  const studentId = student?.id
  const offline = disabled || student?.status === "offline"

  useEffect(() => {
    setMessage("")
    setLink("")
  }, [studentId])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages.length, studentId, open])

  async function submitMessage(e: FormEvent) {
    e.preventDefault()
    if (student && message.trim() && (await onSendMessage(student.id, message.trim()))) setMessage("")
  }

  async function submitLink(e: FormEvent) {
    e.preventDefault()
    if (student && link.trim() && (await onSendLink(student.id, link.trim()))) setLink("")
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {student && (
          <>
            <SheetHeader className="flex-row items-center justify-between gap-3 border-b px-5 py-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <StatusDot status={student.status} />
                  <SheetTitle className="truncate text-lg font-semibold">{student.name}</SheetTitle>
                </div>
                <SheetDescription className="truncate">Mesa {student.desk}, {student.activeWindow}</SheetDescription>
              </div>
              <Button variant="ghost" size="icon-lg" onClick={() => onOpenChange(false)} aria-label="Fechar">
                <X />
              </Button>
            </SheetHeader>

            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5">
              {student.handRaisedAt && (
                <div className="flex items-center gap-3 rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
                  <Hand className="size-4 shrink-0 text-warning" aria-hidden="true" />
                  <span className="flex-1">Pediu ajuda às {timeOf(student.handRaisedAt)}</span>
                  <Button variant="secondary" size="lg" onClick={() => onLowerHand(student.id)}>Já ajudei</Button>
                </div>
              )}
              {student.alertReason && (
                <p className="flex items-center gap-2 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-sm">
                  <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
                  {student.alertReason}
                </p>
              )}

              <div className="relative">
                <TeacherScreenViewer
                  key={student.id}
                  turmaId={turmaId}
                  alunoId={student.id}
                  alunoNome={student.name}
                  className={cn("rounded-xl", student.locked && "brightness-50")}
                />
                {student.locked && (
                  <span className="absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center gap-1.5 rounded-lg bg-background px-3 py-1.5 text-sm font-medium">
                    <Lock className="size-4" aria-hidden="true" /> Ecrã bloqueado
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <Button variant="secondary" className="h-10" onClick={() => onToggleLock(student.id)} disabled={offline}>
                  {student.locked ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}
                  {student.locked ? "Desbloquear o ecrã" : "Bloquear o ecrã"}
                </Button>
                <form onSubmit={submitLink} className="flex gap-2">
                  <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link para este aluno" aria-label="Link a abrir na app do aluno" inputMode="url" autoComplete="off" className="h-10" disabled={offline} />
                  <Button type="submit" variant="secondary" className="h-10" disabled={offline || !link.trim()}>
                    <Link2 aria-hidden="true" />
                    Abrir
                  </Button>
                </form>
              </div>

              <section aria-labelledby="chat-title" className="flex flex-col gap-3">
                <h3 id="chat-title" className="text-sm font-semibold">Conversa privada</h3>
                {messages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">As perguntas do aluno aparecem aqui.</p>
                ) : (
                  <ol ref={listRef} className="flex max-h-64 flex-col gap-2 overflow-y-auto">
                    {messages.map((m) => (
                      <li
                        key={m.id}
                        className={cn(
                          "flex max-w-[85%] flex-col gap-0.5 rounded-xl px-3 py-2 text-sm",
                          m.autor_papel === "professor" ? "self-end bg-primary/20" : "self-start bg-secondary",
                        )}
                      >
                        <span className="break-words whitespace-pre-wrap">{m.texto}</span>
                        <span className="text-[11px] text-muted-foreground">{m.autor_papel === "professor" ? `${m.autor_nome}, ` : ""}{timeOf(m.created_at)}</span>
                      </li>
                    ))}
                  </ol>
                )}
                <form onSubmit={submitMessage} className="flex gap-2">
                  <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Escrever ao aluno" aria-label="Mensagem privada" className="h-10" maxLength={1000} disabled={disabled} />
                  <Button type="submit" className="h-10" disabled={disabled || !message.trim()}>
                    <Send aria-hidden="true" />
                    Enviar
                  </Button>
                </form>
                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted-foreground">Avisos rápidos, por cima do ecrã do aluno</span>
                  <div className="flex flex-wrap gap-2">
                    {quickNotices.map((q) => (
                      <Button key={q} variant="outline" disabled={offline} onClick={() => void onSendNotice(student.id, q)}>{q}</Button>
                    ))}
                  </div>
                </div>
              </section>
            </div>

            <div className="border-t px-5 py-3">
              <ConfirmButton variant="ghost" size="lg" className="w-full text-destructive" confirmLabel="Remover mesmo da turma?" onConfirm={() => onRemove(student.id)}>
                <UserMinus aria-hidden="true" />
                Remover da turma
              </ConfirmButton>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
