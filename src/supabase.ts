import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { AppState } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && anon)
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, anon!, {
      auth: {
        // ホーム画面PWAでもログイン状態を保持し、期限前に自動更新する
        persistSession: true,
        autoRefreshToken: true,
        storage: window.localStorage,
      },
    })
  : null

// データは user_state テーブルにユーザーごとの JSON として保存する。
// Row Level Security で本人の行だけ読み書きできる（supabase/schema.sql 参照）。
export async function loadRemoteState(userId: string): Promise<AppState | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('user_state')
    .select('state')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return (data?.state as AppState) ?? null
}

export async function saveRemoteState(userId: string, state: AppState): Promise<void> {
  if (!supabase) return
  const { error } = await supabase
    .from('user_state')
    .upsert({ user_id: userId, state, updated_at: new Date().toISOString() })
  if (error) throw error
}
