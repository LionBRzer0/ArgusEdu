import type { Metadata } from "next"
import { Download, MonitorPlay } from "lucide-react"
import { BrandMark } from "@/components/argus/brand"
import { buttonVariants } from "@/components/ui/button"

export const metadata: Metadata = { title: "Entrar na sala · ArgusEdu" }

/** Mesmo formato que o código gerado no painel: "K7X-92Q". */
function cleanCode(raw: string | string[] | undefined) {
  const value = (Array.isArray(raw) ? raw[0] : raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)
  return value.length === 6 ? `${value.slice(0, 3)}-${value.slice(3)}` : null
}

/**
 * Destino do QR Code do professor. Mostra o código e abre a app desktop do aluno
 * pelo endereço `argusedu://entrar?codigo=...` (registado pela app ao instalar).
 */
export default async function EntrarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const code = cleanCode((await searchParams).codigo)
  const downloadUrl = process.env.NEXT_PUBLIC_STUDENT_APP_URL

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 p-6">
      <BrandMark />
      <section className="flex w-full max-w-md flex-col items-center gap-5 rounded-2xl border bg-card p-6 text-center shadow-2xl shadow-black/20">
        <h1 className="text-lg font-semibold tracking-tight">Entrar na sala</h1>
        {code ? (
          <output className="font-mono text-4xl font-semibold tracking-[0.2em] text-primary">{code}</output>
        ) : (
          <p className="text-sm text-muted-foreground">Peça o código da sala ao professor.</p>
        )}
        <p className="text-sm text-muted-foreground">
          As provas fazem-se na app ArgusEdu para Windows. Abra a app no computador da sala e escreva o código.
        </p>
        <div className="flex w-full flex-col gap-2">
          {code && (
            <a href={`argusedu://entrar?codigo=${encodeURIComponent(code)}`} className={buttonVariants({ size: "lg", className: "gap-2" })}>
              <MonitorPlay aria-hidden="true" />
              Abrir na app ArgusEdu
            </a>
          )}
          {downloadUrl && (
            <a href={downloadUrl} className={buttonVariants({ variant: "outline", size: "lg", className: "gap-2" })}>
              <Download aria-hidden="true" />
              Descarregar a app
            </a>
          )}
        </div>
      </section>
    </main>
  )
}
