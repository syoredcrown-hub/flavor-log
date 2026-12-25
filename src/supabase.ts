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
//
// 保存の冪等性: state JSON に __rev（単調増加のリビジョン）を埋め込む。
// 保存前にサーバー側の __rev を確認し、自分より新しい（または同じ）
// リビジョンが既に保存されていれば上書きしない。
// これで「通信エラーでリトライした古い保存」が新しい状態を巻き戻したり、
// 記録保存＋在庫減算が二重に反映されたりしない。
type StoredState = AppState & { __rev?: number }

export async function loadRemoteState(
  userId: string,
): Promise<{ state: AppState; rev: number } | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('user_state')
    .select('state')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  const stored = data?.state as StoredState | undefined
  if (!stored) return null
  const { __rev, ...state } = stored
  return { state: state as AppState, rev: __rev ?? 0 }
}

export async function saveRemoteState(
  userId: string, state: AppState, rev: number,
): Promise<void> {
  if (!supabase) return
  // 既に同じ／新しいリビジョンが保存済みなら何もしない（再送しても安全）。
  // 確認はリビジョンだけ取得し、state全体を毎回ダウンロードしない
  let currentRev = 0
  const { data, error: readError } = await supabase
    .from('user_state')
    .select('rev:state->>__rev')
    .eq('user_id', userId)
    .maybeSingle()
  if (readError) {
    // JSONパス取得が使えない環境では従来通り全体を読んで確認する
    const { data: full, error: fullError } = await supabase
      .from('user_state')
      .select('state')
      .eq('user_id', userId)
      .maybeSingle()
    if (fullError) throw fullError
    currentRev = (full?.state as StoredState | undefined)?.__rev ?? 0
  } else {
    currentRev = Number((data as { rev?: string } | null)?.rev ?? 0) || 0
  }
  if (currentRev >= rev) return
  const stored: StoredState = { ...state, __rev: rev }
  const { error } = await supabase
    .from('user_state')
    .upsert({ user_id: userId, state: stored, updated_at: new Date().toISOString() })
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
