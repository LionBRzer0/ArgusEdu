"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, BotOff, DoorOpen, Download, Eye, Timer } from "lucide-react"
import { BrandMark, GoogleIcon } from "@/components/argus/brand"
import { Button, buttonVariants } from "@/components/ui/button"
import { DOWNLOAD_PATH } from "@/lib/site"
import { createClient } from "@/utils/supabase/client"

const features = [
  { icon: Timer, title: "Acaba à hora certa", text: "Escolha a duração e a sessão encerra sozinha, mesmo com o painel fechado." },
  { icon: Eye, title: "A turma num ecrã", text: "Quem está na app, quem saiu, quem pede ajuda e o ecrã de cada aluno ao vivo." },
  { icon: BotOff, title: "Provas sem IA", text: "Bloqueie os sites de IA na app e saiba se alguém abrir uma ferramenta no PC." },
  { icon: DoorOpen, title: "Transparente para o aluno", text: "O aluno aceita antes de entrar, vê o que partilha e sai quando quiser. O professor é avisado." },
]

export function LoginScreen() {
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  // Erro devolvido por /auth/callback (?auth_error=...): mostra-o e limpa o endereço
  useEffect(() => {
    const url = new URL(window.location.href)
    const message = url.searchParams.get("auth_error")
    if (!message) return
    setAuthError(message)
    url.searchParams.delete("auth_error")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
  }, [])

  async function handleGoogleSignIn() {
    setIsSigningIn(true)
    setAuthError(null)
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
    if (error) {
      console.error("Erro no login Supabase:", error.message)
      setAuthError(error.message)
      setIsSigningIn(false)
    }
  }

  return (
    <main className="grid flex-1 lg:grid-cols-[1.1fr_1fr]">
      <section className="hidden flex-col justify-between gap-12 bg-card p-12 lg:flex xl:p-16">
        <BrandMark size="lg" />
        <div className="flex max-w-xl flex-col gap-12">
          <h1 className="text-5xl leading-[1.05] font-semibold tracking-tight text-balance xl:text-6xl">
            Dê a aula. A sala fica <span className="text-primary">à vista.</span>
          </h1>
          <ul className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <span className="font-medium">{title}</span>
                  <span className="text-sm leading-relaxed text-pretty text-muted-foreground">{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-muted-foreground">© 2026 ArgusEdu</p>
      </section>

      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="flex w-full max-w-sm flex-col gap-8">
          <div className="flex flex-col gap-2">
            <BrandMark className="mb-4 lg:hidden" />
            <h2 className="text-3xl font-semibold tracking-tight">Painel do professor</h2>
            <p className="text-sm text-muted-foreground">Entre com a sua conta Google, pessoal ou da escola.</p>
          </div>


          <div className="flex flex-col gap-3">
            <Button
              size="lg"
              disabled={isSigningIn}
              onClick={handleGoogleSignIn}
              className="h-12 gap-3 bg-white text-base font-medium text-zinc-900 shadow-sm hover:bg-zinc-100"
            >
              <GoogleIcon className="size-5" />
              {isSigningIn ? "A redirecionar…" : "Entrar com Google"}
            </Button>
            {authError && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>Não foi possível iniciar sessão: {authError}</span>
              </p>
            )}
          </div>

          <div className="flex flex-col items-start gap-2 border-t pt-6">
            <p className="text-sm text-muted-foreground">É aluno? Entra nas aulas pela app para Windows.</p>
            <a href={DOWNLOAD_PATH} className={buttonVariants({ variant: "secondary", size: "lg" })}>
              <Download aria-hidden="true" />
              Descarregar a app do aluno
            </a>
          </div>
        </div>
      </section>
    </main>
  )
}
