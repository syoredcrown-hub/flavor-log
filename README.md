# フレーバーログ・在庫管理（Webアプリ版）

自宅用シーシャフレーバーの在庫管理とミックス記録ができるWebアプリ（PWA）です。
友達に無料で紹介する段階を想定し、**Vercel Hobby + Supabase Free** の無料枠で運用できます。

- フロント: Vite + React + TypeScript（PWA対応、ホーム画面に追加できます）
- バックエンド: Supabase（Postgres + Auth）
- ログイン: メールアドレス＋パスワード（新規登録もアプリ内）。ホーム画面PWAでもその場でログインできます
- データ: ユーザーごとに分離（Row Level Security）

## ローカルで確認する

```bash
cd flavor-log
npm install
npm run dev
```

Supabase未接続でも「デモデータで試す」から画面を確認できます（データはその端末内のみ）。

## 公開手順（無料）

### 1. Supabaseプロジェクトを作る

1. https://supabase.com でアカウントを作り、新規プロジェクトを作成（Freeプラン）
2. 左メニュー **SQL Editor** を開き、`supabase/schema.sql` の中身を貼って **Run**
   - ユーザーごとのデータ保存テーブル（RLS付き）が作られます
3. **Authentication > Providers > Email** が有効になっていることを確認
   - 同画面の **Confirm email** をオフにすると、確認メールなしで
     そのまま登録・ログインできます（友達に紹介する段階ではオフが手軽です）。
     オンにしたままだと、登録時に確認メールが届き、リンクを開くまで
     ログインできません。
   - 以前メールリンクで登録したユーザーは、ログイン中のブラウザで
     アプリの設定タブからパスワードを設定すれば、以降パスワードで入れます。
4. **Authentication > URL Configuration** で、公開後のURL（後述のVercelのURL）を
   **Site URL** と **Redirect URLs** の両方に登録してください。
   パスワードを忘れたときの再設定メール（ログイン画面の「パスワードを忘れた方」）の
   リンク先として必要です。登録していないURLには戻れません
   （確認メールを使う場合も必要です）。
5. **Project Settings > API** から以下を控えます
   - Project URL
   - anon public キー

### 2. Vercelへデプロイする

1. https://vercel.com でアカウントを作る（Hobbyプラン、無料）
2. このフォルダをGitHubリポジトリにpushし、Vercelで **Add New > Project** から取り込む
   - Framework Preset は Vite が自動判定されます
   - Build Command: `npm run build` / Output Directory: `dist`（初期値のまま）
3. **Environment Variables** に以下を設定
   - `VITE_SUPABASE_URL` = SupabaseのProject URL
   - `VITE_SUPABASE_ANON_KEY` = anon publicキー
4. **Deploy** を押すと `https://◯◯◯.vercel.app` のURLが発行されます
5. そのURLを手順1-4のSupabase側（Site URL）に登録して完了

友達にはURLを送るだけです。メールアドレスとパスワードで新規登録すれば、各自のデータで使えます。
スマホではブラウザの「ホーム画面に追加」でアプリのように起動できます。

### 更新のしかた

コードを修正してGitHubにpushすると、Vercelが自動で新しい版を公開します。
データはSupabase側にあるので、更新しても各自の在庫・記録は消えません。
利用者側は起動時・アプリ復帰時に更新を自動確認して切り替わります
（`sw.js` はビルドID入りで生成されるため、毎回更新が検知されます）。
現在のバージョンは設定タブの下部にビルド日時で表示されます。

「まとめて登録」では貼り付けのほか、Excel（.xlsx）/ CSV / TSV ファイルからも
取り込めます（1列目ブランド、2列目フレーバー名、3列目「未開封50g」等。
見出し行は読み飛ばし、残量などの列は取り込みません。Excelは最初のシートのみ。
Shift_JISのCSVも読めます）。

## 匿名集計（人気フレーバー集計の下準備）

将来「人気のフレーバー」を出せるように、まずは匿名ログだけを集める仕組みです。
みんなへの表示はまだありません。

