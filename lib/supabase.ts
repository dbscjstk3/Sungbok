import { createClient } from '@supabase/supabase-js'

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321',
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'not-configured',
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
)

export interface Player {
  id: string
  real_name: string
  summoner_name: string | null
  created_at: string
}
