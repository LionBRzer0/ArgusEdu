import { STUDENT_APP_URL } from "@/lib/site"

const ASSET = "ArgusEdu-Aluno.exe"

export type StudentRelease = { url: string; version: string | null; sizeMb: number | null }

/**
 * App do aluno mais recente publicada no GitHub (guardado 10 min). null = ainda não há nenhuma publicada.
 * Se o GitHub não responder, devolve o link direto na mesma.
 */
export async function fetchStudentRelease(): Promise<StudentRelease | null> {
  const fallback = { url: STUDENT_APP_URL, version: null, sizeMb: null }
  if (process.env.NEXT_PUBLIC_STUDENT_APP_URL) return fallback
  try {
    const res = await fetch("https://api.github.com/repos/LionBRzer0/ArgusEdu/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 600 },
      signal: AbortSignal.timeout(4000),
    })
    if (res.status === 404) return null
    if (!res.ok) return fallback
    const release = (await res.json()) as { tag_name: string; assets: { name: string; size: number; browser_download_url: string }[] }
    const asset = release.assets.find((a) => a.name === ASSET)
    if (!asset) return null
    return { url: asset.browser_download_url, version: release.tag_name.replace(/^\D+/, ""), sizeMb: Math.round(asset.size / 1_048_576) }
  } catch {
    return fallback
  }
}
