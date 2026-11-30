"use client"

import { useEffect, useRef, useState } from "react"
import type { Session, User } from "@supabase/supabase-js"
import { toast } from "sonner"
import { CreateSession } from "@/components/argus/create-session"
import { Dashboard } from "@/components/argus/dashboard"
import { LoginScreen, ROLE_STORAGE_KEY, type LoginRole } from "@/components/argus/login-screen"
import { StudentJoin } from "@/components/argus/student-join"
import { StudentWaiting, type EndReason } from "@/components/argus/student-waiting"
import type { StudentSession, Turma } from "@/lib/classroom-data"
import { fetchMyRole, leaveTurma, saveMyRole, type AccountRole } from "@/lib/classroom-db"
import { createClient } from "@/utils/supabase/client"

/** Ecrãs do professor. O aluno nunca chega a estes ecrãs. */
type TeacherView = "create" | "dashboard"

const toAccountRole = (role: LoginRole): AccountRole => (role === "professor" ? "professor" : "aluno")
const toLoginRole = (role: AccountRole): LoginRole => (role === "professor" ? "professor" : "student")
const roleLabel = (role: LoginRole) => (role === "professor" ? "professor" : "aluno")

function storeRole(role: LoginRole) {
  try {
    localStorage.setItem(ROLE_STORAGE_KEY, role)
  } catch {}
}

/**
 * Papel da conta guardado na base de dados. Na primeira entrada usa o que escolheu no ecrã de login.
 * Se a base de dados ainda não tiver a tabela de perfis (SQL por executar), usa a escolha do login.
 */
async function resolveRole(choice: LoginRole | null): Promise<LoginRole> {
  const supabase = createClient()
  try {
    const saved = await fetchMyRole(supabase)
    if (saved) {
      const role = toLoginRole(saved)
      if (choice && choice !== role) {
        toast.info(`Esta conta está registada como ${roleLabel(role)}.`, {
          description: `Para usar como ${roleLabel(choice)}, use o botão «Sou ${roleLabel(choice)}».`,
        })
      }
      return role
    }
    const first = choice ?? "student"
    await saveMyRole(supabase, toAccountRole(first))
    return first
  } catch (error) {
    // Sem a tabela de perfis ainda (SQL por executar) ou falha de rede: volta a tentar mais tarde
    console.warn("Não foi possível ler o papel da conta na base de dados", error)
    throw error
  }
}

function readRole(): LoginRole | null {
  try {
    const value = localStorage.getItem(ROLE_STORAGE_KEY)
    return value === "student" || value === "professor" ? value : null
  } catch {
    return null
  }
}

