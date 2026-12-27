import type { Metadata } from "next"
import Link from "next/link"
import { Download } from "lucide-react"
import { BrandMark } from "@/components/argus/brand"
import { buttonVariants } from "@/components/ui/button"
import { fetchStudentRelease } from "@/lib/student-release"

export const metadata: Metadata = {
  title: "Descarregar a app do aluno · ArgusEdu",
  description: "A app ArgusEdu para Windows: um só ficheiro, sem instalação.",
}

export const revalidate = 600

const steps = [
  {
    title: "Descarregue e abra o ficheiro",
    text: "É um só ficheiro. Não há instalação nem precisa de palavra-passe de administrador.",
  },
  {
    title: "Se o Windows avisar, escolha «Executar mesmo assim»",
    text: "O aviso azul «O Windows protegeu o seu PC» aparece porque a app ainda não tem certificado pago. Carregue em «Mais informações» e depois em «Executar mesmo assim».",
  },
  {
    title: "Entre com a conta Google e o código da sala",
    text: "O professor mostra o código no quadro. Antes de entrar, a app explica o que vai ser partilhado e só avança se aceitar.",
  },
]

const facts = [
  { title: "O que o professor vê", text: "O seu ecrã ao vivo, se está na janela da app e, quando a IA está bloqueada, o nome da ferramenta de IA que abrir. Só enquanto a sessão dura. O registo de entradas, saídas e avisos é apagado ao fim de 30 dias." },
  { title: "O que nunca é recolhido", text: "Gravações do ecrã, câmara, microfone, ficheiros e o que escreve no teclado." },
  { title: "Como sair", text: "O botão «Sair da supervisão» está sempre visível. A partilha para logo e o professor é apenas avisado." },
]

/** Página para enviar aos alunos: descarregar a app, abrir e entrar. */
export default async function DownloadPage() {
  const release = await fetchStudentRelease()

  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
        <Link href="/" aria-label="ArgusEdu, página inicial"><BrandMark /></Link>
        <Link href="/" className={buttonVariants({ variant: "ghost", size: "lg" })}>Sou professor</Link>
      </header>
      <main className="mx-auto flex max-w-5xl flex-col gap-16 px-5 py-12 lg:py-20">
        <section className="flex max-w-2xl flex-col items-start gap-6">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">A app do aluno, pronta em dois cliques</h1>
          <p className="text-lg text-pretty text-muted-foreground">
            Para entrar nas aulas e provas do seu professor num computador com Windows 10 ou 11.
          </p>
          {release ? (
            <div className="flex flex-col gap-3">
              <a href={release.url} className={buttonVariants({ size: "lg", className: "h-14 gap-3 px-7 text-lg font-semibold" })}>
                <Download className="size-5" aria-hidden="true" />
                Descarregar para Windows
              </a>
              <p className="text-sm text-muted-foreground">
                {["ArgusEdu-Aluno.exe", release.version && `versão ${release.version}`, release.sizeMb && `${release.sizeMb} MB`].filter(Boolean).join(", ")}
              </p>
            </div>
          ) : (
            <p role="status" className="rounded-xl border bg-card px-5 py-4 text-muted-foreground">A app ainda não está publicada. Volte daqui a pouco.</p>
          )}
        </section>

        <section aria-labelledby="steps-title" className="flex flex-col gap-6">
          <h2 id="steps-title" className="text-2xl font-semibold tracking-tight">Como começar</h2>
          <ol className="grid gap-8 md:grid-cols-3">
            {steps.map(({ title, text }, i) => (
              <li key={title} className="flex flex-col gap-2 border-t-2 border-primary/50 pt-4">
                <span className="font-mono text-sm text-primary" aria-hidden="true">{i + 1}</span>
                <h3 className="font-semibold text-balance">{title}</h3>
                <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="privacy-title" className="flex flex-col gap-6 rounded-2xl bg-card p-6 sm:p-8">
          <h2 id="privacy-title" className="text-2xl font-semibold tracking-tight">Sem surpresas</h2>
          <dl className="grid gap-6 md:grid-cols-3">
            {facts.map(({ title, text }) => (
              <div key={title} className="flex flex-col gap-1.5">
                <dt className="font-semibold">{title}</dt>
                <dd className="text-sm leading-relaxed text-pretty text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </div>
  )
}
