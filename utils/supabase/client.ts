import { createBrowserClient } from '@supabase/ssr'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

/**
 * Mensagem de erro se as variáveis do Supabase não chegaram a este build (ex.: definidas na Vercel
 * só para Production e não para Preview). As NEXT_PUBLIC_* entram no código ao compilar:
 * depois de as definir é preciso um novo deploy.
 */
export const SUPABASE_CONFIG_ERROR: string | null = !supabaseUrl?.startsWith('http')
  ? 'NEXT_PUBLIC_SUPABASE_URL em falta ou sem https://'
  : !supabaseAnonKey
    ? 'NEXT_PUBLIC_SUPABASE_ANON_KEY em falta'
    : null

export function createClient() {
  if (SUPABASE_CONFIG_ERROR) throw new Error(`Supabase não configurado: ${SUPABASE_CONFIG_ERROR}`)
  return createBrowserClient(supabaseUrl!, supabaseAnonKey!)
}