export function AppShell() {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [role, setRole] = useState<LoginRole | null>(null)
  const [teacherView, setTeacherView] = useState<TeacherView>("create")
  const [turmaId, setTurmaId] = useState<string | null>(null)
  const [studentSession, setStudentSession] = useState<StudentSession | null>(null)
  const [studentNotice, setStudentNotice] = useState<string | null>(null)
  const greeted = useRef(false)
  const resolvedFor = useRef<string | null>(null)

  // Acompanha a sessão do Supabase (o login com Google devolve o utilizador a esta página)
  useEffect(() => {
    const supabase = createClient()

    function apply(session: Session | null) {
      const next = session?.user ?? null
      setUser(next)
      setReady(true)
      if (!next) {
        greeted.current = false
        resolvedFor.current = null
        setRole(null)
        return
      }
      // O papel só é lido uma vez por conta (o Supabase volta a chamar isto ao renovar o token)
      if (resolvedFor.current === next.id) return
      resolvedFor.current = next.id
      const choice = readRole()
      const show = (nextRole: LoginRole) => {
        if (resolvedFor.current !== next.id) return
        storeRole(nextRole)
        setRole(nextRole)
        if (greeted.current) return
        greeted.current = true
        toast.success(`Sessão iniciada como ${next.user_metadata?.full_name ?? next.email ?? roleLabel(nextRole)}`)
      }
      resolveRole(choice)
        .then(show)
        .catch(() => {
          // Mostra a app com a escolha do login e guarda o papel quando a base de dados responder
          show(choice ?? "student")
          retryRole(next.id, choice ?? "student")
        })
    }

    /** Tenta guardar o papel de novo quando o separador volta a ter foco (ou a cada 15 s). */
    function retryRole(userId: string, fallback: LoginRole) {
      let done = false
      const attempt = () => {
        if (done || resolvedFor.current !== userId) return stop()
        resolveRole(fallback)
          .then((nextRole) => {
            stop()
            if (resolvedFor.current !== userId) return
            storeRole(nextRole)
            setRole(nextRole)
          })
          .catch(() => {})
      }
      const timer = setInterval(attempt, 15000)
      window.addEventListener("focus", attempt)
      function stop() {
        done = true
        clearInterval(timer)
        window.removeEventListener("focus", attempt)
      }
    }

    supabase.auth.getSession().then(({ data }) => apply(data.session))
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => apply(session))
    return () => subscription.unsubscribe()
  }, [])

  /** Marca o aluno como offline na turma onde estava (se estava numa). */
  async function leaveClass() {
    if (!studentSession) return
    setStudentSession(null)
    try {
      await leaveTurma(createClient())
    } catch (error) {
      console.error(error)
    }
  }

  /** O professor encerrou a sessão ou removeu o aluno: sai da sala e volta ao ecrã do código. */
  function handleStudentEnded(reason: EndReason) {
    setStudentNotice(reason === "ended" ? "O professor encerrou a sessão." : "Foi removido da sala pelo professor.")
    void leaveClass()
  }

  async function logout() {
    setStudentNotice(null)
    await leaveClass() // tem de acontecer antes do signOut, que precisa da sessão
    try {
      localStorage.removeItem(ROLE_STORAGE_KEY)
    } catch {}
    await createClient().auth.signOut()
    setTurmaId(null)
    setTeacherView("create")
  }

  /** Troca o papel desta conta (botões «Sou aluno» / «Sou professor»). */
  async function switchRole() {
    if (!role) return
    const target: LoginRole = role === "professor" ? "student" : "professor"
    try {
      await leaveClass()
      await saveMyRole(createClient(), toAccountRole(target))
      storeRole(target)
      setStudentNotice(null)
      setTurmaId(null)
      setTeacherView("create")
      setRole(target)
      toast.success(`A conta passou a ${roleLabel(target)}`)
    } catch (error) {
      console.error(error)
      toast.error("Não foi possível mudar o papel da conta")
    }
  }

  function openTurma(id: string) {
    setTurmaId(id)
    setTeacherView("dashboard")
  }

  function handleStart(turma: Turma) {
    setTurmaId(turma.id)
    setTeacherView("dashboard")
    toast.success(`Sessão "${turma.name}" iniciada`)
  }

  function backToTurmas() {
    setTurmaId(null)
    setTeacherView("create")
  }

  let content: React.ReactNode
  if (!ready) {
    content = null
  } else if (!user || !role) {
    content = <LoginScreen />
  } else if (role === "student") {
    content = studentSession ? (
      <StudentWaiting session={studentSession} user={user} onLogout={logout} onEnded={handleStudentEnded} />
    ) : (
      <StudentJoin
        user={user}
        notice={studentNotice}
        onJoined={(joined) => {
          setStudentNotice(null)
          setStudentSession(joined)
        }}
        onLogout={logout}
        onSwitchRole={switchRole}
      />
    )
  } else if (teacherView === "dashboard") {
    content = (
      <Dashboard
        turmaId={turmaId}
        onCreate={backToTurmas}
        onBack={backToTurmas}
        onDeleted={backToTurmas}
      />
    )
  } else {
    content = <CreateSession onStart={handleStart} onOpenTurma={openTurma} onLogout={logout} onSwitchRole={switchRole} />
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[radial-gradient(ellipse_at_top,oklch(0.765_0.165_158/0.06),transparent_50%)]">
      {content}
    </div>
  )
}
