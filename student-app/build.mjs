// Compila a app do aluno com esbuild: main (Node), preload e interface (browser).
// Configuração lida de student-app/.env; se faltar, usa ../.env.local do painel web (NEXT_PUBLIC_*).
import { build } from "esbuild"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const production = process.argv.includes("--production")

function readEnv(file) {
  if (!existsSync(file)) return {}
  const env = {}
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (match) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2")
  }
  return env
}

const web = readEnv(path.join(here, "..", ".env.local"))
const own = readEnv(path.join(here, ".env"))
const pick = (key, webKey) => process.env[key] ?? own[key] ?? web[webKey] ?? ""

const config = {
  supabaseUrl: pick("ARGUS_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"),
  anonKey: pick("ARGUS_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  webUrl: pick("ARGUS_WEB_URL", "NEXT_PUBLIC_SITE_URL"),
  realtimePrivate: pick("ARGUS_REALTIME_PRIVATE", "NEXT_PUBLIC_REALTIME_PRIVATE") === "true",
}
if (!config.supabaseUrl || !config.anonKey) {
  console.warn("⚠ ARGUS_SUPABASE_URL / ARGUS_SUPABASE_ANON_KEY em falta: a app vai mostrar «Configuração em falta».")
}

const define = {
  __SUPABASE_URL__: JSON.stringify(config.supabaseUrl),
  __SUPABASE_ANON_KEY__: JSON.stringify(config.anonKey),
  __WEB_URL__: JSON.stringify(config.webUrl),
  __REALTIME_PRIVATE__: String(config.realtimePrivate),
  __DEV__: String(!production),
  // lib/realtime-channel.ts (partilhado com o painel web) lê esta variável
  "process.env.NEXT_PUBLIC_REALTIME_PRIVATE": JSON.stringify(String(config.realtimePrivate)),
}

const out = path.join(here, "dist")
rmSync(out, { recursive: true, force: true })
mkdirSync(path.join(out, "renderer"), { recursive: true })

const common = { bundle: true, define, sourcemap: !production, minify: production, logLevel: "info", absWorkingDir: here }

await build({
  ...common,
  entryPoints: ["src/main/main.ts"],
  outfile: "dist/main.js",
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron", "koffi"],
})
await build({
  ...common,
  entryPoints: ["src/preload/preload.ts"],
  outfile: "dist/preload.js",
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
})
await build({
  ...common,
  entryPoints: ["src/renderer/app.ts"],
  outfile: "dist/renderer/app.js",
  platform: "browser",
  format: "iife",
  target: "chrome130",
  // lib/*.ts do painel web importa "@supabase/supabase-js": usar a cópia desta app
  nodePaths: [path.join(here, "node_modules")],
})
for (const file of ["index.html", "styles.css"]) {
  copyFileSync(path.join(here, "src/renderer", file), path.join(out, "renderer", file))
}
