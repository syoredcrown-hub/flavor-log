import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { AppState, Session } from './types'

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

// 人気フレーバー集計の下準備（匿名ログ）。
// 設定で「匿名集計に協力する」をONにした利用者の記録保存時に、
// フレーバー名・ブランド・使用量・評価だけを stats_events へ送る。
// user_id は付けないので、誰の記録かは分からない。
// 閲覧は RLS で管理者メールアドレスのJWTだけに制限する（schema.sql 参照）。
export interface StatsEvent {
  brand: string
  flavor_name: string
  grams: number
  rating: number
  created_at: string
}

export async function insertStatsEvents(session: Session): Promise<void> {
  if (!supabase || session.items.length === 0) return
  const rows = session.items.map((i) => ({
    brand: i.brand,
    flavor_name: i.name,
    grams: i.grams,
    rating: session.rating,
  }))
  const { error } = await supabase.from('stats_events').insert(rows)
  if (error) throw error
}

// 管理者だけが全件読める（RLS）。一般ユーザーには空が返る。
export async function fetchStatsEvents(): Promise<StatsEvent[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('stats_events')
    .select('brand, flavor_name, grams, rating, created_at')
    .order('created_at', { ascending: false })
    .limit(10000)
  if (error) throw error
  return (data ?? []) as StatsEvent[]
}
