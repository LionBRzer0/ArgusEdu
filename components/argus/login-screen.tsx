"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, Eye, Lock, MonitorSmartphone, ShieldCheck } from "lucide-react"
import { BrandMark, GoogleIcon } from "@/components/argus/brand"
import { Button } from "@/components/ui/button"
import { createClient } from "@/utils/supabase/client"

const features = [
  { icon: Eye, title: "Estado ao vivo", text: "Veja quem está na prova, quem saiu da app e o ecrã de cada aluno." },
  { icon: Lock, title: "Modo exame transparente", text: "Na app ArgusEdu para Windows o aluno aceita a supervisão, vê sempre o que partilha e pode sair; o professor é avisado." },
  { icon: MonitorSmartphone, title: "Sessões com código ou QR", text: "Os alunos entram numa sala em segundos." },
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
      <section className="relative hidden flex-col justify-between overflow-hidden border-r bg-card/40 p-10 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-[size:40px_40px] opacity-40 [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]"
        />
        <BrandMark size="lg" className="relative" />
        <div className="relative flex max-w-md flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h1 className="text-balance text-4xl font-semibold leading-tight tracking-tight">
              A sala inteira, <span className="text-primary">sob o seu olhar.</span>
            </h1>
            <p className="text-pretty leading-relaxed text-muted-foreground">
              Supervisione provas e aulas práticas no laboratório de informática com segurança e sem distrações.
            </p>
          </div>
          <ul className="flex flex-col gap-4">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background/60 text-primary">
                  <Icon className="size-4" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">{title}</span>
                  <span className="text-sm text-muted-foreground">{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-muted-foreground">
          {"© 2026 ArgusEdu · Plataforma de supervisão educativa"}
        </p>
      </section>

      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="flex w-full max-w-sm flex-col gap-8">
          <div className="flex flex-col gap-2">
            <BrandMark className="mb-4 lg:hidden" />
            <h2 className="text-2xl font-semibold tracking-tight">Entrar</h2>
            <p className="text-sm text-muted-foreground">Painel do professor. Use a sua conta Google (pessoal ou da escola).</p>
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
            <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
              Alunos: usem a app ArgusEdu para Windows.
            </p>
          </div>
        </div>
      </section>
    </main>
  )
}