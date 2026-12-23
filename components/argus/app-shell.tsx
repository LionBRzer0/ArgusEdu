"use client"

import { useEffect, useRef, useState } from "react"
import type { Session, User } from "@supabase/supabase-js"
import { Download, LogOut, Presentation } from "lucide-react"
import { toast } from "sonner"
import { BrandMark } from "@/components/argus/brand"
import { Dashboard } from "@/components/argus/dashboard"
import { Home } from "@/components/argus/home"
import { LoginScreen } from "@/components/argus/login-screen"
import { SessionReminder } from "@/components/argus/session-reminder"
import { Button, buttonVariants } from "@/components/ui/button"
import type { Turma } from "@/lib/classroom-data"
import { ensureMyRole, saveMyRole, type AccountRole } from "@/lib/classroom-db"
import { DOWNLOAD_PATH } from "@/lib/site"
import { createClient, SUPABASE_CONFIG_ERROR } from "@/utils/supabase/client"

/**
 * O painel web é só para professores. Os alunos usam a app desktop (student-app/),
 * que entra em modo exame e fala com o mesmo Supabase.
 */
export function AppShell() {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [role, setRole] = useState<AccountRole | null>(null)
  const [turmaId, setTurmaId] = useState<string | null>(null)
  const resolvedFor = useRef<string | null>(null)

  // Acompanha a sessão do Supabase (o login com Google volta a esta página via /auth/callback)
  useEffect(() => {
    if (SUPABASE_CONFIG_ERROR) {
      setReady(true)
      return
    }
    const supabase = createClient()

    function apply(session: Session | null) {
      const next = session?.user ?? null
      setUser(next)
      if (!next) {
        resolvedFor.current = null
        setRole(null)
        setReady(true)
        return
      }
      // O papel só é lido uma vez por conta (o Supabase volta a chamar isto ao renovar o token)
      if (resolvedFor.current === next.id) return
      resolvedFor.current = next.id
      ensureMyRole(supabase, "professor")
        .then((saved) => {
          if (resolvedFor.current !== next.id) return
          setRole(saved)
        })
        .catch((error) => {
          console.error("Não foi possível ler o papel da conta", error)
          toast.error("Não foi possível ler a conta na base de dados", {
            description: "Confirme que executou os scripts SQL de utils/supabase no Supabase.",
          })
          setRole("professor")
        })
        .finally(() => setReady(true))
    }

    supabase.auth.getSession().then(({ data }) => apply(data.session))
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => apply(session))
    return () => subscription.unsubscribe()
  }, [])

  async function logout() {
    await createClient().auth.signOut()
    setTurmaId(null)
  }

  async function becomeTeacher() {
    try {
      setRole(await saveMyRole(createClient(), "professor"))
      toast.success("A conta passou a professor")
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível mudar o papel da conta")
    }
  }

  function handleStart(turma: Turma) {
    setTurmaId(turma.id)
    toast.success(`«${turma.name}» começou`, { description: `Código da sala: ${turma.code}` })
  }

  let content: React.ReactNode
  if (SUPABASE_CONFIG_ERROR) {
    content = (
      <main className="flex flex-1 flex-col items-center justify-center gap-8 p-6">
        <BrandMark />
        <section role="alert" className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-destructive/40 bg-card p-6 shadow-2xl shadow-black/20">
          <h1 className="text-lg font-semibold tracking-tight">Supabase não configurado neste deploy</h1>
          <p className="text-sm text-destructive">{SUPABASE_CONFIG_ERROR}</p>
          <p className="text-sm text-muted-foreground">
            Na Vercel, em Settings → Environment Variables, defina NEXT_PUBLIC_SUPABASE_URL e
            NEXT_PUBLIC_SUPABASE_ANON_KEY para Production e Preview, e faça um novo deploy.
          </p>
        </section>
      </main>
    )
  } else if (!ready) {
    content = null
  } else if (!user) {
    content = <LoginScreen />
  } else if (role === "aluno") {
    content = (
      <main className="flex flex-1 flex-col items-center justify-center gap-8 p-6">
        <BrandMark />
        <section className="flex w-full max-w-md flex-col gap-4 rounded-2xl border bg-card p-6 text-center shadow-2xl shadow-black/20">
          <h1 className="text-lg font-semibold tracking-tight">Esta conta é de aluno</h1>
          <p className="text-sm text-muted-foreground">
            Os alunos entram nas provas com a app ArgusEdu para Windows, não pelo navegador.
          </p>
          <a href={DOWNLOAD_PATH} className={buttonVariants({ size: "lg" })}>
            <Download aria-hidden="true" />
            Descarregar a app do aluno
          </a>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={becomeTeacher} className="gap-2">
              <Presentation aria-hidden="true" />
              Sou professor
            </Button>
            <Button variant="ghost" onClick={logout} className="gap-2">
              <LogOut aria-hidden="true" />
              Terminar sessão
            </Button>
          </div>
        </section>
      </main>
    )
  } else {
    content = (
      <>
        {turmaId ? (
          <Dashboard key={turmaId} turmaId={turmaId} onBack={() => setTurmaId(null)} />
        ) : (
          <Home user={user} onOpen={setTurmaId} onStart={handleStart} onLogout={logout} />
        )}
        <SessionReminder />
      </>
    )
  }

  return <div className="flex min-h-dvh flex-col">{content}</div>
}
