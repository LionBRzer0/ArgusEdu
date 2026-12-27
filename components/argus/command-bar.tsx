"use client"

import { useState, type FormEvent } from "react"
import { Link2, Lock, LockOpen, Megaphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type CommandBarProps = {
  disabled: boolean
  onLockAll: (locked: boolean) => void
  /** Devolvem true se o comando saiu (o campo é limpo). */
  onSendLink: (url: string) => Promise<boolean>
  onSendMessage: (text: string) => Promise<boolean>
}

/** Comandos para toda a turma: bloquear ou desbloquear, abrir um link e avisar. */
export function CommandBar({ disabled, onLockAll, onSendLink, onSendMessage }: CommandBarProps) {
  const [url, setUrl] = useState("")
  const [text, setText] = useState("")

  async function submitLink(e: FormEvent) {
    e.preventDefault()
    if (url.trim() && (await onSendLink(url.trim()))) setUrl("")
  }

  async function submitMessage(e: FormEvent) {
    e.preventDefault()
    if (text.trim() && (await onSendMessage(text.trim()))) setText("")
  }

  return (
    <section aria-label="Comandos para toda a turma" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3">
      <div className="flex gap-2">
        <Button variant="secondary" size="lg" disabled={disabled} onClick={() => onLockAll(true)}>
          <Lock aria-hidden="true" />
          Bloquear todos
        </Button>
        <Button variant="ghost" size="lg" disabled={disabled} onClick={() => onLockAll(false)}>
          <LockOpen aria-hidden="true" />
          Desbloquear
        </Button>
      </div>
      <form onSubmit={submitLink} className="flex min-w-60 flex-1 gap-2">
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Link da ficha ou prova"
          aria-label="Link a abrir na app de todos os alunos"
          inputMode="url"
          autoComplete="off"
          className="h-9"
          disabled={disabled}
        />
        <Button type="submit" variant="secondary" size="lg" disabled={disabled || !url.trim()}>
          <Link2 aria-hidden="true" />
          Abrir a todos
        </Button>
      </form>
      <form onSubmit={submitMessage} className="flex min-w-60 flex-1 gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Aviso para a turma"
          aria-label="Aviso para todos os alunos"
          maxLength={140}
          autoComplete="off"
          className="h-9"
          disabled={disabled}
        />
        <Button type="submit" variant="secondary" size="lg" disabled={disabled || !text.trim()}>
          <Megaphone aria-hidden="true" />
          Avisar
        </Button>
      </form>
    </section>
  )
}