- 設定タブの「匿名集計に協力する」（初期OFF）をONにした利用者がミックス記録を
  保存すると、フレーバー名・ブランド・使用量・評価だけが `stats_events`
  テーブルへ送られます。名前・メールアドレス・user_id は送らないので匿名です。
  デモモードでは送信されません。記録の編集・削除との整合は取らず、
  ログとして蓄積します。
- 集計結果は設定タブの「集計を見る（管理者のみ）」から、管理者だけが
  フレーバー別の回数・合計g・平均評価として見られます。
  一般ユーザーには表示されません（RLSで制限）。

### 有効化の手順（管理者が1回だけ）

1. `supabase/schema.sql` の後半「人気フレーバー集計の下準備」の部分で、
   `create policy "stats select admin"` の中にある `'YOUR_ADMIN_EMAIL'` を
   管理者（あなた）のログイン用メールアドレスに置き換える
   （コメント内に書かれた同じ表記はそのままでOK）
2. その部分（`create table public.stats_events ...` から最後まで）を
   Supabase ダッシュボード > SQL Editor に貼って **Run**
   - 既に `user_state` を作成済みの場合は、この部分だけ実行すれば十分です
   - 置き換えを忘れると、ログは貯まりますが誰も閲覧できません。
     その場合はポリシーを作り直してください（SQL内のコメント参照）

## 注意点（無料枠）

- Supabase Freeは、1週間まったく使われないとプロジェクトが一時停止します。
  ダッシュボードから再開できます。利用者が増えたらPro（月25ドル）で停止なしになります。
- Vercel Hobbyは個人・非商用向けです。収益化する場合はPro（月20ドル）へ。
- フレーバー候補はshishadex（https://shishadex.com/database/）の
  認可済み銘柄（73ブランド・3,228フレーバー、葉種付き）に、
  ノンニコチン・ノンタバコのDeCloud（54件）とFRU+TAS（66件）、
  Lirraの認可銘柄（132件）、認可台帳で確認できた直近認可分（159件。
  BAZA・Sapphire Crownの新規2ブランド含む）、国内通販・公式ストアで
  名前・内容量・価格を確認できたノンニコチン銘柄（216件、11ブランド。
  AHIRU SHISHA・Chaba・ChillCloud・COVA・Fantasia Herbal・Hydro Herbal・
  Korodo・MOHALA・SoeX・SPACE SMOKE Paste・Tombacco HERBAL）を加えた
  88ブランド・3,855フレーバーを
  `public/catalog.json` に同梱しています（2026-12-27更新。ノンニコチン以外の
  日本未認可銘柄は含みません。DeCloud・FRU+TAS・Tombacco HERBALは
  内容量チップのみで価格表示なし）。内容量と認可価格は、認可たばこデータベース
  （https://flavor-authorization.y8a.jp/）の台帳とブランド+フレーバー名で
  突き合わせて補完しています（一致しない67銘柄は内容量チップなし。
  自由入力で登録できます）。
  登録フォームを開いたときだけ読み込み、読めない場合は同梱スナップショット
  （主要メーカーの代表銘柄）を使います。一覧にないものは手入力できます。
  更新する場合はshishadexの `database/flavor-dataset.json` を取り直して
  `ap` が `approved` の銘柄と、例外のノンニコチン銘柄（`extraBrands`）を抽出し、
  Lirra・直近認可分など台帳から加えた銘柄が消えないよう突き合わせたうえで、
  内容量・価格を台帳と照合して `public/catalog.json` を差し替えてください。
  なおブランド名は一般的な表記に寄せてあり、shishadexの
  「Layalina Ya Layl」は「Golden Layalina」に変更しています
  （旧表記でも検索・照合できるよう `src/search.ts` に別名登録済み）。

## 構成メモ

- `src/App.tsx` … 画面とロジック（在庫/棚/記録/買い足し/設定）
- `src/catalog.ts` … メーカー蓋色、台帳スナップショット、台帳取得
- `src/supabase.ts` … Supabase接続とデータ保存
- `supabase/schema.sql` … DBスキーマ（RLS）
- データは `user_state` テーブルにユーザーごとのJSONで保存しています。
  利用者が増えて集計が必要になったら正規化テーブルへの移行を検討してください。
