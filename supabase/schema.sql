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

-- ============================================================
-- 人気フレーバー集計の下準備（匿名ログ）
-- ============================================================
-- 設定で「匿名集計に協力する」をONにした利用者がミックス記録を
-- 保存したときに、フレーバー名・ブランド・使用量・評価だけが
-- 1フレーバー1行で入ります。user_id は持たないので匿名です。
-- 閲覧（select）は管理者だけに制限します。
--
-- ★ 実行前に、下の 'YOUR_ADMIN_EMAIL' を管理者（あなた）の
--    ログイン用メールアドレスに置き換えてください。
--    置き換え忘れると、誰も集計を閲覧できません（データは貯まります）。
create table if not exists public.stats_events (
  id bigint generated always as identity primary key,
  brand text not null,
  flavor_name text not null,
  grams numeric not null default 0,
  rating int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.stats_events enable row level security;

-- ログイン済みユーザーにテーブルの利用権限を与える（行の制限は下のポリシーで行う）
grant select, insert on public.stats_events to authenticated;

-- 書き込みはログイン済み全員可（匿名ログなので本人の特定はしない）
drop policy if exists "stats insert" on public.stats_events;
create policy "stats insert" on public.stats_events
  for insert to authenticated with check (true);

-- 閲覧は管理者メールアドレスのJWTだけ
-- ★ 'YOUR_ADMIN_EMAIL' を管理者のメールアドレスに置き換えること
drop policy if exists "stats select admin" on public.stats_events;
create policy "stats select admin" on public.stats_events
  for select to authenticated
  using (lower(auth.jwt() ->> 'email') = lower('YOUR_ADMIN_EMAIL'));
