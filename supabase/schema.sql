-- フレーバーログ・在庫管理 Webアプリ用スキーマ
-- Supabase ダッシュボード > SQL Editor に貼って実行してください。

-- ユーザーごとのアプリ状態（在庫・記録・購入予定・タグ・設定）を JSON で保持
create table if not exists public.user_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_state enable row level security;

-- ログイン済みユーザーにテーブルの利用権限を与える（行の制限は下のポリシーで行う）
grant select, insert, update, delete on public.user_state to authenticated;

-- 本人の行だけ読み書きできる
drop policy if exists "own state select" on public.user_state;
create policy "own state select" on public.user_state
  for select using (auth.uid() = user_id);

drop policy if exists "own state insert" on public.user_state;
create policy "own state insert" on public.user_state
  for insert with check (auth.uid() = user_id);

drop policy if exists "own state update" on public.user_state;
create policy "own state update" on public.user_state
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own state delete" on public.user_state;
create policy "own state delete" on public.user_state
  for delete using (auth.uid() = user_id);

-- 将来、利用者が増えて集計や検索が必要になったら、state JSON を
-- flavors / containers / sessions などの正規化テーブルへ移行できます。
-- 友達に紹介する段階では、この1テーブル構成が無料枠で十分に動きます。
