import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react'
import type { AppState, Flavor, Leaf, Preset, PurchasePlan, Session } from './types'
import {
  emptyState, isLowStock, LEAF_ORDER, leafLabel, openedRemaining, round1, totalGrams, uid, unopenedBoxes,
  unopenedGrams, unopenedSummary,
} from './types'
import { brandAbbr, brandColor, loadCatalog, type CatalogEntry } from './catalog'
import { BOWL_MAKERS, bowlLabel } from './bowls'
import { HEAT_CATEGORIES } from './heat'
import { brandSearchRank, flavorSearchRank, matchesFlavorQuery, normalizeSearch } from './search'
import {
  buildVoiceUsageStats, isClearWinner, matchVoiceStockScoped, parseVoiceRecordText,
  parseVoiceText, voiceCandidatesScore, type VoiceCandidate, type VoiceUsageStats,
} from './voice'
import {
  BULK_AI_PROMPT, matchCatalog, parseBulkText, repairFlavorNames, summarizeFlavorNameRepairs,
} from './bulkImport'
import { demoState } from './demo'
import { exportJson, exportSessionsCsv, exportStockCsv, parseBackupJson } from './backup'
import {
  fetchStatsEvents, insertStatsEvents, loadRemoteState, saveRemoteState,
  supabase, supabaseConfigured, type StatsEvent,
} from './supabase'

type Tab = 'stock' | 'record' | 'shopping' | 'settings'
type StockView = 'list' | 'shelf'
type StockSort = 'brand' | 'leaf' | 'remaining' | 'recent' | 'manual'
type StockLeaf = '' | Leaf
type SessionSort = 'new' | 'starDesc' | 'starAsc' | 'old'

const LS_KEY = 'flavor-log-state-v1'
const LS_PREF = 'flavor-log-prefs-v1'
// ローカルキャッシュ（LS_KEY）がどのアカウントのものかを示す。
// アカウント切り替え時に別人のキャッシュを表示・保存しないための印。
const LS_OWNER = 'flavor-log-state-owner-v1'
// ローカルキャッシュに未保存（リモート未反映）の編集があるアカウント。
// 再読み込み時に古いリモートで上書きして編集を消さないための印。
const LS_DIRTY = 'flavor-log-state-dirty-v1'
// 複数アカウント切り替え用に端末内へ保存するログイン状態。
// パスワードは保存せず、Supabase のセッション（トークン）だけを持つ。
const LS_ACCOUNTS = 'flavor-log-accounts-v1'

function loadLocal(): AppState | null {
  try {
    const raw = localStorage.getItem(LS_KEY)
    return raw ? (JSON.parse(raw) as AppState) : null
  } catch { return null }
}

interface SavedAccount {
  userId: string
  email: string
  accessToken: string
  refreshToken: string
  updatedAt: number
}

// Supabase のセッションから、保存に必要な分だけを取り出す
interface AuthSessionLike {
  access_token: string
  refresh_token: string
  user: { id: string; email?: string | null }
}

function loadSavedAccounts(): SavedAccount[] {
  try {
    const raw = localStorage.getItem(LS_ACCOUNTS)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((a): a is SavedAccount => {
      if (!a || typeof a !== 'object') return false
      const o = a as Record<string, unknown>
      return typeof o.userId === 'string' && typeof o.email === 'string'
        && typeof o.accessToken === 'string' && typeof o.refreshToken === 'string'
    })
  } catch { return [] }
}

function storeSavedAccounts(list: SavedAccount[]) {
  try { localStorage.setItem(LS_ACCOUNTS, JSON.stringify(list)) } catch { /* 保存できなくても続行 */ }
}

// 開封中容器から grams を引く（不足分は引けないので呼び出し側で確認）
function deductFrom(f: Flavor, grams: number): Flavor {
  let left = grams
  const containers = f.containers.map((c) => {
    if (!c.opened || left <= 0) return c
    const take = Math.min(c.remaining, left)
    left = round1(left - take)
    return { ...c, remaining: round1(c.remaining - take) }
  })
  return { ...f, containers, updatedAt: Date.now() }
}

function restoreTo(f: Flavor, grams: number): Flavor {
  // 戻し先は先頭の開封中容器ではなく、残量の多い容器（同量なら風袋あり）。
  // 空の風袋なし容器へ戻して中身と風袋を分けてしまわないため。
  // 全て空なら風袋のある容器へ戻す。
  const opened = f.containers.filter((c) => c.opened)
  const target = opened.reduce<typeof opened[number] | undefined>((best, c) => {
    if (!best || c.remaining > best.remaining) return c
    if (c.remaining === best.remaining && c.tareGrams != null && best.tareGrams == null) {
      return c
    }
    return best
  }, undefined)
  if (!target) {
    if (grams <= 0) return f
    return {
      ...f, updatedAt: Date.now(),
      containers: [...f.containers, { id: uid(), gramsEach: Math.max(grams, 50), remaining: grams, opened: true }],
    }
  }
  const containers = f.containers.map((c) =>
    c.id === target.id ? { ...c, remaining: round1(c.remaining + grams) } : c)
  return { ...f, containers, updatedAt: Date.now() }
}

// 未開封を1箱開ける。風袋登録用に用意した残量0の開封中容器がある場合は、
// 未開封箱を別容器として増やさず、その空容器へ中身を入れる。
// 風袋なしの空容器しかない場合も、同じく空容器を再利用する。
// replace=true のときは、開けた分以外の開封中残量を0にする（従来の「入れ替える」）。
function openUnopenedBox(f: Flavor, gramsEach?: number, replace = false): Flavor {
  const boxIndex = f.containers.findIndex((c) =>
    !c.opened && (gramsEach == null || c.gramsEach === gramsEach))
  if (boxIndex === -1) return f
  const box = f.containers[boxIndex]
  const emptyContainer =
    f.containers.find((c) => c.opened && c.remaining <= 0 && c.tareGrams != null) ??
    f.containers.find((c) => c.opened && c.remaining <= 0)
  // 「入れ替える」で空容器が無い場合は、捨てる側の容器の風袋を
  // 新しく開けた箱へ引き継ぐ（同じタッパーへ移す想定）。
  // 引き継いだ元の容器行は消し、風袋と中身が分かれないようにする。
  const tareSource = replace && !emptyContainer
    ? f.containers.find((c) => c.opened && c.tareGrams != null)
    : undefined

  const containers = f.containers.flatMap((c, i) => {
    if (tareSource && c.id === tareSource.id) return []
    if (i === boxIndex) {
      // 空容器へ移す場合は未開封箱の行自体を消し、総量を二重に数えない。
      return emptyContainer
        ? []
        : [{
            ...c, opened: true, remaining: c.gramsEach,
            ...(tareSource ? { tareGrams: tareSource.tareGrams } : {}),
          }]
    }
    if (emptyContainer && c.id === emptyContainer.id) {
      return [{
        ...c,
        gramsEach: box.gramsEach,
        remaining: box.gramsEach,
        opened: true,
      }]
    }
    if (replace && c.opened) return [{ ...c, remaining: 0 }]
    return [c]
  })
  return { ...f, containers, updatedAt: Date.now() }
}

// 旧不具合で「残量のある風袋なし容器」と「残量0・風袋あり容器」に
// 分かれてしまった状態。開封中容器がこの2つだけのときだけ安全にまとめられる。
function splitTareContainers(f: Flavor) {
  const opened = f.containers.filter((c) => c.opened)
  if (opened.length !== 2) return null
  const emptyTare = opened.find((c) => c.remaining <= 0 && c.tareGrams != null)
  const filledNoTare = opened.find((c) => c.remaining > 0 && c.tareGrams == null)
  return emptyTare && filledNoTare ? { emptyTare, filledNoTare } : null
}

// 分かれた容器を1つにまとめる。残量・未開封・記録は変えず、
// 残量のある容器へ風袋を引き継いで、空容器の行だけを消す。
function mergeSplitTareContainer(f: Flavor): Flavor {
  const split = splitTareContainers(f)
  if (!split) return f
  return {
    ...f,
    updatedAt: Date.now(),
    containers: f.containers.flatMap((c) => {
      if (c.id === split.emptyTare.id) return []
      if (c.id === split.filledNoTare.id) {
        return [{ ...c, tareGrams: split.emptyTare.tareGrams }]
      }
      return [c]
    }),
  }
}

// 使い切り終了後も次回使えるよう、風袋を登録した容器だけは
// 残量0の空容器として残す。風袋未登録の容器は従来通り終了時に消す。
function retainedTareContainers(f: Flavor): Flavor['containers'] {
  return f.containers
    .filter((c) => c.opened && c.tareGrams != null && c.tareGrams > 0)
    .map((c) => c.remaining === 0 ? c : { ...c, remaining: 0 })
}

// 再登録・購入済み登録で入ってきた容器を既存フレーバーへ合流させる。
// 開封中の中身は、使い切り終了後に残した風袋付き空容器へ入れ、
// 風袋と中身が別容器に分かれないようにする。
function mergeRegisteredFlavor(
  existing: Flavor,
  data: Pick<Flavor, 'brand' | 'name' | 'leaf' | 'containers'>,
): Flavor {
  let containers = [...existing.containers]
  for (const incoming of data.containers) {
    const emptyTare = incoming.opened &&
      (incoming.remaining > 0 || incoming.tareGrams != null)
      ? containers.find((c) =>
          c.opened && c.remaining <= 0 && c.tareGrams != null && c.tareGrams > 0)
      : undefined
    if (emptyTare && incoming.remaining > 0) {
      containers = containers.map((c) => c.id === emptyTare.id
        ? {
            ...c,
            gramsEach: incoming.gramsEach,
            remaining: incoming.remaining,
            // 登録時に風袋も入力されていたら、その値を正として更新する
            ...(incoming.tareGrams != null ? { tareGrams: incoming.tareGrams } : {}),
          }
        : c)
    } else if (emptyTare && incoming.tareGrams != null) {
      // 中身なしで風袋だけ再登録された場合は、既存の空容器を更新する
      containers = containers.map((c) => c.id === emptyTare.id
        ? { ...c, tareGrams: incoming.tareGrams }
        : c)
    } else {
      containers = [...containers, incoming]
    }
  }
  // 明示的に再登録されたものは、残量・未開封がまだ0でも棚へ戻す
  // （新規登録で残量0のフレーバーが棚に出るのと同じ扱い）。
  return {
    ...existing,
    brand: data.brand,
    name: data.name,
    leaf: data.leaf,
    containers,
    finished: false,
    finishWhenEmpty: undefined,
    updatedAt: Date.now(),
  }
}

// 状態の整合を取る共通処理。どの操作（記録・残量変更・音声・取り込み等）で
// 残量が変わっても、使い切り終了予定の扱いがぶれないようにする。
// - 使い切り予定で総量（開封中＋未開封）が0になったら終了済みにする
//   （finished=trueで在庫一覧・棚からは消える。風袋付き容器だけは
//    次回再登録・開封時に使えるよう残量0の空容器として残す）
// - 終了済みでも在庫が戻ったら（記録削除で戻る等）終了を取り消す
// - 購入予定に入っているフレーバーは買い足す意思表示なので、使い切り予定を外す
// - 終了済みフレーバーの購入予定は残さない
function normalizeState(s: AppState): AppState {
  const plannedIds = new Set(s.plans.map((p) => p.flavorId).filter(Boolean))
  const flavors = s.flavors.map((f) => {
    const total = totalGrams(f)
    if (f.finishWhenEmpty && total <= 0) {
      return {
        ...f, finished: true, finishWhenEmpty: undefined,
        containers: retainedTareContainers(f),
      }
    }
    if (f.finished && total <= 0) {
      const containers = retainedTareContainers(f)
      const unchanged = !f.finishWhenEmpty &&
        containers.length === f.containers.length &&
        containers.every((c, i) => c === f.containers[i])
      return unchanged
        ? f
        : { ...f, finishWhenEmpty: undefined, containers }
    }
    if (f.finished && total > 0) {
      return { ...f, finished: false }
    }
    if (f.finishWhenEmpty && plannedIds.has(f.id)) {
      return { ...f, finishWhenEmpty: undefined }
    }
    return f
  })
  const finishedIds = new Set(flavors.filter((f) => f.finished).map((f) => f.id))
  const flavorIds = new Set(flavors.map((f) => f.id))
  // 終了済み・削除済みフレーバーの購入予定は残さない
  // （残ると「購入済み」で在庫がどこにも足されず予定だけ消える）
  const plans = s.plans.filter((p) =>
    !p.flavorId || (flavorIds.has(p.flavorId) && !finishedIds.has(p.flavorId)))
  return flavors === s.flavors && plans.length === s.plans.length
    ? s
    : { ...s, flavors, plans }
}

const Tupper = memo(function Tupper({ flavor, capacity, low }: { flavor: Flavor; capacity: number; low: boolean }) {
  const remaining = openedRemaining(flavor)
  const ratio = Math.max(0, Math.min(1, remaining / Math.max(capacity, 1)))
  const lid = brandColor(flavor.brand)
  const unopened = unopenedBoxes(flavor).length
  return (
    <div className={low ? 'tupper low' : 'tupper'}>
      <div className="tupper-lid" style={{ background: `linear-gradient(180deg, ${lid} 0%, ${lid} 55%, rgba(0,0,0,.28) 130%)` }}>
        <span className="tupper-abbr">{brandAbbr(flavor.brand)}</span>
      </div>
      <div className="tupper-body">
        <div
          className={`tupper-fill ${flavor.leaf}`}
          style={{ height: `calc((100% - 6px) * ${ratio})` }}
        />
        <div className="tupper-gloss" />
        <div className="tupper-label">
          <div className="tupper-brand">{flavor.brand}</div>
          <div className="tupper-name">{flavor.name}</div>
        </div>
        <div className="tupper-grams">{remaining}<span>g</span></div>
        {unopened > 0 && <div className="tupper-badge">未開封{unopened}</div>}
        {low && <div className="tupper-low">残り少</div>}
        {flavor.finishWhenEmpty && <div className="tupper-finish">使い切り予定</div>}
      </div>
    </div>
  )
})

const TAB_ICONS: Record<Tab, React.ReactNode> = {
  stock: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8.5h16M5.5 8.5v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9" />
      <rect x="3" y="4.5" width="18" height="4" rx="1.6" />
      <path d="M5.5 15.5c2-1.2 4 .8 6.5 0s4.5.6 6.5-.4" />
    </svg>
  ),
  record: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3.5h12a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6z" />
      <path d="M6 3.5v17M9.5 8.5h6M9.5 12.5h6" />
    </svg>
  ),
  shopping: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 8h14l-1.2 11a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8Z" />
      <path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
    </svg>
  ),
}

function EmptyCard({ title, text, actionLabel, onAction }: {
  title: string; text: string; actionLabel?: string; onAction?: () => void
}) {
  return (
    <div className="empty-card">
      <div className="empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 8.5h16M5.5 8.5v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9" />
          <rect x="3" y="4.5" width="18" height="4" rx="1.6" />
        </svg>
      </div>
      <p className="empty-title">{title}</p>
      <p className="empty-text">{text}</p>
      {actionLabel && onAction && (
        <button className="primary-btn small empty-action" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  )
}

// シート表示中は背景ページをスクロールさせない（シート内だけスクロールさせる）。
// シートが入れ子になることがあるため、開いている数を数えて最後の1枚で解除する。
let sheetScrollLockCount = 0
let sheetScrollLockRestore: (() => void) | null = null

function lockBackgroundScroll() {
  sheetScrollLockCount += 1
  if (sheetScrollLockCount > 1) return
  const html = document.documentElement
  const body = document.body
  const prev = {
    htmlOverflow: html.style.overflow,
    htmlOverscroll: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyOverscroll: body.style.overscrollBehavior,
    bodyPaddingRight: body.style.paddingRight,
  }
  // スクロールバーが消える分だけ右に余白を足して、背景の横ずれを防ぐ（PC）
  const scrollbarWidth = window.innerWidth - html.clientWidth
  html.style.overflow = 'hidden'
  html.style.overscrollBehavior = 'none'
  body.style.overflow = 'hidden'
  body.style.overscrollBehavior = 'none'
  if (scrollbarWidth > 0) {
    const current = parseFloat(getComputedStyle(body).paddingRight) || 0
    body.style.paddingRight = `${current + scrollbarWidth}px`
  }
  sheetScrollLockRestore = () => {
    html.style.overflow = prev.htmlOverflow
    html.style.overscrollBehavior = prev.htmlOverscroll
    body.style.overflow = prev.bodyOverflow
    body.style.overscrollBehavior = prev.bodyOverscroll
    body.style.paddingRight = prev.bodyPaddingRight
  }
}

function unlockBackgroundScroll() {
  sheetScrollLockCount = Math.max(0, sheetScrollLockCount - 1)
  if (sheetScrollLockCount > 0) return
  sheetScrollLockRestore?.()
  sheetScrollLockRestore = null
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  // スマホでキーボードが出ても、シートがキーボードの上に収まるように
  // visualViewport（実際に見えている範囲）に合わせて高さを調整する。
  // ただし見えている範囲がウィンドウより縮んでいる時（キーボード表示など）だけ
  // 適用する。PCでページをスクロールした状態だと offsetTop の解釈次第で
  // backdrop 全体が下にずれ、シート下部が画面外に出てしまうため。
  const [viewport, setViewport] = useState<{ height: number; offsetTop: number } | null>(null)
  useEffect(() => {
    lockBackgroundScroll()
    return unlockBackgroundScroll
  }, [])
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      const innerHeight = window.innerHeight
      if (vv.height >= innerHeight - 2) {
        setViewport(null)
        return
      }
      const height = Math.min(vv.height, innerHeight)
      // backdrop の下端が画面下端より下に行かないように offsetTop を抑える
      const offsetTop = Math.min(Math.max(0, vv.offsetTop), Math.max(0, innerHeight - height))
      setViewport((prev) =>
        prev?.height === height && prev.offsetTop === offsetTop
          ? prev
          : { height, offsetTop })
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])
  const bodyRef = useRef<HTMLDivElement>(null)
  return (
    <div
      className="sheet-backdrop"
      onClick={onClose}
      // PCの広い画面ではシート（最大640px）の左右に背景部分が残る。
      // そこでホイールを回しても背景はロックされていて何も起きず
      // 「スクロールできない」ように見えるため、シート本文へ転送する。
      // 入れ子シートのホイールが外側のシートまで伝わらないよう止める。
      onWheel={(e) => {
        e.stopPropagation()
        const body = bodyRef.current
        if (body && !body.contains(e.target as Node)) {
          // タッチパッド二本指スクロールもホイールイベントとして来る。
          // 行単位・ページ単位で来る環境ではピクセルに換算する
          const delta = e.deltaMode === 1 ? e.deltaY * 16
            : e.deltaMode === 2 ? e.deltaY * body.clientHeight
            : e.deltaY
          body.scrollTop += delta
        }
      }}
      style={viewport ? { height: viewport.height, transform: `translateY(${viewport.offsetTop}px)` } : undefined}
    >
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="閉じる">✕</button>
        </div>
        <div className="sheet-body" ref={bodyRef}>
          {children}
        </div>
      </div>
    </div>
  )
}

function Stars({ value, onChange }: { value: number; onChange?: (n: number) => void }) {
  return (
    <div className="stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n} type="button" disabled={!onChange}
          className={n <= value ? 'star on' : 'star'}
          onClick={() => onChange?.(value === n ? 0 : n)}
          aria-label={`星${n}`}
        >★</button>
      ))}
    </div>
  )
}

// Supabase Auth のエラーを日本語に変換する
function authErrorJa(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('invalid login credentials')) {
    return 'メールアドレスかパスワードが違います。未登録の場合は「新規登録」から登録してください。'
  }
  if (m.includes('email not confirmed')) {
    return 'メール確認が済んでいません。確認メールのリンクを開いてからログインしてください。'
  }
  if (m.includes('already registered') || m.includes('already exists')) {
    return 'このメールアドレスは既に登録済みです。「ログイン」から入ってください。'
  }
  if (m.includes('password') && (m.includes('at least') || m.includes('weak') || m.includes('short'))) {
    return 'パスワードは6文字以上にしてください。'
  }
  if (m.includes('invalid email') || m.includes('unable to validate email')) {
    return 'メールアドレスの形式を確認してください。'
  }
  if (m.includes('rate limit') || m.includes('too many')) {
    return '試行回数が多すぎます。少し待ってからもう一度お試しください。'
  }
  if (m.includes('signups not allowed') || m.includes('signup is disabled')) {
    return '現在、新規登録は受け付けていません。'
  }
  if (m.includes('same password') || m.includes('different from the old')) {
    return '今までと違うパスワードにしてください。'
  }
  return 'うまくいきませんでした。通信を確認して、もう一度お試しください。'
}

// 表示/非表示切替付きパスワード入力欄
function PasswordField({ value, onChange, autoComplete, placeholder, onEnter }: {
  value: string
  onChange: (v: string) => void
  autoComplete: string
  placeholder: string
  onEnter?: () => void
}) {
  const [show, setShow] = useState(false)
  return (
    <div className="password-field">
      <input
        className="text-input" type={show ? 'text' : 'password'}
        autoComplete={autoComplete} placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.() }}
      />
      <button type="button" className="password-toggle"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? 'パスワードを隠す' : 'パスワードを表示'}>
        {show ? '隠す' : '表示'}
      </button>
    </div>
  )
}

export default function App() {
  const [state, setState] = useState<AppState>(() => normalizeState(loadLocal() ?? emptyState()))
  const [tab, setTab] = useState<Tab>('stock')
  const [detailId, setDetailId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(loadSavedAccounts)
  // アカウント切り替え・追加ログイン・ログアウトの最中は画面を覆って
  // 編集できないようにする（切り替え途中の編集が別アカウントへ混ざらないため）
  const [accountBusy, setAccountBusy] = useState(false)
  const [authReady, setAuthReady] = useState(!supabaseConfigured)
  const [demoMode, setDemoMode] = useState(
    () => { try { return localStorage.getItem(LS_OWNER) === 'demo' } catch { return false } },
  )
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset'>('login')
  // 再設定メールのリンクから戻ってきたとき（PASSWORD_RECOVERY）に表示する画面
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [newPassword2, setNewPassword2] = useState('')
  const [loginMsg, setLoginMsg] = useState('')
  const [loginError, setLoginError] = useState(false)
  const [loginBusy, setLoginBusy] = useState(false)
  const loadedForRef = useRef<string | null>(null)
  // 初回リモート読み込みが終わったユーザー。終わる前に編集されたら
  // リモートの古い状態で上書きせず、編集後の状態を保存する
  const remoteLoadedForRef = useRef<string | null>(null)
  const editedBeforeLoadRef = useRef(false)
  const saveTimer = useRef<number | undefined>(undefined)
  // 保存リビジョン（単調増加）。古い保存のリトライが新しい状態を
  // 上書きしないよう、保存ごとに新しい番号を振る。
  const revRef = useRef(0)
  // 保存は1件ずつ直列に送る。送信中に来た新しい状態は最新だけ保持する。
  const savingRef = useRef(false)
  const pendingSaveRef = useRef<{ userId: string; state: AppState; rev: number } | null>(null)
  // リモートへ未保存の変更があるか。切り替え前に保存し切るために使う
  const dirtyRef = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const userIdRef = useRef<string | null>(null)
  const userEmailRef = useRef<string | null>(null)
  const demoModeRef = useRef(demoMode)
  const savedAccountsRef = useRef(savedAccounts)
  const accountBusyRef = useRef(false)
  // 認証状態として最後に処理したユーザー。undefined は起動直後（未処理）
  const currentUidRef = useRef<string | null | undefined>(undefined)
  const loadPromiseRef = useRef<{ userId: string; promise: Promise<void> } | null>(null)

  const prefs = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(LS_PREF) ?? '{}') } catch { return {} }
  }, [])
  const [stockView, setStockView] = useState<StockView>(prefs.stockView ?? 'shelf')
  const [stockSort, setStockSort] = useState<StockSort>(prefs.stockSort ?? 'brand')
  const [stockBrand, setStockBrand] = useState<string>(prefs.stockBrand ?? '')
  const [stockLeaf, setStockLeaf] = useState<StockLeaf>(
    LEAF_ORDER.includes(prefs.stockLeaf) ? prefs.stockLeaf : '',
  )
  const [sessionSort, setSessionSort] = useState<SessionSort>(prefs.sessionSort ?? 'new')

  useEffect(() => {
    localStorage.setItem(LS_PREF, JSON.stringify({ stockView, stockSort, stockBrand, stockLeaf, sessionSort }))
  }, [stockView, stockSort, stockBrand, stockLeaf, sessionSort])

  // ---- 複数アカウント切り替え ----
  const updateSavedAccounts = (list: SavedAccount[]) => {
    savedAccountsRef.current = list
    setSavedAccounts(list)
    storeSavedAccounts(list)
  }

  // 現在のセッションを保存済み一覧へ反映する（トークン更新時も呼ばれるので、
  // 保存済みの refresh token が古くならない）
  const rememberSession = (session: AuthSessionLike | null | undefined) => {
    if (!session?.user?.id || !session.access_token || !session.refresh_token) return
    const entry: SavedAccount = {
      userId: session.user.id,
      email: session.user.email ?? '',
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      updatedAt: Date.now(),
    }
    const list = savedAccountsRef.current
    const idx = list.findIndex((a) => a.userId === entry.userId)
    if (idx === -1) {
      updateSavedAccounts([...list, entry])
    } else if (
      list[idx].accessToken !== entry.accessToken
      || list[idx].refreshToken !== entry.refreshToken
      || list[idx].email !== entry.email
    ) {
      updateSavedAccounts(list.map((a, i) => (i === idx ? entry : a)))
    }
  }

  const removeSavedAccount = (uidv: string) => {
    updateSavedAccounts(savedAccountsRef.current.filter((a) => a.userId !== uidv))
  }

  // アカウントが変わったら、前の人のデータを画面・キャッシュ・保存待ちから消す
  const resetStateForAccount = (uidv: string | null) => {
    window.clearTimeout(saveTimer.current)
    pendingSaveRef.current = null
    dirtyRef.current = false
    editedBeforeLoadRef.current = false
    loadedForRef.current = null
    remoteLoadedForRef.current = null
    loadPromiseRef.current = null
    revRef.current = 0
    setDetailId(null)
    setToast(null)
    const empty = emptyState()
    stateRef.current = empty
    setState(empty)
    try {
      localStorage.removeItem(LS_KEY)
      localStorage.removeItem(LS_DIRTY)
      if (uidv) localStorage.setItem(LS_OWNER, uidv)
      else localStorage.removeItem(LS_OWNER)
    } catch { /* 続行 */ }
  }

  // 指定ユーザーのリモートデータを読み込む（同じユーザーの二重読み込みは束ねる）
  const loadFor = (uidv: string): Promise<void> => {
    if (loadPromiseRef.current?.userId === uidv) return loadPromiseRef.current.promise
    if (remoteLoadedForRef.current === uidv) return Promise.resolve()
    loadedForRef.current = uidv
    const promise = (async () => {
      try {
        const remote = await loadRemoteState(uidv)
        if (currentUidRef.current !== uidv) return
        if (remote) {
          // 次の保存リビジョンがサーバー側より必ず大きくなるようにする
          revRef.current = Math.max(revRef.current, remote.rev)
          // 読み込み中に編集されていたら、その編集を優先して保存し直す
          if (!editedBeforeLoadRef.current) {
            const next = normalizeState({ ...emptyState(), ...remote.state })
            stateRef.current = next
            setState(next)
            try {
              localStorage.setItem(LS_KEY, JSON.stringify(next))
              localStorage.setItem(LS_OWNER, uidv)
            } catch { /* 続行 */ }
          }
        }
        // remote が無い（新規アカウント）場合は、リセット済みの空の状態のまま
      } catch { /* オフライン時はローカルで続行 */ }
      if (currentUidRef.current !== uidv) return
      remoteLoadedForRef.current = uidv
      if (editedBeforeLoadRef.current) {
        editedBeforeLoadRef.current = false
        persistRef.current(stateRef.current)
      }
    })()
    loadPromiseRef.current = { userId: uidv, promise }
    void promise.finally(() => {
      if (loadPromiseRef.current?.promise === promise) loadPromiseRef.current = null
    })
    return promise
  }

  // 認証セッションの変化を処理する。ユーザーが変わったら状態をリセットして
  // 読み直し、同じユーザーのトークン更新では保存済み一覧の更新だけ行う。
  const handleAuthSession = (
    session: AuthSessionLike | null | undefined,
  ): Promise<void> | null => {
    const uidv = session?.user?.id ?? null
    if (session) rememberSession(session)
    const prev = currentUidRef.current
    userIdRef.current = uidv
    userEmailRef.current = session?.user?.email ?? null
    setUserId(uidv)
    setUserEmail(session?.user?.email ?? null)
    if (prev === uidv) {
      return uidv && loadPromiseRef.current?.userId === uidv
        ? loadPromiseRef.current.promise
        : null
    }
    currentUidRef.current = uidv
    if (uidv) {
      if (demoModeRef.current) {
        // デモ中にログイン／切り替えしたらデモを終了してそのアカウントへ
        demoModeRef.current = false
        setDemoMode(false)
        resetStateForAccount(uidv)
      } else if (prev === undefined) {
        // 起動直後: キャッシュがこのアカウントのもの（または旧版で所有者不明）
        // なら先に表示してよい。別アカウントのキャッシュなら消す
        let owner: string | null = null
        try { owner = localStorage.getItem(LS_OWNER) } catch { /* 続行 */ }
        if (owner === uidv || owner === null) {
          let dirtyOwner: string | null = null
          try {
            localStorage.setItem(LS_OWNER, uidv)
            dirtyOwner = localStorage.getItem(LS_DIRTY)
          } catch { /* 続行 */ }
          loadedForRef.current = null
          remoteLoadedForRef.current = null
          // 前回保存し切れなかった編集がローカルにある場合は、
          // 古いリモートで上書きせず、ローカルを保存し直す
          editedBeforeLoadRef.current = dirtyOwner === uidv
          dirtyRef.current = dirtyOwner === uidv
        } else {
          resetStateForAccount(uidv)
        }
      } else {
        // ログイン・切り替えでユーザーが変わった
        resetStateForAccount(uidv)
      }
      return loadFor(uidv)
    }
    // ログアウト・セッション失効。デモ中はデモデータを残す
    if (!demoModeRef.current) {
      if (prev === undefined) {
        // 起動直後に未ログイン: 別アカウントのキャッシュだけ消す
        // （所有者不明の旧キャッシュはログイン画面の裏に隠れたままにする）
        let owner: string | null = null
        try { owner = localStorage.getItem(LS_OWNER) } catch { /* 続行 */ }
        if (owner && owner !== 'demo') resetStateForAccount(null)
      } else {
        resetStateForAccount(null)
      }
    }
    return null
  }

  // Supabase 認証
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(async ({ data }) => {
      const loadPromise = handleAuthSession(data.session)
      // ローカルにデータがある場合は先に表示し、リモート取得は裏で行う
      // （起動が通信待ちで止まらないように）。空のときだけ取得を待つ
      if (data.session && stateRef.current.flavors.length === 0 && loadPromise) {
        await loadPromise
      }
      setAuthReady(true)
    }).catch(() => setAuthReady(true))
    // 再設定リンク（#...type=recovery）で開かれた場合も拾う
    if (window.location.hash.includes('type=recovery')) setRecoveryMode(true)
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true)
      handleAuthSession(session)
    })
    return () => sub.subscription.unsubscribe()
    // handleAuthSession は ref と setState だけを使うため初回分でよい
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // リモート保存。失敗したら指数バックオフで最大4回まで自動リトライする。
  // リトライ中に新しい状態が来たら古い方は捨てて最新だけ送るので、
  // 記録＋在庫減算のような一体の更新が二重に反映されることはない。
  // 戻り値: 'ok' 保存できた / 'superseded' 新しい保存に譲った / 'failed' 失敗
  const flushSave = async (): Promise<'ok' | 'superseded' | 'failed'> => {
    if (savingRef.current) return 'superseded'
    const job = pendingSaveRef.current
    if (!job) return 'ok'
    pendingSaveRef.current = null
    savingRef.current = true
    let result: 'ok' | 'superseded' | 'failed' = 'ok'
    let delay = 1000
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await saveRemoteState(job.userId, job.state, job.rev)
        result = 'ok'
        break
      } catch {
        // 新しい状態が待っているなら、この古い保存はもう送らない
        if (pendingSaveRef.current) { result = 'superseded'; break }
        if (attempt === 3) {
          result = 'failed'
          // 後で再送できるよう保存待ちに戻す（切り替え時はこれを見て中止する）
          pendingSaveRef.current = job
          setToast({ msg: '保存に失敗しました（通信を確認してください）。データはこの端末に残っています' })
          break
        }
        await new Promise((r) => window.setTimeout(r, delay))
        delay *= 2
        if (pendingSaveRef.current) { result = 'superseded'; break }
      }
    }
    savingRef.current = false
    if (result === 'ok' && !pendingSaveRef.current) {
      dirtyRef.current = false
      try {
        if (localStorage.getItem(LS_DIRTY) === job.userId) {
          localStorage.removeItem(LS_DIRTY)
        }
      } catch { /* 続行 */ }
    }
    if (result !== 'failed' && pendingSaveRef.current) void flushSave()
    return result
  }

  // アカウント切り替え前に、未保存の変更を保存し切る。
  // 保存できなければ false を返し、呼び出し側は切り替えを中止する
  // （未保存データが別アカウントへ混ざったり、消えたりしないため）。
  const ensureSavedBeforeAccountChange = async (): Promise<boolean> => {
    if (!supabase || demoModeRef.current || !userIdRef.current) return true
    const uidv = userIdRef.current
    if (loadPromiseRef.current?.userId === uidv) await loadPromiseRef.current.promise
    if (userIdRef.current !== uidv) return false
    window.clearTimeout(saveTimer.current)
    if (dirtyRef.current && !pendingSaveRef.current && !savingRef.current
      && remoteLoadedForRef.current === uidv) {
      persistRef.current(stateRef.current)
      window.clearTimeout(saveTimer.current)
    }
    let guard = 0
    while ((pendingSaveRef.current || savingRef.current) && guard < 10) {
      guard += 1
      if (savingRef.current) {
        await new Promise((r) => window.setTimeout(r, 80))
        continue
      }
      const result = await flushSave()
      if (result === 'failed') return false
    }
    return !pendingSaveRef.current && !savingRef.current
  }

  const persist = (next: AppState) => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next))
      if (demoModeRef.current) localStorage.setItem(LS_OWNER, 'demo')
      else if (userIdRef.current) localStorage.setItem(LS_OWNER, userIdRef.current)
    } catch { /* 続行 */ }
    const uidv = userIdRef.current
    // 初回リモート読み込み前は保存しない（読み込み完了後にまとめて送る）
    if (supabase && uidv && !demoModeRef.current && remoteLoadedForRef.current !== uidv) {
      editedBeforeLoadRef.current = true
      dirtyRef.current = true
      try { localStorage.setItem(LS_DIRTY, uidv) } catch { /* 続行 */ }
      return
    }
    if (supabase && uidv && !demoModeRef.current) {
      dirtyRef.current = true
      try { localStorage.setItem(LS_DIRTY, uidv) } catch { /* 続行 */ }
      revRef.current = Math.max(revRef.current + 1, Date.now())
      pendingSaveRef.current = { userId: uidv, state: next, rev: revRef.current }
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => { void flushSave() }, 600)
    }
  }

  const persistRef = useRef(persist)
  persistRef.current = persist

  const update = (fn: (s: AppState) => AppState, toastMsg?: string, undoable = false) => {
    // アカウント切り替え中は編集を受け付けない（別アカウントへ混ざるのを防ぐ）
    if (accountBusyRef.current) return
    const prev = stateRef.current
    let next = normalizeState(fn(prev))
    // 使い切り予定が残量0で終了になったら、履歴とトーストで分かるようにする
    const newlyFinished = next.flavors.filter((f) =>
      f.finished && !prev.flavors.find((p) => p.id === f.id)?.finished)
    if (newlyFinished.length > 0) {
      next = {
        ...next,
        history: [
          ...next.history,
          ...newlyFinished.map((f) => ({
            id: uid(), flavorId: f.id, at: Date.now(), delta: 0, reason: '使い切り終了',
          })),
        ],
      }
    }
    stateRef.current = next
    setState(next)
    persist(next)
    const finishedNote = newlyFinished.length > 0
      ? `${newlyFinished.map((f) => f.name).join('、')}は使い切り終了しました`
      : ''
    const msg = toastMsg && finishedNote
      ? `${toastMsg}（${finishedNote}）`
      : toastMsg || finishedNote
    if (msg) {
      setToast({
        msg,
        undo: undoable ? () => {
          if (accountBusyRef.current) return
          stateRef.current = prev; setState(prev); persist(prev); setToast(null)
        } : undefined,
      })
      window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 6000)
    }
  }

  const startDemo = () => {
    const d = demoState()
    demoModeRef.current = true
    setDemoMode(true)
    stateRef.current = d
    setState(d)
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(d))
      localStorage.setItem(LS_OWNER, 'demo')
      localStorage.removeItem(LS_DIRTY)
    } catch { /* 続行 */ }
  }

  // デモを終了してログイン画面へ戻る。デモデータは端末内のみなので消して問題ない
  const exitDemo = () => {
    demoModeRef.current = false
    setDemoMode(false)
    const empty = emptyState()
    stateRef.current = empty
    setState(empty)
    try {
      localStorage.removeItem(LS_KEY)
      localStorage.removeItem(LS_OWNER)
      localStorage.removeItem(LS_DIRTY)
    } catch { /* 続行 */ }
  }

  const setAccountBusyBoth = (busy: boolean) => {
    accountBusyRef.current = busy
    setAccountBusy(busy)
  }

  // 切り替え・追加ログインに失敗したとき、元のアカウントのセッションが
  // 消えていたら復元する（保存済みトークンを使う）
  const restoreSessionIfNeeded = async (prev: AuthSessionLike | null) => {
    if (!supabase || !prev) return
    try {
      const { data } = await supabase.auth.getSession()
      if (data.session?.user.id === prev.user.id) {
        handleAuthSession(data.session)
        return
      }
      const { data: restored, error } = await supabase.auth.setSession({
        access_token: prev.access_token,
        refresh_token: prev.refresh_token,
      })
      if (!error && restored.session) {
        const loadPromise = handleAuthSession(restored.session)
        if (loadPromise) await loadPromise
      }
    } catch { /* 復元できなければログイン画面から入り直してもらう */ }
  }

  const captureCurrentSession = async (): Promise<AuthSessionLike | null> => {
    if (!supabase) return null
    try {
      const { data } = await supabase.auth.getSession()
      if (data.session) rememberSession(data.session)
      return data.session
    } catch { return null }
  }

  // 保存済みアカウントへ切り替える。成功したら null、失敗したら理由を返す
  const switchAccount = async (target: SavedAccount): Promise<string | null> => {
    if (!supabase || accountBusyRef.current) return '処理中です。少し待ってください。'
    if (target.userId === userIdRef.current && !demoModeRef.current) return null
    setAccountBusyBoth(true)
    try {
      if (!(await ensureSavedBeforeAccountChange())) {
        return '未保存の変更を保存できなかったため、切り替えを中止しました。通信を確認して、もう一度お試しください。'
      }
      const prevSession = await captureCurrentSession()
      // 保存済み一覧の最新トークンを使う（表示中の古いコピーではない）
      const latest = savedAccountsRef.current.find((a) => a.userId === target.userId) ?? target
      const { data, error } = await supabase.auth.setSession({
        access_token: latest.accessToken,
        refresh_token: latest.refreshToken,
      })
      if (error || !data.session || data.session.user.id !== target.userId) {
        await restoreSessionIfNeeded(prevSession)
        return 'このアカウントのログイン状態が切れているようです。「別のアカウントでログイン」から、メールアドレスとパスワードで入り直してください。'
      }
      const loadPromise = handleAuthSession(data.session)
      if (loadPromise) await loadPromise
      setToast({ msg: `${data.session.user.email ?? latest.email} に切り替えました` })
      return null
    } catch {
      return '切り替えに失敗しました。通信を確認して、もう一度お試しください。'
    } finally {
      setAccountBusyBoth(false)
    }
  }

  // 別のアカウントでログイン（または新規登録）して、そのアカウントへ切り替える。
  // 成功したら一覧に保存される。失敗したら理由を返す（成功メッセージは msg で返す）
  const addAccount = async (
    rawEmail: string, pw: string, mode: 'login' | 'signup',
  ): Promise<{ error: string | null; msg?: string }> => {
    if (!supabase || accountBusyRef.current) return { error: '処理中です。少し待ってください。' }
    const targetEmail = rawEmail.trim()
    if (!targetEmail || pw.length < 6) {
      return { error: 'メールアドレスとパスワード（6文字以上）を入力してください。' }
    }
    if (mode === 'login' && userEmailRef.current
      && targetEmail.toLowerCase() === userEmailRef.current.toLowerCase()
      && !demoModeRef.current) {
      return { error: '現在ログイン中のアカウントです。' }
    }
    setAccountBusyBoth(true)
    try {
      if (!(await ensureSavedBeforeAccountChange())) {
        return { error: '未保存の変更を保存できなかったため、中止しました。通信を確認して、もう一度お試しください。' }
      }
      const prevSession = await captureCurrentSession()
      const { data, error } = mode === 'login'
        ? await supabase.auth.signInWithPassword({ email: targetEmail, password: pw })
        : await supabase.auth.signUp({ email: targetEmail, password: pw })
      if (error) {
        await restoreSessionIfNeeded(prevSession)
        return { error: authErrorJa(error.message) }
      }
      if (data.session) {
        const loadPromise = handleAuthSession(data.session)
        if (loadPromise) await loadPromise
        setToast({ msg: `${data.session.user.email ?? targetEmail} に切り替えました` })
        return { error: null, msg: 'アカウントを追加して切り替えました。' }
      }
      // セッションが無い＝メール確認が必要（新規登録時）
      await restoreSessionIfNeeded(prevSession)
      if (data.user && (data.user.identities?.length ?? 0) === 0) {
        return { error: 'このメールアドレスは既に登録済みです。「ログイン」で追加してください。' }
      }
      return {
        error: null,
        msg: `${targetEmail} に確認メールを送りました。メール内のリンクを開いてから、「ログイン」で追加してください。`,
      }
    } catch {
      return { error: 'うまくいきませんでした。通信を確認して、もう一度お試しください。' }
    } finally {
      setAccountBusyBoth(false)
    }
  }

  // ログアウト。現在のアカウントは保存済み一覧からも外し、
  // 他の保存済みアカウントはログイン画面から切り替えられるように残す
  const logoutAccount = async () => {
    if (!supabase || accountBusyRef.current) return
    setAccountBusyBoth(true)
    try {
      if (!(await ensureSavedBeforeAccountChange())) {
        setToast({ msg: '未保存の変更を保存できなかったため、ログアウトを中止しました。通信を確認してください' })
        return
      }
      const uidv = userIdRef.current
      await supabase.auth.signOut({ scope: 'local' })
      if (uidv) removeSavedAccount(uidv)
      handleAuthSession(null)
      setTab('stock')
      setDetailId(null)
    } catch {
      setToast({ msg: 'ログアウトに失敗しました。通信を確認してください' })
    } finally {
      setAccountBusyBoth(false)
    }
  }

  const submitAuth = async () => {
    if (!supabase || !email.trim() || loginBusy) return
    if (password.length < 6) {
      setLoginError(true)
      setLoginMsg('パスワードは6文字以上にしてください。')
      return
    }
    setLoginBusy(true)
    setLoginMsg('')
    if (authMode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(), password,
      })
      setLoginBusy(false)
      if (error) {
        setLoginError(true)
        setLoginMsg(authErrorJa(error.message))
      }
      // 成功時は onAuthStateChange でログイン状態になり、データが読み込まれる
    } else {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(), password,
      })
      setLoginBusy(false)
      if (error) {
        setLoginError(true)
        setLoginMsg(authErrorJa(error.message))
      } else if (data.session) {
        // メール確認が無効な場合はそのままログイン状態になる
      } else if (data.user && (data.user.identities?.length ?? 0) === 0) {
        setLoginError(true)
        setLoginMsg('このメールアドレスは既に登録済みです。「ログイン」から入ってください。以前メールリンクで使っていた方は、ログイン中のブラウザで設定タブからパスワードを設定してください。')
      } else {
        setLoginError(false)
        setLoginMsg(`${email.trim()} に確認メールを送りました。メール内のリンクを開いてから、「ログイン」してください。`)
      }
    }
  }

  // パスワード再設定メールを送る
  const submitReset = async () => {
    if (!supabase || !email.trim() || loginBusy) return
    setLoginBusy(true)
    setLoginMsg('')
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin,
    })
    setLoginBusy(false)
    if (error) {
      setLoginError(true)
      setLoginMsg(authErrorJa(error.message))
    } else {
      setLoginError(false)
      setLoginMsg(`${email.trim()} に再設定メールを送りました。メール内のリンクを開いて、新しいパスワードを設定してください。`)
    }
  }

  // 再設定リンクから戻ってきた後の新しいパスワード設定
  const submitNewPassword = async () => {
    if (!supabase || loginBusy) return
    if (newPassword.length < 6) {
      setLoginError(true)
      setLoginMsg('パスワードは6文字以上にしてください。')
      return
    }
    if (newPassword !== newPassword2) {
      setLoginError(true)
      setLoginMsg('パスワードが一致しません。もう一度入力してください。')
      return
    }
    setLoginBusy(true)
    setLoginMsg('')
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    setLoginBusy(false)
    if (error) {
      setLoginError(true)
      setLoginMsg(authErrorJa(error.message))
    } else {
      setRecoveryMode(false)
      setNewPassword('')
      setNewPassword2('')
      // URLに残った再設定用ハッシュを消す
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      setToast({ msg: 'パスワードを再設定しました' })
    }
  }

  const accountOverlay = accountBusy ? (
    <div className="account-overlay" role="status" aria-live="polite">
      <div className="account-overlay-card">アカウントを切り替えています…</div>
    </div>
  ) : null

  if (!authReady) return <div className="center-page">読み込んでいます…</div>

  // パスワード再設定（メールのリンクから戻ってきたとき）
  if (supabaseConfigured && recoveryMode) {
    return (
      <div className="center-page">
        <h1>フレーバーログ・在庫管理</h1>
        <p>新しいパスワード（6文字以上）を設定してください。</p>
        <PasswordField
          value={newPassword} onChange={setNewPassword}
          autoComplete="new-password"
          placeholder="新しいパスワード（6文字以上）"
        />
        <PasswordField
          value={newPassword2} onChange={setNewPassword2}
          autoComplete="new-password"
          placeholder="新しいパスワード（確認）"
          onEnter={() => void submitNewPassword()}
        />
        <button className="primary-btn" onClick={() => void submitNewPassword()}
          disabled={newPassword.length < 6 || !newPassword2 || loginBusy}>
          {loginBusy ? '処理中…' : 'パスワードを設定する'}
        </button>
        {loginMsg && <p className={loginError ? 'login-error' : undefined}>{loginMsg}</p>}
        {accountOverlay}
      </div>
    )
  }

  // Supabase未設定: 案内 + デモ
  if (!supabaseConfigured && !demoMode && state.flavors.length === 0) {
    return (
      <div className="center-page">
        <h1>フレーバーログ・在庫管理</h1>
        <p>このWebアプリは Supabase（無料枠）に接続して、ユーザーごとにデータを保存します。</p>
        <p>まだ接続設定（VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY）が入っていません。設定手順は README を見てください。</p>
        <button className="primary-btn" onClick={startDemo}>デモデータで試す</button>
        <p className="muted">デモはこの端末の中だけに保存されます。</p>
      </div>
    )
  }

  // Supabase設定済み・未ログイン
  if (supabaseConfigured && !userId && !demoMode) {
    return (
      <div className="center-page">
        <h1>フレーバーログ・在庫管理</h1>
        <div className="seg">
          <button className={authMode === 'login' ? 'on' : ''}
            onClick={() => { setAuthMode('login'); setLoginMsg('') }}>ログイン</button>
          <button className={authMode === 'signup' ? 'on' : ''}
            onClick={() => { setAuthMode('signup'); setLoginMsg('') }}>新規登録</button>
        </div>
        <p>{authMode === 'login'
          ? 'メールアドレスとパスワードでログインしてください。'
          : authMode === 'signup'
            ? 'メールアドレスとパスワード（6文字以上）を決めて登録してください。'
            : '登録したメールアドレスを入力してください。再設定用のリンクを送ります。'}</p>
        <input
          className="text-input" type="email" inputMode="email" autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void (authMode === 'reset' ? submitReset() : submitAuth()) }}
        />
        {authMode !== 'reset' && (
          <PasswordField
            value={password} onChange={setPassword}
            autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
            placeholder="パスワード（6文字以上）"
            onEnter={() => void submitAuth()}
          />
        )}
        {authMode === 'reset' ? (
          <button className="primary-btn" onClick={() => void submitReset()}
            disabled={!email.trim() || loginBusy}>
            {loginBusy ? '処理中…' : '再設定メールを送る'}
          </button>
        ) : (
          <button className="primary-btn" onClick={() => void submitAuth()}
            disabled={!email.trim() || password.length < 6 || loginBusy}>
            {loginBusy ? '処理中…' : authMode === 'login' ? 'ログイン' : '登録する'}
          </button>
        )}
        {loginMsg && <p className={loginError ? 'login-error' : undefined}>{loginMsg}</p>}
        {authMode === 'login' && (
          <button className="ghost-btn"
            onClick={() => { setAuthMode('reset'); setLoginMsg('') }}>
            パスワードを忘れた方
          </button>
        )}
        {authMode === 'reset' && (
          <button className="ghost-btn"
            onClick={() => { setAuthMode('login'); setLoginMsg('') }}>
            ログインに戻る
          </button>
        )}
        <p className="muted">以前メールリンクで使っていた方は、ログイン中のブラウザで設定タブからパスワードを設定してください。</p>
        {savedAccounts.length > 0 && (
          <AccountSwitcher
            accounts={savedAccounts} currentUserId={userId} busy={accountBusy}
            showAddForm={false}
            onSwitch={switchAccount} onRemove={removeSavedAccount} onAdd={addAccount}
          />
        )}
        <button className="ghost-btn" onClick={startDemo}>ログインせずデモで試す</button>
        {accountOverlay}
      </div>
    )
  }

  const detail = detailId ? state.flavors.find((f) => f.id === detailId) : undefined

  return (
    <div className="app">
      <header className="app-head">
        <h1>フレーバーログ</h1>
        {demoMode && (
          <button className="demo-chip" onClick={exitDemo} title="デモを終了してログインへ">
            デモ ✕
          </button>
        )}
      </header>

      <main className="app-main">
        {detail ? (
          <FlavorDetail
            flavor={detail} state={state} update={update}
            canSendStats={Boolean(userId) && !demoMode}
            onBack={() => setDetailId(null)}
          />
        ) : tab === 'stock' ? (
          <StockTab
            state={state} update={update} view={stockView} setView={setStockView}
            sort={stockSort} setSort={setStockSort}
            brand={stockBrand} setBrand={setStockBrand} leaf={stockLeaf} setLeaf={setStockLeaf} onOpen={setDetailId}
          />
        ) : tab === 'record' ? (
          <RecordTab
            state={state} update={update} sort={sessionSort} setSort={setSessionSort}
            canSendStats={Boolean(userId) && !demoMode}
          />
        ) : tab === 'shopping' ? (
          <ShoppingTab state={state} update={update} onOpen={setDetailId} />
        ) : (
          <SettingsTab
            state={state} update={update} userId={userId} demoMode={demoMode}
            onExitDemo={exitDemo}
            savedAccounts={savedAccounts} accountBusy={accountBusy}
            onSwitchAccount={switchAccount} onRemoveAccount={removeSavedAccount}
            onAddAccount={addAccount} onLogout={logoutAccount}
          />
        )}
      </main>

      {toast && (
        <div className="toast">
          <span>{toast.msg}</span>
          {toast.undo && <button onClick={toast.undo}>元に戻す</button>}
        </div>
      )}

      <nav className="tabbar" aria-label="メイン">
        {([
          ['stock', '棚'], ['record', '記録'], ['shopping', '買い足し'], ['settings', '設定'],
        ] as [Tab, string][]).map(([t, label]) => (
          <button
            key={t}
            aria-label={t === 'stock' ? '棚（在庫）' : label}
            aria-current={tab === t && !detail ? 'page' : undefined}
            className={`tab ${t === 'settings' ? 'sub' : 'main'}${tab === t && !detail ? ' active' : ''}`}
            onClick={() => { setTab(t); setDetailId(null) }}
          ><span className="tab-icon">{TAB_ICONS[t]}</span><span>{label}</span></button>
        ))}
      </nav>
      {accountOverlay}
    </div>
  )
}

type Update = (fn: (s: AppState) => AppState, toastMsg?: string, undoable?: boolean) => void

function StockTab({ state, update, view, setView, sort, setSort, brand, setBrand, leaf, setLeaf, onOpen }: {
  state: AppState; update: Update; view: StockView; setView: (v: StockView) => void
  sort: StockSort; setSort: (s: StockSort) => void
  brand: string; setBrand: (b: string) => void
  leaf: StockLeaf; setLeaf: (l: StockLeaf) => void; onOpen: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [showRegister, setShowRegister] = useState(false)
  const [showBulk, setShowBulk] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [showBrandPicker, setShowBrandPicker] = useState(false)
  const [showVoice, setShowVoice] = useState(false)
  // 終了済み（使い切り終了したもの）は在庫一覧・棚・件数に出さない
  const activeFlavors = useMemo(
    () => state.flavors.filter((f) => !f.finished),
    [state.flavors],
  )
  // 登録のあるメーカー一覧（選択中のメーカーが無くなっていないかの確認用）
  const allBrands = useMemo(
    () => [...new Set(activeFlavors.map((f) => f.brand))],
    [activeFlavors],
  )
  // 選択中のブランドが無くなっていたら「すべて」として扱う
  const activeBrand = allBrands.includes(brand) ? brand : ''
  // 種類チップの件数は、選択中メーカーの中の数（組み合わせた結果が分かるように）
  const leafCounts = useMemo(() => {
    const counts = new Map<Leaf, number>()
    for (const f of activeFlavors) {
      if (activeBrand && f.brand !== activeBrand) continue
      counts.set(f.leaf, (counts.get(f.leaf) ?? 0) + 1)
    }
    return counts
  }, [activeFlavors, activeBrand])
  const leafTotal = [...leafCounts.values()].reduce((sum, n) => sum + n, 0)
  // メーカー選択シートの候補。件数は選択中の種類の中の数で、多い順に並べる
  // （よく使うメーカーが上に来るので、横スクロールで探さなくてよい）
  const brandOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of activeFlavors) {
      if (leaf && f.leaf !== leaf) continue
      counts.set(f.brand, (counts.get(f.brand) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [activeFlavors, leaf])
  const brandOptionTotal = brandOptions.reduce((sum, b) => sum + b.count, 0)
  // メーカー×種類の絞り込み件数（検索語は除く）。ボタンに常時表示する
  const filterCount = leaf ? (leafCounts.get(leaf) ?? 0) : leafTotal
  const flavors = useMemo(() => {
    const list = activeFlavors.filter((f) =>
      (!activeBrand || f.brand === activeBrand) &&
      (!leaf || f.leaf === leaf) &&
      matchesFlavorQuery(query, f.brand, f.name))
    const sorted = [...list]
    if (sort === 'brand') {
      // 種類（ブロンド→ダーク→シガー→ノンニコチン）で分けてから、ブランド・名前のA-Z順
      sorted.sort((a, b) =>
        LEAF_ORDER.indexOf(a.leaf) - LEAF_ORDER.indexOf(b.leaf) ||
        a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name))
    }
    if (sort === 'leaf') {
      sorted.sort((a, b) =>
        LEAF_ORDER.indexOf(a.leaf) - LEAF_ORDER.indexOf(b.leaf) ||
        a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name))
    }
    if (sort === 'remaining') sorted.sort((a, b) => totalGrams(a) - totalGrams(b))
    if (sort === 'recent') {
      // 記録（sessions）で最後に使った日時が新しい順。
      // 一度も記録に出ていないフレーバーは下にまとめ、ブランド・名前順にする。
      const lastUsedAt = new Map<string, number>()
      for (const session of state.sessions) {
        for (const item of session.items) {
          const prev = lastUsedAt.get(item.flavorId)
          if (prev === undefined || session.createdAt > prev) {
            lastUsedAt.set(item.flavorId, session.createdAt)
          }
        }
      }
      sorted.sort((a, b) => {
        const aUsedAt = lastUsedAt.get(a.id)
        const bUsedAt = lastUsedAt.get(b.id)
        if (aUsedAt !== undefined && bUsedAt !== undefined && aUsedAt !== bUsedAt) {
          return bUsedAt - aUsedAt
        }
        if (aUsedAt !== undefined && bUsedAt === undefined) return -1
        if (aUsedAt === undefined && bUsedAt !== undefined) return 1
        return a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name)
      })
    }
    if (sort === 'manual') sorted.sort((a, b) => a.sortOrder - b.sortOrder)
    return sorted
  }, [activeFlavors, query, sort, activeBrand, leaf, state.sessions])

  const move = (id: string, dir: -1 | 1) => {
    update((s) => {
      const ordered = [...s.flavors].sort((a, b) => a.sortOrder - b.sortOrder)
      const i = ordered.findIndex((f) => f.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= ordered.length) return s
      ;[ordered[i], ordered[j]] = [ordered[j], ordered[i]]
      const order = new Map(ordered.map((f, idx) => [f.id, idx]))
      return { ...s, flavors: s.flavors.map((f) => ({ ...f, sortOrder: order.get(f.id) ?? f.sortOrder })) }
    })
  }

  return (
    <section>
      <FlavorNameRepairNotice state={state} update={update} />
      {activeFlavors.length > 0 && (
        <>
          <div className="stock-filter">
            <button
              className={`brand-pick-btn${activeBrand ? ' on' : ''}`}
              onClick={() => setShowBrandPicker(true)}
              aria-haspopup="dialog"
            >
              <span className="brand-pick-label">メーカー</span>
              {activeBrand && (
                <span className="brand-tab-dot" style={{ background: brandColor(activeBrand) }} />
              )}
              <span className="brand-pick-name">{activeBrand || 'すべて'}</span>
              <span className="brand-tab-count">{filterCount}</span>
              <span className="brand-pick-chevron" aria-hidden="true">▾</span>
            </button>
            {activeBrand && (
              <button className="filter-clear" onClick={() => setBrand('')}>
                ✕ 解除
              </button>
            )}
          </div>
          <div className="leaf-tabs" role="tablist" aria-label="種類で絞り込み">
            <button
              role="tab" aria-selected={leaf === ''}
              className={`leaf-tab${leaf === '' ? ' on' : ''}`}
              onClick={() => setLeaf('')}
            >
              すべて<span className="brand-tab-count">{leafTotal}</span>
            </button>
            {LEAF_ORDER.map((l) => (
              <button
                key={l}
                role="tab" aria-selected={leaf === l}
                className={`leaf-tab${leaf === l ? ' on' : ''}`}
                onClick={() => setLeaf(l)}
              >
                <span className={`leaf-dot ${l}`} />
                {leafLabel(l)}<span className="brand-tab-count">{leafCounts.get(l) ?? 0}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {showBrandPicker && (
        <BrandPickerSheet
          options={brandOptions}
          total={brandOptionTotal}
          activeBrand={activeBrand}
          leaf={leaf}
          onSelect={(name) => { setBrand(name); setShowBrandPicker(false) }}
          onClose={() => setShowBrandPicker(false)}
        />
      )}
      <div className="toolbar">
        <input className="text-input grow" placeholder="フレーバーを検索（日本語でも可）" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="seg">
          <button className={view === 'shelf' ? 'on' : ''} onClick={() => setView('shelf')}>棚</button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>リスト</button>
        </div>
      </div>
      <div className="toolbar">
        <label className="muted">並び替え</label>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as StockSort)}>
          <option value="brand">ブランド順</option>
          <option value="leaf">種類順</option>
          <option value="remaining">総量が少ない順</option>
          <option value="recent">最近使った順</option>
          <option value="manual">手動</option>
        </select>
        <button className="primary-btn small" onClick={() => setShowRegister(true)}>＋ 登録</button>
      </div>
      <div className="bulk-row">
        {speechSupported() && activeFlavors.length > 0 && (
          <button className="bulk-link voice-link" onClick={() => setShowVoice(true)}>
            <MicIcon />
            音声で残量調整
          </button>
        )}
        <button className="bulk-link" onClick={() => setShowBulk(true)}>まとめて登録</button>
        <button className="help-btn" aria-label="棚の見方" onClick={() => setShowHelp(true)}>？</button>
      </div>
      {showHelp && (
        <Sheet title="棚の見方" onClose={() => setShowHelp(false)}>
          <ul className="help-list">
            <li><span className="help-swatch lid" />蓋の色はメーカーごとに決まっています。蓋の文字はメーカーの略称です。</li>
            <li>中身の色は葉の種類です。<span className="help-swatch blonde" />ブロンド、<span className="help-swatch dark" />ダーク、<span className="help-swatch cigar" />シガー、<span className="help-swatch nonnicotine" />ノンニコチン。中身の高さは残量の目安です。</li>
            <li>タッパーの真ん中がブランドとフレーバー名、右下の数字が開封中の残量（g）です。</li>
            <li><span className="help-badge">未開封2</span>右上のバッジは、まだ開けていない箱の数です。</li>
            <li><span className="help-low">残り少</span>オレンジの枠と「残り少」は、開封中＋未開封の総量が基準以下（設定で変更可）という意味です。</li>
            <li><span className="help-finish">使い切り予定</span>買い足さずに使い切る予定のフレーバーです。残量が0になると棚から消えます。容器の重さ（風袋）は次回用に残ります。</li>
            <li>タッパーをタップすると、残量の変更・未開封を開ける・編集ができます。</li>
          </ul>
          <button className="primary-btn" onClick={() => setShowHelp(false)}>閉じる</button>
        </Sheet>
      )}

      {flavors.length === 0 && (
        activeFlavors.length === 0 ? (
          <EmptyCard
            title="棚はまだ空っぽです"
            text="持っているフレーバーを登録すると、棚に並びます。"
            actionLabel="＋ フレーバーを登録"
            onAction={() => setShowRegister(true)}
          />
        ) : (
          <EmptyCard
            title="見つかりませんでした"
            text={query
              ? `「${query}」に合うフレーバーはありません。`
              : 'この絞り込みでは、まだフレーバーがありません。'}
            actionLabel={!query && (activeBrand || leaf) ? '絞り込みを外す' : undefined}
            onAction={!query && (activeBrand || leaf)
              ? () => { setBrand(''); setLeaf('') }
              : undefined}
          />
        )
      )}

      {view === 'shelf' ? (
        <div className="shelf-wrap">
          {chunk(flavors, 3).map((row, ri) => (
            <div key={ri} className="shelf-block">
              <div className="shelf-row">
                {row.map((f) => (
                  <button key={f.id} className="shelf-item" onClick={() => onOpen(f.id)}>
                    <Tupper flavor={f} capacity={state.settings.containerCapacity} low={isLowStock(f, state.settings.lowStockThreshold)} />
                  </button>
                ))}
              </div>
              <div className="shelf-plank" />
            </div>
          ))}
        </div>
      ) : (
        <ul className="flavor-list">
          {flavors.map((f) => {
            const low = isLowStock(f, state.settings.lowStockThreshold)
            const ratio = Math.max(0, Math.min(1, openedRemaining(f) / Math.max(state.settings.containerCapacity, 1)))
            return (
            <li
              key={f.id}
              className={`flavor-row stock-row${low ? ' low' : ''}`}
              style={{
                '--fill-pct': `${Math.round(ratio * 1000) / 10}%`,
                '--fill-color': low ? '#f39c3c' : 'var(--accent)',
              } as React.CSSProperties}
            >
              <button className="flavor-row-main" onClick={() => onOpen(f.id)}>
                <span className="thumb placeholder" style={{ background: brandColor(f.brand) }}>{brandAbbr(f.brand)}</span>
                <span className="flavor-row-text">
                  <span className="flavor-row-name">{f.name}</span>
                  <span className="muted">{f.brand}</span>
                </span>
                <span className="flavor-row-grams">
                  {openedRemaining(f)}<small>g</small>
                  {unopenedBoxes(f).length > 0 && <small className="muted"> 未開封{unopenedBoxes(f).length}</small>}
                  {low && <span className="low-chip">残り少</span>}
                  {f.finishWhenEmpty && <span className="finish-chip">使い切り予定</span>}
                </span>
              </button>
              {sort === 'manual' && (
                <span className="move-btns">
                  <button onClick={() => move(f.id, -1)} aria-label="上へ">↑</button>
                  <button onClick={() => move(f.id, 1)} aria-label="下へ">↓</button>
                </span>
              )}
            </li>
            )
          })}
        </ul>
      )}

      {showRegister && (
        <FlavorForm
          title="フレーバーを登録"
          onClose={() => setShowRegister(false)}
          onSave={(data) => {
            update((s) => {
              // 使い切り終了した同名フレーバーがあれば、新規に分裂させず
              // そのフレーバーへ戻す。残しておいた風袋付き空容器があれば
              // 開封中の中身はそこへ入り、未開封はそのまま追加される。
              const key = `${normalizeSearch(data.brand)}|${normalizeSearch(data.name)}`
              const finishedMatches = s.flavors.filter((f) =>
                f.finished &&
                `${normalizeSearch(f.brand)}|${normalizeSearch(f.name)}` === key)
              const existing = finishedMatches.find((f) =>
                f.containers.some((c) =>
                  c.opened && c.remaining <= 0 && c.tareGrams != null && c.tareGrams > 0))
                ?? finishedMatches[0]
              if (existing) {
                return {
                  ...s,
                  flavors: s.flavors.map((f) =>
                    f.id === existing.id ? mergeRegisteredFlavor(f, data) : f),
                }
              }
              return {
                ...s,
                flavors: [...s.flavors, {
                  id: uid(), ...data, sortOrder: s.flavors.length,
                  createdAt: Date.now(), updatedAt: Date.now(),
                }],
              }
            }, '登録しました', true)
            setShowRegister(false)
          }}
        />
      )}

      {showVoice && (
        <VoiceStockSheet state={state} update={update} onClose={() => setShowVoice(false)} />
      )}
      {showBulk && (
        <BulkRegisterSheet
          state={state}
          update={update}
          onClose={() => setShowBulk(false)}
        />
      )}
    </section>
  )
}

// ---- 音声入力で残量調整 ----
// 「アフザル アールグレイ 22g」と喋ると、登録済み在庫から該当フレーバーを探し、
// 確認してから残量をその量に合わせる。棚卸し用に連続入力できる。

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  continuous: boolean
  onstart: (() => void) | null
  onresult: ((e: SpeechRecognitionEventLike) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
interface SpeechRecognitionEventLike {
  resultIndex: number
  results: {
    length: number
    [index: number]: {
      isFinal: boolean
      length: number
      [index: number]: { transcript: string }
    }
  }
}

function speechSupported(): boolean {
  return typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)
}

function createRecognition(): SpeechRecognitionLike | null {
  const w = window as unknown as Record<string, unknown>
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
    (new () => SpeechRecognitionLike) | undefined
  return Ctor ? new Ctor() : null
}

const VOICE_ERRORS: Record<string, string> = {
  'not-allowed': 'マイクが許可されていません。ブラウザの設定でマイクを許可してから、もう一度お試しください。',
  'service-not-allowed': 'マイクが許可されていません。ブラウザの設定でマイクを許可してから、もう一度お試しください。',
  'no-speech': '聞き取れませんでした。もう少し近くで、はっきり話してみてください。',
  'audio-capture': 'マイクが使えませんでした。他のアプリがマイクを使っていないか確認してください。',
  network: '音声認識の通信に失敗しました。通信を確認して、もう一度お試しください。',
  aborted: '聞き取りが中断されました。もう一度マイクボタンを押してください。',
}

// 音声認識セッションの管理（残量調整・記録入力で共通）。
//
// 「1回目は認識するが2回目以降が反応しない」報告への根本対策として、
// continuous=true のセッションをシートが開いている間使い回す。
// iOS Safari では SpeechRecognition の start を繰り返すと2回目以降
// 失敗しやすいため、最終結果・途中結果の確定で確認画面へ進んでも
// セッションは止めず、「続けて入力」「もう一度話す」では start し直さず
// 結果待ち状態に戻すだけにする。マイク許可も最初の1回で済む。
// 確認画面の間もマイクが開いているため、シート側でその旨を表示し、
// シートを閉じたら確実に止める。無音等で iOS 側がセッションを
// 終了させた場合（onend/onerror）は破棄し、次にマイクボタンを
// 押したときに新規開始する（開始は必ずボタン押下の同期処理内）。
// 確認画面の間に聞き取った内容は取り込まず、消費済みとして捨てる。
let activeVoiceCleanup: (() => void) | null = null
// onstart が来ない場合の見切り。マイク許可ダイアログが出ている間は
// onstart が来ないため、許可をタップする時間を十分に取る。
const VOICE_START_TIMEOUT_MS = 30000
// 途中結果が何もないまま無音が続いたら見切る
const VOICE_SILENCE_TIMEOUT_MS = 8000
// iOS Safari では最終結果（isFinal）が来ず途中結果のまま止まることがある。
// 途中結果が来た後この時間新しい結果が来なければ、途中結果を確定する。
const VOICE_INTERIM_FINALIZE_MS = 2800

interface VoiceSession {
  recognition: SpeechRecognitionLike
  // onstart が来てマイクが開いている
  started: boolean
  // セッションが生きている（onend/onerror/破棄で false）
  alive: boolean
  // 結果待ち中か。確認画面の間は false で、聞き取った内容は捨てる
  awaiting: boolean
  // 現在の発話の開始位置（continuous では結果が積み上がるため）
  utteranceStart: number
  // 直近に見た結果の総数
  resultsLength: number
  // 途中結果確定で消費済みのテキスト（候補ごと）。
  // 同じ結果が後から伸びた場合は、伸びた分だけを次の発話として扱う。
  consumedAlternatives: string[]
  // 直近の途中結果（候補ごと、消費済み分を除く）。確定に使う
  interimAlternatives: string[]
  // 別シートの開始時に、このセッションと表示状態をまとめて片付ける
  cleanup: () => void
}

// ビルド日時（バージョン）表示。音声シートと設定画面で共用し、
// 端末に古い版がキャッシュされていないか確認できるようにする。
function buildVersionLabel(): string {
  const builtAt = new Date(__BUILD_TIME__)
  return Number.isNaN(builtAt.getTime())
    ? __BUILD_TIME__
    : builtAt.toLocaleString('ja-JP', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    })
}

function VoiceVersionNote() {
  return <p className="muted voice-version">バージョン: {buildVersionLabel()} ビルド</p>
}

// 開始失敗・無音タイムアウト等のエラー表示。
// iOS Safari の既知の不具合で開き直し後の開始が失敗し続ける場合の
// 回避策（画面ロック→解除、アプリ完全終了→開き直し）も併せて出す。
// 許可系・非対応のエラーでは意味がないため出さない。
function VoiceErrorNote({ error }: { error: string }) {
  if (!error) return null
  const showRecoveryHint = !/not-supported|not-allowed|service-not-allowed/.test(error)
  return (
    <>
      <p className="warn">{error}</p>
      {showRecoveryHint && (
        <p className="muted voice-recovery-note">
          何度も失敗する場合は、画面をロックして解除するか、アプリを完全に終了して開き直してください。
        </p>
      )}
    </>
  )
}

// 確認画面の間もマイクが開いている旨の表示
function VoiceSessionNote() {
  return (
    <p className="muted voice-session-note">
      マイクは開いたままです。「続けて入力」「もう一度話す」でそのまま話せます
      （シートを閉じると止まります）。
    </p>
  )
}

// 消費済みテキストを先頭から取り除く
function stripConsumed(transcript: string, consumed: string): string {
  if (!consumed) return transcript
  if (transcript.startsWith(consumed)) return transcript.slice(consumed.length)
  if (consumed.startsWith(transcript)) return ''
  return transcript
}

function useVoiceRecognition(onFinal: (alternatives: string[]) => void) {
  // 結果待ち中（聞き取り画面）かどうか
  const [listening, setListening] = useState(false)
  // セッションが生きていてマイクが開いている（確認画面の間も true）
  const [sessionActive, setSessionActive] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const onFinalRef = useRef(onFinal)
  onFinalRef.current = onFinal
  const sessionRef = useRef<VoiceSession | null>(null)
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)

  const clearWatchdog = () => {
    if (watchdogRef.current) clearTimeout(watchdogRef.current)
    watchdogRef.current = null
  }

  // セッションを完全に破棄する（ハンドラを外して終了させる）。
  // シートを閉じる・画面が隠れる・別シートが開始する・エラー終了時に使う。
  // 開始済みセッションは abort() で即断すると iOS 側のマイク解放が
  // 中途半端になり、開き直した後の新規開始が失敗しやすいため、
  // stop() で穏やかに終了させる。未開始（許可待ち等）は abort() する。
  // 参照（sessionRef・モジュール共有の activeVoiceCleanup）は必ず外し、
  // 次の開始が古いセッションを引きずらないようにする。
  const disposeSession = (session: VoiceSession) => {
    if (!session.alive && sessionRef.current !== session) return
    const wasStarted = session.started
    session.alive = false
    session.awaiting = false
    clearWatchdog()
    const recognition = session.recognition
    recognition.onstart = null
    recognition.onresult = null
    recognition.onerror = null
    recognition.onend = null
    if (sessionRef.current === session) sessionRef.current = null
    if (activeVoiceCleanup === session.cleanup) activeVoiceCleanup = null
    try {
      if (wasStarted) recognition.stop()
      else recognition.abort()
    } catch { /* 終了済みなら無視 */ }
    if (mountedRef.current) setSessionActive(false)
  }

  // 結果待ちをやめて待機・確認画面へ戻る。セッションは止めない。
  const pauseAwaiting = (session: VoiceSession) => {
    session.awaiting = false
    clearWatchdog()
    if (mountedRef.current) {
      setListening(false)
      setInterim('')
    }
  }

  // 途中結果を最終結果として確定し、確認画面へ進む。セッションは維持する。
  const finalizeInterim = (session: VoiceSession): boolean => {
    const alternatives = session.interimAlternatives.filter((t) => t.trim())
    if (!alternatives.length) return false
    // 確定した分は消費済みにして、同じ結果が伸びても二重に取り込まない
    session.consumedAlternatives = session.interimAlternatives.map(
      (t, j) => (session.consumedAlternatives[j] ?? '') + t,
    )
    session.interimAlternatives = []
    pauseAwaiting(session)
    if (mountedRef.current) onFinalRef.current(alternatives)
    return true
  }

  // 「止める」ボタン用。途中結果があれば捨てずに確定して確認画面へ進む。
  // メーカー選択を開く等で中断する場合は finalizeInterim: false で
  // 結果待ちだけをやめ、セッションは維持する。
  const stop = (options?: { finalizeInterim?: boolean }) => {
    const session = sessionRef.current
    if (!session) {
      setListening(false)
      setInterim('')
      return
    }
    if (options?.finalizeInterim !== false && finalizeInterim(session)) return
    session.interimAlternatives = []
    pauseAwaiting(session)
  }

  // シートを閉じたら確実に破棄する。画面が隠れた場合（アプリ切替・
  // ロック等）もマイクを開いたままにしないため破棄する。
  useEffect(() => {
    mountedRef.current = true
    const onVisibility = () => {
      const session = sessionRef.current
      if (document.visibilityState === 'hidden' && session) {
        const wasAwaiting = session.awaiting
        disposeSession(session)
        if (mountedRef.current) {
          setListening(false)
          setInterim('')
          if (wasAwaiting) {
            setError('聞き取りが中断されました。もう一度マイクボタンを押してください。（エラー: interrupted）')
          }
        }
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      mountedRef.current = false
      document.removeEventListener('visibilitychange', onVisibility)
      if (sessionRef.current) disposeSession(sessionRef.current)
    }
    // disposeSession は ref と setState だけを使うため初回分でよい
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ボタン押下の同期処理の中で呼ぶこと。
  // 生きているセッションがあれば start し直さず結果待ちに戻すだけ。
  // 無ければ新規セッションを開始する（マイク許可はこのときだけ聞かれる）。
  // 開始試行を受け付けたら true、同期的に失敗したら false を返す。
  const start = (): boolean => {
    if (!mountedRef.current) return false
    setError('')

    const existing = sessionRef.current
    if (existing && existing.alive) {
      // セッション維持中: 確認画面の間に聞き取った分は捨てて、
      // これから話す分だけを結果待ちにする。
      existing.awaiting = true
      existing.interimAlternatives = []
      setInterim(existing.started ? '' : 'マイクの許可を待っています…')
      setListening(true)
      armWatchdog(existing)
      return true
    }
    if (existing) disposeSession(existing)
    if (activeVoiceCleanup) {
      const cleanup = activeVoiceCleanup
      activeVoiceCleanup = null
      cleanup()
    }

    setInterim('マイクを準備しています…（許可を求められたら「許可」を押してください）')
    setListening(true)
    const recognition = createRecognition()
    if (!recognition) {
      setListening(false)
      setInterim('')
      setError('このブラウザでは音声入力が使えません。SafariやChromeで開いてみてください。（エラー: not-supported）')
      return false
    }

    const session: VoiceSession = {
      recognition, started: false, alive: true, awaiting: true,
      utteranceStart: 0, resultsLength: 0,
      consumedAlternatives: [], interimAlternatives: [],
      cleanup: () => {},
    }
    session.cleanup = () => {
      disposeSession(session)
      if (mountedRef.current) {
        setListening(false)
        setInterim('')
      }
    }
    sessionRef.current = session
    activeVoiceCleanup = session.cleanup
    recognition.lang = 'ja-JP'
    recognition.interimResults = true
    recognition.maxAlternatives = 3
    // セッションを使い回すため continuous で聞き取り続ける。
    // 確認画面の間も止めず、「続けて入力」では結果待ちに戻すだけにする。
    recognition.continuous = true

    const isCurrent = () => session.alive && sessionRef.current === session

    recognition.onstart = () => {
      if (!isCurrent()) return
      session.started = true
      if (mountedRef.current) setSessionActive(true)
      if (session.awaiting) {
        setInterim('')
        armWatchdog(session)
      }
    }
    recognition.onresult = (e) => {
      if (!isCurrent()) return
      session.resultsLength = e.results.length
      // 現在の発話分（utteranceStart 以降）の候補を組み立てる
      const alternatives: string[] = []
      let finalIndex = -1
      for (let i = session.utteranceStart; i < e.results.length; i++) {
        const result = e.results[i]
        for (let j = 0; j < result.length; j++) {
          alternatives[j] = (alternatives[j] ?? '') + result[j].transcript
        }
        if (result.isFinal) { finalIndex = i; break }
      }
      const stripped = alternatives.map(
        (t, j) => stripConsumed(t, session.consumedAlternatives[j] ?? ''),
      )

      if (!session.awaiting) {
        // 確認画面・待機の間に聞き取った内容は取り込まず捨てる
        if (finalIndex >= 0) {
          session.utteranceStart = finalIndex + 1
          session.consumedAlternatives = []
        } else {
          session.consumedAlternatives = alternatives
        }
        return
      }

      if (finalIndex >= 0) {
        session.utteranceStart = finalIndex + 1
        session.consumedAlternatives = []
        session.interimAlternatives = []
        const finals = stripped.filter((t) => t.trim())
        if (!finals.length) {
          // 消費済み分の確定だった場合は、次の発話を待ち続ける
          armWatchdog(session)
          return
        }
        pauseAwaiting(session)
        if (mountedRef.current) onFinalRef.current(finals)
        return
      }

      session.interimAlternatives = stripped
      const interimText = stripped[0] ?? ''
      setInterim(interimText)
      if (interimText.trim()) {
        // 新しい結果が来なくなったら途中結果を確定する
        clearWatchdog()
        watchdogRef.current = setTimeout(() => {
          if (isCurrent() && session.awaiting && !finalizeInterim(session)) {
            failAwaiting(session, 'silence-timeout')
          }
        }, VOICE_INTERIM_FINALIZE_MS)
      } else {
        armWatchdog(session)
      }
    }
    recognition.onerror = (e) => {
      if (!isCurrent()) return
      const wasAwaiting = session.awaiting
      // エラー後はセッションが終わるため破棄し、次回押下で新規開始する。
      // 途中結果がある場合は捨てずに確定する（確定後に破棄する）。
      const finalized = wasAwaiting && finalizeInterim(session)
      disposeSession(session)
      if (!mountedRef.current || finalized || !wasAwaiting) return
      setListening(false)
      setInterim('')
      setError(
        `${VOICE_ERRORS[e.error] ?? '聞き取りに失敗しました。もう一度マイクボタンを押してください。'}（エラー: ${e.error || 'unknown'}）`,
      )
    }
    recognition.onend = () => {
      if (!isCurrent()) return
      // 無音等で iOS 側がセッションを終了させた場合。
      // 次にマイクボタンを押したときに新規開始する。
      const wasAwaiting = session.awaiting
      const wasStarted = session.started
      const finalized = wasAwaiting && finalizeInterim(session)
      disposeSession(session)
      if (!mountedRef.current || finalized || !wasAwaiting) return
      setListening(false)
      setInterim('')
      setError(wasStarted
        ? '聞き取れませんでした。もう一度マイクボタンを押して話してください。（エラー: ended）'
        : 'マイクが反応しませんでした。もう一度マイクボタンを押してください。（エラー: ended-before-start）')
    }
    armWatchdog(session)
    try {
      recognition.start()
    } catch (err) {
      disposeSession(session)
      setListening(false)
      setInterim('')
      setError(
        `聞き取りを開始できませんでした。もう一度マイクボタンを押してください。（エラー: ${err instanceof Error && err.name ? err.name : 'start-exception'}）`,
      )
      return false
    }
    return true
  }

  // 結果待ち中の無反応・無音の見切り。
  // 開始前（許可待ち含む）は長めに待ち、開始後は無音で見切る。
  // 見切った場合はセッションを破棄し、次回押下で新規開始する
  // （無言で死んだセッションを使い回して反応しなくなるのを防ぐ）。
  const armWatchdog = (session: VoiceSession) => {
    clearWatchdog()
    if (!session.started) {
      watchdogRef.current = setTimeout(() => {
        if (sessionRef.current !== session || !session.awaiting) return
        disposeSession(session)
        if (mountedRef.current) {
          setListening(false)
          setInterim('')
          setError('マイクが反応しませんでした。もう一度マイクボタンを押してください。（エラー: start-timeout）')
        }
      }, VOICE_START_TIMEOUT_MS)
    } else {
      watchdogRef.current = setTimeout(
        () => failAwaiting(session, 'silence-timeout'),
        VOICE_SILENCE_TIMEOUT_MS,
      )
    }
  }

  const failAwaiting = (session: VoiceSession, code: string) => {
    if (sessionRef.current !== session || !session.awaiting) return
    disposeSession(session)
    if (mountedRef.current) {
      setListening(false)
      setInterim('')
      setError(`聞き取れませんでした。もう一度マイクボタンを押して話してください。（エラー: ${code}）`)
    }
  }

  return {
    listening, sessionActive, interim, error,
    start,
    stop,
    clearError: () => setError(''),
  }
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </svg>
  )
}

type VoicePhase = 'ready' | 'listening' | 'confirm' | 'done'

function VoiceStockSheet({ state, update, onClose }: {
  state: AppState; update: Update; onClose: () => void
}) {
  const [phase, setPhase] = useState<VoicePhase>('ready')
  const [text, setText] = useState('')
  const [amountText, setAmountText] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [containerId, setContainerId] = useState<string | null>(null)
  // メーカー固定モード。空文字はすべてのメーカー。
  // シート内だけで保持し、連続入力中も維持する。
  const [fixedBrand, setFixedBrand] = useState('')
  const [showBrandPicker, setShowBrandPicker] = useState(false)
  const [applied, setApplied] = useState<{
    flavorId: string
    containers: Flavor['containers']
    finished?: boolean
    finishWhenEmpty?: boolean
    historyId: string
    label: string
  } | null>(null)
  const transcriptRef = useRef<((alternatives: string[]) => void) | null>(null)
  const resumeAfterBrandPickRef = useRef(false)
  // 聞き取り完了時の候補判定に使う最新の在庫と固定メーカー
  const flavorsRef = useRef(state.flavors)
  flavorsRef.current = state.flavors
  // 記録でよく使うフレーバーを候補の上位に優先する
  const usageStats = useMemo(
    () => buildVoiceUsageStats(state.sessions),
    [state.sessions],
  )
  const usageStatsRef = useRef(usageStats)
  usageStatsRef.current = usageStats
  const voice = useVoiceRecognition((alternatives) => transcriptRef.current?.(alternatives))
  const { interim, error } = voice
  // 聞き取り状態と画面フェーズを同期する（終了・エラー時は待機に戻る）
  useEffect(() => {
    if (voice.listening) setPhase('listening')
    else setPhase((prev) => (prev === 'listening' ? 'ready' : prev))
  }, [voice.listening])

  // 在庫にあるメーカー（終了済みは除く）。件数の多い順に並べる。
  const brandOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of state.flavors) {
      if (f.finished) continue
      counts.set(f.brand, (counts.get(f.brand) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [state.flavors])
  const brandOptionTotal = brandOptions.reduce((sum, b) => sum + b.count, 0)
  // 固定中のメーカーが在庫から無くなっていたら「すべてのメーカー」として扱う
  const activeFixedBrand = brandOptions.some((b) => b.name === fixedBrand) ? fixedBrand : ''
  const activeFixedBrandCount =
    brandOptions.find((b) => b.name === activeFixedBrand)?.count ?? brandOptionTotal
  const fixedBrandRef = useRef(activeFixedBrand)
  fixedBrandRef.current = activeFixedBrand

  const parsed = useMemo(() => parseVoiceText(text), [text])
  const voiceMatch = useMemo(
    () => (text.trim()
      ? matchVoiceStockScoped(
          parsed.query, state.flavors, activeFixedBrand, { usageStats },
        )
      : {
          candidates: [], spokenBrand: null,
          scopeBrand: activeFixedBrand || null, fixedBrandIgnored: false,
        }),
    [text, parsed.query, state.flavors, activeFixedBrand, usageStats],
  )
  const candidates = voiceMatch.candidates
  const selected = candidates.find((c) => c.flavor.id === selectedId)?.flavor ?? null
  const openedContainers = selected?.containers.filter((c) => c.opened) ?? []
  const targetContainer =
    openedContainers.find((c) => c.id === containerId) ??
    defaultOpenedContainer(selected ?? undefined) ??
    null
  const currentRemaining = selected
    ? (targetContainer ? targetContainer.remaining : openedRemaining(selected))
    : 0
  const amount = amountText.trim() === '' ? null : Number(amountText)
  const amountValid = amount != null && Number.isFinite(amount) && amount >= 0 && amount <= 1000

  // 聞き取り結果（候補が複数返る場合は在庫に当たるものを優先）を解析して確認画面へ。
  // メーカー固定中は固定メーカー内の候補を優先し、別のメーカー名を
  // 話した解釈は少しだけ後ろに置く。
  const handleTranscript = (alternatives: string[]) => {
    let best = alternatives[0] ?? ''
    let bestScore = -1
    for (const alt of alternatives) {
      const p = parseVoiceText(alt)
      const match = matchVoiceStockScoped(
        p.query, flavorsRef.current, fixedBrandRef.current,
        { usageStats: usageStatsRef.current },
      )
      const hits = match.candidates
      const score = voiceCandidatesScore(hits) + (p.amount != null ? 1 : 0) +
        (fixedBrandRef.current && !match.fixedBrandIgnored ? 0.25 : 0)
      if (score > bestScore) { bestScore = score; best = alt }
    }
    applyText(best)
  }

  const applyText = (value: string, brand = fixedBrandRef.current) => {
    const p = parseVoiceText(value)
    const hits = matchVoiceStockScoped(
      p.query, flavorsRef.current, brand, { usageStats: usageStatsRef.current },
    ).candidates
    setText(value)
    setAmountText(p.amount != null ? String(p.amount) : '')
    setSelectedId(isClearWinner(hits) ? hits[0].flavor.id : null)
    setContainerId(null)
    voice.clearError()
    setPhase('confirm')
  }

  transcriptRef.current = handleTranscript

  // シートを開いただけでは聞き取りを始めない。
  // マイクボタン（または「続けて入力」「もう一度話す」）を押してから開始する。
  // 押した瞬間に聞き取り画面へ切り替える（listening の変化待ちにしない。
  // 状態がずれていても押下が無反応に見えないようにするため）。
  // 同期的に開始失敗したら待機に戻す。
  const startListening = () => {
    setPhase('listening')
    if (!voice.start()) setPhase('ready')
  }
  const stopListening = () => voice.stop()

  const apply = () => {
    if (!selected || !amountValid || amount == null) return
    const flavor = selected
    const newRemaining = round1(amount)
    const target = targetContainer
    const current = target ? target.remaining : openedRemaining(flavor)
    const delta = round1(newRemaining - current)
    const historyId = uid()
    setApplied({
      flavorId: flavor.id,
      containers: flavor.containers,
      finished: flavor.finished,
      finishWhenEmpty: flavor.finishWhenEmpty,
      historyId,
      label: `${flavor.brand} ${flavor.name} の残量を ${newRemaining}g にしました`,
    })
    update((s) => ({
      ...s,
      flavors: s.flavors.map((f) => {
        if (f.id !== flavor.id) return f
        if (target) {
          return {
            ...f, updatedAt: Date.now(),
            containers: f.containers.map((c) =>
              c.id === target.id ? { ...c, remaining: newRemaining } : c),
          }
        }
        return delta >= 0 ? restoreTo(f, delta) : deductFrom(f, -delta)
      }),
      history: [...s.history, {
        id: historyId, flavorId: flavor.id, at: Date.now(), delta,
        reason: '音声入力で量り直した',
      }],
    }), `${flavor.name} の残量を ${newRemaining}g にしました`, true)
    setPhase('done')
  }

  const undoApplied = () => {
    if (!applied) return
    update((s) => ({
      ...s,
      flavors: s.flavors.map((f) =>
        f.id === applied.flavorId
          ? {
              ...f,
              containers: applied.containers,
              // 音声調整で使い切り終了した場合も、予定ごと元に戻す
              finished: applied.finished,
              finishWhenEmpty: applied.finishWhenEmpty,
              updatedAt: Date.now(),
            }
          : f),
      history: s.history.filter((h) => h.id !== applied.historyId),
    }), '元に戻しました')
    setApplied(null)
    setPhase('ready')
  }

  const continueInput = () => {
    setText('')
    setAmountText('')
    setSelectedId(null)
    setContainerId(null)
    setApplied(null)
    startListening()
  }

  // メーカー選択を開く間は聞き取りを止める。
  // 聞き取り中だった場合だけ、選んだ直後に聞き取りを再開する。
  // 開始前にメーカーを選んだ場合は自動で始めず、マイクボタンを待つ。
  const openBrandPicker = () => {
    resumeAfterBrandPickRef.current = phase === 'listening'
    // 選択後に聞き取り直すため、途中結果は確定しない
    voice.stop({ finalizeInterim: false })
    setShowBrandPicker(true)
  }

  const selectBrand = (name: string) => {
    const changed = name !== activeFixedBrand
    setFixedBrand(name)
    fixedBrandRef.current = name
    setShowBrandPicker(false)
    if (!changed) {
      if (resumeAfterBrandPickRef.current) startListening()
    } else if (phase === 'confirm' && text.trim()) {
      // 確認中の内容を新しい固定メーカーで解析し直す
      applyText(text, name)
    } else if (resumeAfterBrandPickRef.current) {
      startListening()
    }
    resumeAfterBrandPickRef.current = false
  }

  return (
    <Sheet title="音声で残量調整" onClose={onClose}>
      <div className="stock-filter voice-brand-filter">
        <button
          className={`brand-pick-btn${activeFixedBrand ? ' on' : ''}`}
          onClick={openBrandPicker}
          aria-haspopup="dialog"
        >
          <span className="brand-pick-label">メーカー固定</span>
          {activeFixedBrand && (
            <span className="brand-tab-dot" style={{ background: brandColor(activeFixedBrand) }} />
          )}
          <span className="brand-pick-name">{activeFixedBrand || 'すべてのメーカー'}</span>
          <span className="brand-tab-count">{activeFixedBrandCount}</span>
          <span className="brand-pick-chevron" aria-hidden="true">▾</span>
        </button>
        {activeFixedBrand && (
          <button className="filter-clear" onClick={() => selectBrand('')}>
            ✕ 解除
          </button>
        )}
      </div>
      {showBrandPicker && (
        <BrandPickerSheet
          options={brandOptions}
          total={brandOptionTotal}
          activeBrand={activeFixedBrand}
          leaf=""
          onSelect={selectBrand}
          onClose={() => {
            resumeAfterBrandPickRef.current = false
            setShowBrandPicker(false)
          }}
        />
      )}
      <p className="muted voice-guide">
        {activeFixedBrand ? (
          <>
            メーカーは <strong>{activeFixedBrand}</strong> に固定中です。
            「ミント 18g」のように、フレーバー名と残量だけで入力できます。
            別のメーカー名を話した場合は、そのメーカーを優先します。
          </>
        ) : (
          <>「アフザル アールグレイ 22g」のように、ブランド・フレーバー名・残量を話してください。</>
        )}
        {' '}音声入力は在庫にあるフレーバーだけが対象です。
        数値は容器込みの重さではなく、残量そのものです。
        シートを開いたまま連続入力がおすすめです。
      </p>
      <VoiceVersionNote />
      {voice.sessionActive && phase !== 'listening' && <VoiceSessionNote />}
      <VoiceErrorNote error={error} />

      {phase === 'ready' && (
        <div className="voice-center">
          <button className="voice-mic-btn" onClick={startListening} aria-label="聞き取り開始">
            <MicIcon />
          </button>
          <p className="muted">{error ? 'もう一度マイクボタンを押してください' : 'マイクボタンを押して話してください'}</p>
        </div>
      )}

      {phase === 'listening' && (
        <div className="voice-center">
          <button className="voice-mic-btn listening" onClick={stopListening} aria-label="聞き取りを止める">
            <MicIcon />
          </button>
          <p className="voice-interim">{interim || '聞き取っています…'}</p>
          <button className="ghost-btn" onClick={stopListening}>止める</button>
        </div>
      )}

      {phase === 'confirm' && (
        <>
          <label className="field-label">聞き取った内容（直せます）</label>
          <div className="row-gap">
            <input
              className="text-input grow" value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={activeFixedBrand ? '例: ミント 18g' : '例: アフザル アールグレイ 22g'}
            />
            <button className="secondary-btn" onClick={() => applyText(text)}>解析し直す</button>
          </div>

          {voiceMatch.fixedBrandIgnored && voiceMatch.spokenBrand && (
            <p className="warn voice-brand-note">
              固定中の {activeFixedBrand} ではなく、話した {voiceMatch.spokenBrand} を優先しています。
              メーカー固定は次の入力でも維持されます。
            </p>
          )}

          {candidates.length === 0 ? (
            <p className="warn">
              {activeFixedBrand && !voiceMatch.fixedBrandIgnored ? (
                <>
                  在庫に見つかりませんでした（固定中の {activeFixedBrand} の中）。
                  フレーバー名を言い直すか、メーカー固定を変更して、もう一度話してください。
                </>
              ) : (
                <>
                  在庫に見つかりませんでした。
                  在庫にあるブランド名・フレーバー名で、もう一度話してください。
                </>
              )}
            </p>
          ) : (
            <>
              {!selected && (
                <p className="muted">
                  {candidates[0]?.partial || candidates.length === 1
                    ? '近い候補があります。どれか選んでください。'
                    : '候補が複数あります。どれか選んでください。'}
                </p>
              )}
              <ul className="picker-list">
                {candidates.map(({ flavor }) => (
                  <li key={flavor.id}>
                    <button
                      className={`picker-row${selectedId === flavor.id ? ' on' : ''}`}
                      onClick={() => { setSelectedId(flavor.id); setContainerId(null) }}
                    >
                      <span className="picker-row-main">
                        <span className="brand-tab-dot" style={{ background: brandColor(flavor.brand) }} />
                        <span className="picker-row-name">{flavor.name}</span>
                        <span className="muted">{flavor.brand}</span>
                      </span>
                      <span className="picker-row-meta">
                        <span className="muted">現在 {openedRemaining(flavor)}g</span>
                        {selectedId === flavor.id && <span className="picker-check" aria-hidden="true">✓</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          <label className="field-label">残量（g）</label>
          <input
            className="text-input" inputMode="decimal" placeholder="例: 22"
            value={amountText} onChange={(e) => setAmountText(e.target.value)}
          />
          {parsed.amount == null && (
            <p className="warn">数値が聞き取れませんでした。残量を入力してください。</p>
          )}

          {selected && openedContainers.length > 1 && (
            <>
              <label className="field-label">どの容器の残量ですか</label>
              <div className="row-gap voice-container-chips">
                {openedContainers.map((c, i) => (
                  <button
                    key={c.id}
                    className={`secondary-btn${targetContainer?.id === c.id ? ' on' : ''}`}
                    onClick={() => setContainerId(c.id)}
                  >
                    容器{i + 1}（現在 {c.remaining}g）
                  </button>
                ))}
              </div>
            </>
          )}

          {selected && amountValid && (
            <div className="voice-confirm-box">
              <p>
                <strong>{selected.brand} {selected.name}</strong> の残量を{' '}
                <strong>{round1(amount!)}g</strong> にします（現在 {currentRemaining}g）
              </p>
              {targetContainer?.tareGrams != null && (
                <p className="muted">
                  容器の重さ（{targetContainer.tareGrams}g）が登録済みですが、
                  この数値は残量そのものとして扱います（容器込みではありません）。
                </p>
              )}
              {!targetContainer && (
                <p className="muted">
                  開封中の容器がないため、新しい開封中容器として登録します（未開封はそのままです）。
                </p>
              )}
              {currentRemaining <= 0 && round1(amount!) > 0 &&
                unopenedBoxes(selected).length > 0 && (
                <p className="warn">
                  未開封ストックがあります。未開封を開けた分なら、先に「未開封を開ける」を使うと二重に増えません。
                </p>
              )}
            </div>
          )}

          <button
            className="primary-btn" onClick={apply}
            disabled={!selected || !amountValid}
          >
            この内容で反映
          </button>
          <div className="row-gap">
            <button className="secondary-btn grow" onClick={startListening}>もう一度話す</button>
            <button className="ghost-btn grow" onClick={onClose}>閉じる</button>
          </div>
        </>
      )}

      {phase === 'done' && applied && (
        <div className="voice-center">
          <p className="voice-done-label">✓ {applied.label}</p>
          <button className="primary-btn" onClick={continueInput}>続けて入力</button>
          <div className="row-gap">
            <button className="secondary-btn grow" onClick={undoApplied}>元に戻す</button>
            <button className="ghost-btn grow" onClick={onClose}>閉じる</button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

// ---- 音声入力でミックス記録 ----
// 「ファーヘル ミント 7.5グラム、アフザル アールグレイ 5グラム」と喋ると、
// 行ごとに解析して確認画面を出し、確認してから記録シートの行に反映する。
// 数値の意味は記録シートの入力モードに従う
// （使った量で入力＝使ったg／残りから計算＝吸った後の残り、風袋込み可）。

interface VoiceRecordRow {
  key: number
  query: string
  amountText: string
  candidates: VoiceCandidate[]
  selectedId: string | null
  excluded: boolean
}

function VoiceRecordSheet({ flavors, usageStats, mode, existingCount, onApply, onClose }: {
  flavors: Flavor[]
  usageStats: VoiceUsageStats
  mode: RecordInputMode
  existingCount: number
  onApply: (rows: { flavorId: string; amount: number }[], replace: boolean) => void
  onClose: () => void
}) {
  const remainingMode = mode === 'remaining'
  const [phase, setPhase] = useState<'ready' | 'listening' | 'confirm'>('ready')
  const [text, setText] = useState('')
  const [rows, setRows] = useState<VoiceRecordRow[]>([])
  const [replace, setReplace] = useState(false)
  const transcriptRef = useRef<((alternatives: string[]) => void) | null>(null)
  const flavorsRef = useRef(flavors)
  flavorsRef.current = flavors
  const usageStatsRef = useRef(usageStats)
  usageStatsRef.current = usageStats
  const voice = useVoiceRecognition((alternatives) => transcriptRef.current?.(alternatives))
  const { interim, error } = voice
  // 聞き取り状態と画面フェーズを同期する（終了・エラー時は待機に戻る）
  useEffect(() => {
    if (voice.listening) setPhase('listening')
    else setPhase((prev) => (prev === 'listening' ? 'ready' : prev))
  }, [voice.listening])

  // 聞き取り結果（候補が複数返る場合は在庫に当たるものを優先）を解析して確認画面へ
  const handleTranscript = (alternatives: string[]) => {
    let best = alternatives[0] ?? ''
    let bestScore = -1
    for (const alt of alternatives) {
      const entries = parseVoiceRecordText(
        alt, flavorsRef.current, { usageStats: usageStatsRef.current },
      )
      const score = entries.reduce((s, e) =>
        s + voiceCandidatesScore(e.candidates) + (e.amount != null ? 1 : 0), 0)
      if (score > bestScore) { bestScore = score; best = alt }
    }
    applyText(best)
  }

  const applyText = (value: string) => {
    const entries = parseVoiceRecordText(
      value, flavorsRef.current, { usageStats: usageStatsRef.current },
    )
    setText(value)
    setRows(entries.map((e, i) => ({
      key: i,
      query: e.query,
      amountText: e.amount != null ? String(e.amount) : '',
      candidates: e.candidates,
      selectedId: isClearWinner(e.candidates) ? e.candidates[0].flavor.id : null,
      excluded: e.candidates.length === 0,
    })))
    voice.clearError()
    setPhase('confirm')
  }

  transcriptRef.current = handleTranscript

  // シートを開いただけでは聞き取りを始めない。
  // マイクボタン（または「続けて入力」「もう一度話す」）を押してから開始する。
  // 押した瞬間に聞き取り画面へ切り替える（listening の変化待ちにしない。
  // 状態がずれていても押下が無反応に見えないようにするため）。
  // 同期的に開始失敗したら待機に戻す。
  const startListening = () => {
    setPhase('listening')
    if (!voice.start()) setPhase('ready')
  }
  const stopListening = () => voice.stop()

  const patchRow = (key: number, patch: Partial<VoiceRecordRow>) =>
    setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const rowAmount = (r: VoiceRecordRow) =>
    r.amountText.trim() === '' ? null : Number(r.amountText)
  const rowValid = (r: VoiceRecordRow) => {
    const amount = rowAmount(r)
    return Boolean(r.selectedId) && amount != null && Number.isFinite(amount) &&
      amount <= 1000 && (remainingMode ? amount >= 0 : amount > 0)
  }
  const included = rows.filter((r) => !r.excluded)
  const canApply = included.length > 0 && included.every(rowValid)
  const hasDuplicate = new Set(included.map((r) => r.selectedId)).size < included.length

  const apply = () => {
    if (!canApply) return
    onApply(
      included.map((r) => ({ flavorId: r.selectedId!, amount: round1(rowAmount(r)!) })),
      replace,
    )
  }

  return (
    <Sheet title="音声で記録入力" onClose={onClose}>
      <p className="muted voice-guide">
        {remainingMode
          ? '「ファーヘル ミント 32.5グラム、アフザル アールグレイ 35グラム」のように、フレーバー名と吸った後の残りを続けて話してください。風袋登録済みなら容器込みの値でOKです。'
          : '「ファーヘル ミント 7.5グラム、アフザル アールグレイ 5グラム」のように、フレーバー名と使った量を続けて話してください。'}
        {' '}音声入力は在庫にあるフレーバーだけが対象です。
        シートを開いたまま連続入力がおすすめです。
      </p>
      <VoiceVersionNote />
      {voice.sessionActive && phase !== 'listening' && <VoiceSessionNote />}
      <VoiceErrorNote error={error} />

      {phase === 'ready' && (
        <div className="voice-center">
          <button className="voice-mic-btn" onClick={startListening} aria-label="聞き取り開始">
            <MicIcon />
          </button>
          <p className="muted">{error ? 'もう一度マイクボタンを押してください' : 'マイクボタンを押して話してください'}</p>
        </div>
      )}

      {phase === 'listening' && (
        <div className="voice-center">
          <button className="voice-mic-btn listening" onClick={stopListening} aria-label="聞き取りを止める">
            <MicIcon />
          </button>
          <p className="voice-interim">{interim || '聞き取っています…'}</p>
          <button className="ghost-btn" onClick={stopListening}>止める</button>
        </div>
      )}

      {phase === 'confirm' && (
        <>
          <label className="field-label">聞き取った内容（直せます）</label>
          <div className="row-gap">
            <input
              className="text-input grow" value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={remainingMode
                ? '例: ファーヘル ミント 32.5グラム、アフザル アールグレイ 35グラム'
                : '例: ファーヘル ミント 7.5グラム、アフザル アールグレイ 5グラム'}
            />
            <button className="secondary-btn" onClick={() => applyText(text)}>解析し直す</button>
          </div>

          {rows.length === 0 && (
            <p className="warn">
              在庫に見つかりませんでした。在庫にあるフレーバー名で、もう一度話してください。
            </p>
          )}

          {rows.map((row) => {
            const selected = row.candidates.find((c) => c.flavor.id === row.selectedId)?.flavor ?? null
            const amount = rowAmount(row)
            const target = selected ? defaultOpenedContainer(selected) : undefined
            const tare = target?.tareGrams
            const remainingAfter = amount != null && Number.isFinite(amount)
              ? round1(amount - (tare ?? 0)) : null
            const used = target && remainingAfter != null
              ? round1(target.remaining - remainingAfter) : null
            return (
              <div key={row.key} className={`voice-record-row${row.excluded ? ' excluded' : ''}`}>
                <div className="voice-record-head">
                  <span className="grow">
                    {selected
                      ? <><strong>{selected.name}</strong> <small className="muted">{selected.brand}</small></>
                      : <strong>「{row.query || '（聞き取れず）'}」</strong>}
                  </span>
                  {row.candidates.length === 0 ? (
                    <span className="muted voice-record-exclude">対象外</span>
                  ) : (
                    <button
                      className="ghost-btn voice-record-exclude"
                      onClick={() => patchRow(row.key, { excluded: !row.excluded })}
                    >
                      {row.excluded ? '戻す' : '外す'}
                    </button>
                  )}
                </div>

                {row.candidates.length === 0 && (
                  <p className="warn voice-record-note">
                    在庫に見つかりませんでした。この行は記録に含めません。
                    もう一度話すか、聞き取った内容を直して解析し直してください。
                  </p>
                )}
                {!row.excluded && (row.candidates.length > 1 || (row.candidates.length === 1 && !selected)) && (
                  <>
                    {!selected && (
                      <p className="muted voice-record-note">
                        {row.candidates[0]?.partial || row.candidates.length === 1
                          ? '近い候補があります。どれか選んでください。'
                          : '候補が複数あります。どれか選んでください。'}
                      </p>
                    )}
                    <div className="chip-row voice-record-candidates">
                      {row.candidates.map(({ flavor }) => (
                        <button
                          key={flavor.id} type="button"
                          className={row.selectedId === flavor.id ? 'chip on' : 'chip'}
                          onClick={() => patchRow(row.key, { selectedId: flavor.id })}
                        >
                          {flavor.brand} {flavor.name}（残り{fmtNum(openedRemaining(flavor))}g）
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {!row.excluded && row.candidates.length > 0 && (
                  <div className="voice-record-amount">
                    <label className="field-label voice-record-amount-label">
                      {remainingMode
                        ? (tare != null ? '吸った後の量った値（容器込み）' : '吸った後の残り')
                        : '使った量'}
                    </label>
                    <input
                      className="text-input grams-input" inputMode="decimal" placeholder="例: 7.5"
                      aria-label={remainingMode ? '吸った後の残り（g）' : '使った量（g）'}
                      value={row.amountText}
                      onChange={(e) => patchRow(row.key, { amountText: e.target.value })}
                      onFocus={(e) => e.target.select()}
                    />
                    <span>g</span>
                  </div>
                )}
                {!row.excluded && selected && amount == null && (
                  <p className="warn voice-record-note">数値が聞き取れませんでした。入力してください。</p>
                )}
                {!row.excluded && selected && remainingMode && (
                  !target ? (
                    <p className="warn voice-record-note">
                      開封中の容器がありません。反映後に「使った量で入力」へ切り替えるか、未開封を開けてください。
                    </p>
                  ) : remainingAfter != null && remainingAfter < 0 ? (
                    <p className="warn voice-record-note">
                      量った値が風袋 {fmtNum(tare ?? 0)}g より小さいため、残りがマイナスになってしまいます。値を確認してください。
                    </p>
                  ) : used != null && used < 0 ? (
                    <p className="warn voice-record-note">
                      残り {fmtNum(remainingAfter!)}g が現在の残量 {fmtNum(target.remaining)}g
                      より多いため、このままでは保存できません。値を確認してください。
                    </p>
                  ) : used != null ? (
                    <p className="tare-preview">
                      {tare != null
                        ? `量った値 ${fmtNum(amount!)}g − 風袋 ${fmtNum(tare)}g ＝ 残り ${fmtNum(remainingAfter!)}g → 使った量 ${fmtNum(used)}g`
                        : `残り ${fmtNum(remainingAfter!)}g → 使った量 ${fmtNum(used)}g`}
                    </p>
                  ) : null
                )}
                {!row.excluded && selected && !remainingMode && amount != null &&
                  Number.isFinite(amount) && amount > openedRemaining(selected) && (
                  <p className="muted voice-record-note">
                    現在の残量 {fmtNum(openedRemaining(selected))}g より多い量です。保存時に確認が出ます。
                  </p>
                )}
              </div>
            )
          })}

          {existingCount > 0 && (
            <>
              <label className="field-label">今入っている{existingCount}行はどうしますか</label>
              <div className="seg">
                <button type="button" className={!replace ? 'on' : ''}
                  onClick={() => setReplace(false)}>追加する</button>
                <button type="button" className={replace ? 'on' : ''}
                  onClick={() => setReplace(true)}>置き換える</button>
              </div>
              <p className="muted voice-record-note">
                {replace
                  ? '今の行を消して、音声の内容に入れ替えます。'
                  : remainingMode
                    ? '今の行に足します。同じフレーバーがある場合は残りの値を上書きします。'
                    : '今の行に足します。同じフレーバーがある場合は使った量を合算します。'}
              </p>
            </>
          )}
          {hasDuplicate && (
            <p className="muted voice-record-note">
              同じフレーバーが複数あるため、{remainingMode ? '最後の値を使って1行にまとめます。' : '使った量を合算して1行にまとめます。'}
            </p>
          )}

          <button className="primary-btn" onClick={apply} disabled={!canApply}>
            この内容を記録に入れる
          </button>
          <div className="row-gap">
            <button className="secondary-btn grow" onClick={startListening}>もう一度話す</button>
            <button className="ghost-btn grow" onClick={onClose}>閉じる</button>
          </div>
        </>
      )}
    </Sheet>
  )
}

// メーカーを選ぶシート。件数の多い順に並べ、検索（日本語読みでも可）で
// 絞れるので、メーカーが多くても横スクロールで探さなくてよい。
// 件数は選択中の種類の中の数（種類を選んでいなければ全体の数）。
function BrandPickerSheet({ options, total, activeBrand, leaf, onSelect, onClose }: {
  options: { name: string; count: number }[]
  total: number
  activeBrand: string
  leaf: StockLeaf
  onSelect: (name: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const shown = useMemo(() => {
    if (!query.trim()) return options
    return options
      .map((b) => ({ ...b, rank: brandSearchRank(query, b.name) }))
      .filter((b) => b.rank !== Infinity)
      .sort((a, b) => a.rank - b.rank || b.count - a.count || a.name.localeCompare(b.name))
  }, [options, query])
  return (
    <Sheet title="メーカーを選ぶ" onClose={onClose}>
      <input
        className="text-input" placeholder="メーカーを検索（日本語でも可）"
        value={query} onChange={(e) => setQuery(e.target.value)}
      />
      {leaf && (
        <p className="muted picker-guide">
          件数は「{leafLabel(leaf)}」の中の数です。
        </p>
      )}
      <ul className="picker-list">
        <li>
          <button
            className={`picker-row${activeBrand === '' ? ' on' : ''}`}
            onClick={() => onSelect('')}
          >
            <span className="picker-row-main">
              <span className="picker-row-name">すべてのメーカー</span>
            </span>
            <span className="picker-row-meta">
              <span className="brand-tab-count">{total}</span>
              {activeBrand === '' && <span className="picker-check" aria-hidden="true">✓</span>}
            </span>
          </button>
        </li>
        {shown.map((b) => (
          <li key={b.name}>
            <button
              className={`picker-row${activeBrand === b.name ? ' on' : ''}`}
              onClick={() => onSelect(b.name)}
            >
              <span className="picker-row-main">
                <span className="brand-tab-dot" style={{ background: brandColor(b.name) }} />
                <span className="picker-row-name">{b.name}</span>
              </span>
              <span className="picker-row-meta">
                <span className="brand-tab-count">{b.count}</span>
                {activeBrand === b.name && <span className="picker-check" aria-hidden="true">✓</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="muted picker-empty">
          「{query}」に合うメーカーはありません{leaf ? `（${leafLabel(leaf)}の中）` : ''}。
        </p>
      )}
    </Sheet>
  )
}

// 「開封済み: Golden Layalina」のように接頭辞付きで登録されてしまった
// フレーバーがあるときだけ、在庫画面の先頭に名前の修正案内を出す。
// 容器・残量・記録はそのままに、接頭辞を外してカタログ表記にそろえる。
// 修正後に同名になる既存フレーバーとは容器を統合する（bulkImport.ts）。
function FlavorNameRepairNotice({ state, update }: { state: AppState; update: Update }) {
  // 対象の検出はカタログ読み込みを待たずに即判定して案内を出す
  const preliminary = useMemo(() => summarizeFlavorNameRepairs(state, null), [state])
  if (preliminary.repairs.length === 0) return null
  return <FlavorNameRepairCard state={state} update={update} />
}

// 設定画面用: 常に確認ボタンを置き、対象があればその場で修正できる。
function FlavorNameRepairCheck({ state, update }: { state: AppState; update: Update }) {
  const [checked, setChecked] = useState(false)
  const preliminary = useMemo(() => summarizeFlavorNameRepairs(state, null), [state])
  return (
    <div>
      <h3>名前の修正</h3>
      <p className="muted">
        「開封済み:」などの接頭辞が名前に入ったまま登録されたフレーバーがないか確認します。
      </p>
      <button className="secondary-btn" onClick={() => setChecked(true)}>
        名前の修正を確認
      </button>
      {checked && preliminary.repairs.length === 0 && (
        <p className="muted">修正が必要な名前はありません。</p>
      )}
      {checked && preliminary.repairs.length > 0 && (
        <FlavorNameRepairCard state={state} update={update} />
      )}
    </div>
  )
}

function FlavorNameRepairCard({ state, update }: { state: AppState; update: Update }) {
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null)
  const [repairing, setRepairing] = useState(false)
  useEffect(() => {
    let alive = true
    loadCatalog()
      .then(({ entries }) => { if (alive) setCatalog(entries) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  const summary = useMemo(
    () => summarizeFlavorNameRepairs(state, catalog),
    [state, catalog],
  )
  if (summary.repairs.length === 0) return null

  const repair = async () => {
    if (repairing) return
    setRepairing(true)
    // カタログがまだなら読み込みを待つ。読めなくても接頭辞だけは外して直す
    // （ボタンが「カタログ確認中…」のまま固まらないように）。
    let entries = catalog
    if (!entries) {
      try {
        entries = await Promise.race([
          loadCatalog().then(({ entries: e }) => e),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
        ])
      } catch { entries = null }
    }
    const result = repairFlavorNames(state, entries)
    const msg = result.mergedCount > 0
      ? `名前を修正しました（${result.repairs.length}件、同名${result.mergedCount}件は容器を統合）`
      : `名前を修正しました（${result.repairs.length}件）`
    update(() => result.state, msg, true)
    setRepairing(false)
  }

  return (
    <div className="repair-card">
      <p className="repair-title">名前の修正</p>
      <p className="muted">
        「開封済み:」などの接頭辞や旧ブランド表記が名前に入ったままのフレーバーが{summary.repairs.length}件あります。
        容器・残量・記録はそのままに、カタログの表記と葉の種類にそろえます。
        {summary.mergedCount > 0 && '同名の既存フレーバーとは容器を統合します。'}
      </p>
      <ul className="repair-list">
        {summary.repairs.map((r) => (
          <li key={r.id}>
            <span className="repair-before">{r.beforeBrand}, {r.beforeName}</span>
            <span aria-hidden="true"> → </span>
            <span className="repair-after">{r.afterBrand}, {r.afterName}</span>
            {catalog && (
              <span className="muted">
                {r.matched ? `（${leafLabel(r.leaf)}）` : '（カタログ一致なし）'}
              </span>
            )}
            {r.duplicate && <span className="badge">同名と統合</span>}
          </li>
        ))}
      </ul>
      <button className="primary-btn small" onClick={() => void repair()} disabled={repairing}>
        {repairing ? '修正中…' : catalog ? '名前を修正する' : '名前を修正する（カタログ確認中…）'}
      </button>
    </div>
  )
}

// 1行「ブランド, フレーバー名」を複数行まとめて登録する。
// 同じ行が複数あれば、その数だけ開封中容器を持つ1フレーバーになる。
// 残量は0g（あとで本人が直す）。
// 3つ目に「未開封50g」と書くと未開封容器を1個追加する（同じ行の数だけ箱が増える）。
// 「開封済み: ブランド, 名前」「未開封: ブランド, 名前」のようなAI出力の接頭辞や
// 箇条書き・コードブロックも parseBulkText（bulkImport.ts）で吸収する。
// 登録済みフレーバーへの未開封指定はスキップせず、既存に箱を追加する。
// カタログと照合し、一致すれば正式表記と葉の種類にそろえる。
// 日本語入力（アルファーヘル, ミント / ファーヘル, ダブアポ）でも照合できる。
function BulkRegisterSheet({ state, update, onClose }: {
  state: AppState; update: Update; onClose: () => void
}) {
  const [text, setText] = useState('')
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null)
  const [copied, setCopied] = useState(false)
  const [fileBusy, setFileBusy] = useState(false)
  const [fileMsg, setFileMsg] = useState('')
  const [fileError, setFileError] = useState('')
  // 説明は最初は出さず、ボタンを押したときだけ開く
  const [openHelp, setOpenHelp] = useState<'file' | 'ai' | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { loadCatalog().then(({ entries }) => setCatalog(entries)) }, [])

  // Excel / CSV ファイルを取り込む。読み取った内容はテキスト欄に入れて、
  // プレビューで確認してから登録する（いきなり登録はしない）。
  const importFile = async (file: File) => {
    setFileBusy(true)
    setFileMsg('')
    setFileError('')
    try {
      const { readBulkFile } = await import('./bulkFileImport')
      const result = await readBulkFile(file)
      setText(result.text)
      setFileMsg(
        `「${result.fileName}」から${result.rowCount}行を読み込みました` +
        `${result.skippedHeader ? '（見出し行は読み飛ばしました）' : ''}。` +
        '内容を確認して「登録する」を押してください。',
      )
    } catch (e) {
      setFileError(e instanceof Error ? e.message : 'ファイルの読み取りに失敗しました。')
    } finally {
      setFileBusy(false)
    }
  }

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(BULK_AI_PROMPT)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = BULK_AI_PROMPT
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  const parsed = useMemo(() => {
    const groups = new Map<string, {
      brand: string; name: string; leaf: Leaf; matched: boolean
      source: string; openedCount: number; unopened: number[]
    }>()
    const { rows, invalid } = parseBulkText(text)
    for (const row of rows) {
      const { brand, name, unopenedGrams } = row
      const hit = catalog ? matchCatalog(catalog, brand, name) : null
      const resolvedBrand = hit?.brand ?? brand
      const resolvedName = hit?.name ?? name
      const key = `${normalizeSearch(resolvedBrand)}\n${normalizeSearch(resolvedName)}`
      const ex = groups.get(key) ?? {
        brand: resolvedBrand, name: resolvedName,
        leaf: hit?.leaf ?? ('blonde' as Leaf), matched: !!hit,
        source: `${brand}, ${name}`, openedCount: 0, unopened: [],
      }
      if (unopenedGrams !== null) ex.unopened.push(unopenedGrams)
      else ex.openedCount++
      groups.set(key, ex)
    }
    const existing = new Map(state.flavors.map(
      (f) => [`${normalizeSearch(f.brand)}\n${normalizeSearch(f.name)}`, f]))
    const items = [...groups.entries()].map(([key, v]) => {
      const found = existing.get(key)
      return {
        ...v, key,
        existingId: found?.id ?? null,
        existingFinished: found?.finished ?? false,
      }
    })
    const fresh = items.filter((i) => !i.existingId)
    // 終了済みへの開封中指定はスキップせず再登録として扱い、
    // 残しておいた風袋付き空容器をそのまま開封中容器として使う。
    const additions = items.filter((i) =>
      i.existingId && (i.unopened.length > 0 || (i.existingFinished && i.openedCount > 0)))
    const revivalCount = additions.filter((i) => i.existingFinished).length
    // 登録済みで未開封指定のない行（開封中として書かれた分）はスキップ
    const skipCount = items.filter((i) =>
      i.existingId && !i.existingFinished && i.openedCount > 0).length
    const unopenedBoxes = items.reduce((s, i) => s + i.unopened.length, 0)
    const matchedCount = items.filter((i) => i.matched).length
    return {
      items, fresh, additions, revivalCount, skipCount,
      unopenedBoxes, invalid, matchedCount,
    }
  }, [text, state.flavors, catalog])

  const save = () => {
    const { fresh, additions, revivalCount, skipCount, unopenedBoxes, invalid } = parsed
    const notes: string[] = []
    if (revivalCount > 0) notes.push(`終了済み${revivalCount}件を再登録`)
    if (unopenedBoxes > 0) notes.push(`未開封${unopenedBoxes}箱を追加`)
    if (skipCount > 0) notes.push(`登録済み${skipCount}件はスキップ`)
    if (invalid > 0) notes.push(`読み取れない${invalid}行はスキップ`)
    const didSomething = fresh.length > 0 || additions.length > 0
    const msg = didSomething
      ? `新規${fresh.length}件登録しました${notes.length ? `（${notes.join('、')}）` : ''}`
      : `登録できるものがありませんでした${notes.length ? `（${notes.join('、')}）` : ''}`
    update((s) => {
      if (!didSomething) return s
      const now = Date.now()
      const addById = new Map(additions.map((i) => [i.existingId!, i]))
      const flavors = s.flavors.map((f) => {
        const addition = addById.get(f.id)
        if (!addition) return f
        const containers = [
          ...f.containers,
          ...addition.unopened.map((g) => ({
            id: uid(), gramsEach: g, remaining: g, opened: false,
          })),
        ]
        if (!f.finished) {
          return { ...f, containers, updatedAt: now }
        }
        // 終了済みの再登録。風袋付き空容器が残っていればそれを開封中容器として使い、
        // 足りない分だけ空容器を足す（風袋と中身を分けない）。
        const openedCount = containers.filter((c) => c.opened).length
        const missingOpened = Math.max(0, addition.openedCount - openedCount)
        return {
          ...f,
          brand: addition.brand,
          name: addition.name,
          leaf: addition.leaf,
          finished: false,
          finishWhenEmpty: undefined,
          containers: [
            ...containers,
            ...Array.from({ length: missingOpened }, () => ({
              id: uid(), gramsEach: 50, remaining: 0, opened: true,
            })),
          ],
          updatedAt: now,
        }
      })
      const added: Flavor[] = fresh.map((i, idx) => ({
        id: uid(),
        brand: i.brand,
        name: i.name,
        leaf: i.leaf,
        containers: [
          ...Array.from({ length: i.openedCount }, () => ({
            id: uid(), gramsEach: 50, remaining: 0, opened: true,
          })),
          ...i.unopened.map((g) => ({
            id: uid(), gramsEach: g, remaining: g, opened: false,
          })),
        ],
        sortOrder: s.flavors.length + idx,
        createdAt: now,
        updatedAt: now,
      }))
      return { ...s, flavors: [...flavors, ...added] }
    }, msg, didSomething)
    onClose()
  }

  return (
    <Sheet title="まとめて登録" onClose={onClose}>
      <div className="bulk-legend" aria-label="入力の凡例">
        <div className="bulk-legend-head">1行に1つ書いてください</div>
        <div>
          <code>Al Fakher, Mint</code>
          <span className="bulk-legend-note">→ 開封中として登録</span>
        </div>
        <div>
          <code>Al Fakher, Mint, 未開封50g</code>
          <span className="bulk-legend-note">→ 未開封50gが1箱</span>
        </div>
        <div className="bulk-legend-note">同じ行を2回書くと2つ（2箱）になります</div>
      </div>
      <div className="chip-row">
        <button
          className={openHelp === 'file' ? 'chip on' : 'chip'}
          aria-expanded={openHelp === 'file'}
          onClick={() => setOpenHelp(openHelp === 'file' ? null : 'file')}
        >
          Excel/CSVから取り込む {openHelp === 'file' ? '▴' : '▾'}
        </button>
        <button
          className={openHelp === 'ai' ? 'chip on' : 'chip'}
          aria-expanded={openHelp === 'ai'}
          onClick={() => setOpenHelp(openHelp === 'ai' ? null : 'ai')}
        >
          AIに写真を読ませる {openHelp === 'ai' ? '▴' : '▾'}
        </button>
      </div>
      {openHelp === 'file' && (
        <div className="bulk-help">
          <p className="muted">
            1列目ブランド、2列目フレーバー名、3列目「未開封50g」（数字だけでも可）。
            見出し・残量・メモの列は読み飛ばします。Excelは最初のシートだけ読みます。
          </p>
          <button className="chip" onClick={() => fileInputRef.current?.click()} disabled={fileBusy}>
            {fileBusy ? '読み込み中…' : 'ファイルを選ぶ（Excel/CSV）'}
          </button>
        </div>
      )}
      {openHelp === 'ai' && (
        <div className="bulk-help">
          <p className="muted">
            プロンプトをコピーして、棚や箱の写真と一緒にAIへ送ってください。
            返ってきたリストを下に貼れば登録できます。
          </p>
          <button className="chip" onClick={copyPrompt}>
            {copied ? 'コピーしました' : 'プロンプトをコピー'}
          </button>
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0]
          // 同じファイルを選び直せるよう、選択状態は毎回リセットする
          e.target.value = ''
          if (file) void importFile(file)
        }}
      />
      {fileMsg && <p className="muted">{fileMsg}</p>}
      {fileError && <p className="bulk-file-error">{fileError}</p>}
      <textarea
        className="text-input bulk-textarea"
        rows={10}
        placeholder={'DOZAJ, Jasmine\nMALAKI, White Peach\nBANG BANG, English Man, 未開封50g'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text.trim() && !catalog && <p className="muted">カタログと照合中…</p>}
      {text.trim() && catalog && parsed.items.length > 0 && (
        <ul className="bulk-preview">
          {parsed.items.map((i) => (
            <li key={i.key}>
              <span className={i.matched ? 'badge' : 'badge bulk-unmatched'}>
                {i.matched ? 'カタログ一致' : '一致なし'}
              </span>
              <span className="bulk-preview-name">
                {i.brand}, {i.name}
                {i.matched && `（${leafLabel(i.leaf)}）`}
                {i.source !== `${i.brand}, ${i.name}` && (
                  <span className="muted"> ← {i.source}</span>
                )}
                {!i.matched && <span className="muted">（そのまま登録）</span>}
                {i.existingId && (
                  <span className="muted">
                    {i.existingFinished ? '（終了済み・再登録）' : '（登録済み）'}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {text.trim() && (
        <p className="muted">
          新規{parsed.fresh.length}件を登録します
          {catalog && `（カタログ一致${parsed.matchedCount}件）`}
          {parsed.revivalCount > 0 && `（終了済み${parsed.revivalCount}件を再登録）`}
          {parsed.unopenedBoxes > 0 && `（未開封${parsed.unopenedBoxes}箱を追加）`}
          {parsed.skipCount > 0 && `（登録済み${parsed.skipCount}件はスキップ）`}
          {parsed.invalid > 0 && `（読み取れない${parsed.invalid}行はスキップ）`}
        </p>
      )}
      <button className="primary-btn" onClick={save} disabled={!text.trim()}>
        登録する
      </button>
    </Sheet>
  )
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

interface FlavorFormData {
  brand: string; name: string; leaf: Leaf
  containers: Flavor['containers']
}

function FlavorForm({ title, initial, onClose, onSave }: {
  title: string; initial?: Flavor; onClose: () => void; onSave: (d: FlavorFormData) => void
}) {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [brand, setBrand] = useState(initial?.brand ?? '')
  const [name, setName] = useState(initial?.name ?? '')
  const [leaf, setLeaf] = useState<Leaf>(initial?.leaf ?? 'blonde')
  // 風袋（容器の重さ）。編集時は開封中容器の登録値を初期表示する。
  const initialTareContainer = initial?.containers.find((c) => c.opened && c.tareGrams != null)
  const initialTare = initialTareContainer?.tareGrams
  const initialOpened = initial?.containers.filter((c) => c.opened) ?? []
  // 風袋があるとき、残量欄は「量った値（容器込み）」として扱い、保存時に風袋を引く。
  // 編集時は保存済み残量（風袋引き済み）に風袋を足した値を初期表示し、二重に引かない。
  const [remaining, setRemaining] = useState(
    initial ? String(round1(openedRemaining(initial) + (initialTare ?? 0))) : '')
  const [tare, setTare] = useState(initialTare != null ? String(initialTare) : '')
  // 候補は別シートではなく、入力欄のすぐ下に出す（キーボードに隠れにくい）。
  // フォーカスとは連動させない: キーボードを消しても候補は残り、そこから選べる。
  // 消えるのは、候補を選んだとき・入力を空にしたとき・「閉じる」を押したときだけ。
  const [suggestField, setSuggestField] = useState<'brand' | 'flavor' | null>(null)
  const flavorInputRef = useRef<HTMLInputElement>(null)
  const [unopened, setUnopened] = useState<{ gramsEach: number; count: number }[]>(
    initial ? unopenedSummary(initial) : [])
  const [freeSize, setFreeSize] = useState('')
  // 未開封欄はフォーム下部にあるため、追加結果が画面外に出て気づきにくい。
  // 追加した行を光らせ、欄全体が画面内に収まる位置まで寄せる。
  const unopenedBoxRef = useRef<HTMLDivElement>(null)
  const [lastAdded, setLastAdded] = useState<{ grams: number; at: number } | null>(null)

  useEffect(() => { loadCatalog().then(({ entries }) => setCatalog(entries)) }, [])

  const norm = (s: string) => s.toLowerCase().replace(/[\s\-_]/g, '')
  const brands = useMemo(() => [...new Set(catalog.map((c) => c.brand))].sort(), [catalog])
  const brandSuggestions = useMemo(() => {
    const q = norm(brand)
    // 英語でも日本語（カタカナ・ひらがな・通称の部分一致）でも探せる
    const list = brand.trim()
      ? brands
          .map((b) => ({ b, rank: brandSearchRank(brand, b) }))
          .filter((x) => x.rank !== Infinity)
          .sort((a, b) => a.rank - b.rank || a.b.localeCompare(b.b))
          .map((x) => x.b)
      : brands
    // 英語名と完全一致する候補だけなら、もう確定済みなので出さない
    if (list.length === 1 && norm(list[0]) === q) return []
    return list.slice(0, 30)
  }, [brands, brand])
  const flavorSuggestions = useMemo(() => {
    const q = norm(name)
    // ブランド欄が日本語入力でも、候補が1件に絞れればそのブランドとして扱う
    const resolvedBrand = brands.find((b) => norm(b) === norm(brand))
      ?? (brand.trim() && brandSuggestions.length === 1 ? brandSuggestions[0] : undefined)
    const brandKey = norm(resolvedBrand ?? brand)
    // 英語でも日本語（ミント→Mint、すいか→Watermelon 等）でも探せる
    const matched = catalog
      .map((c) => ({ c, rank: name.trim() ? flavorSearchRank(name, c.brand, c.name) : 0 }))
      .filter((x) => x.rank !== Infinity)
    // 選んだブランドのフレーバーを先に、次に一致の強さ順に並べる
    const sorted = matched.sort((a, b) => {
      const aBrand = brandKey && norm(a.c.brand) === brandKey ? 0 : 1
      const bBrand = brandKey && norm(b.c.brand) === brandKey ? 0 : 1
      if (aBrand !== bBrand) return aBrand - bBrand
      if (a.rank !== b.rank) return a.rank - b.rank
      return a.c.brand.localeCompare(b.c.brand) || a.c.name.localeCompare(b.c.name)
    }).map((x) => x.c)
    // ブランド未選択・未入力のときは全件出さず、入力を促す
    if (!q && !brandKey) return []
    if (sorted.length === 1 && norm(sorted[0].name) === q && norm(sorted[0].brand) === brandKey) return []
    return sorted.slice(0, 50)
  }, [catalog, brand, name, brands, brandSuggestions])
  const selected = catalog.find((c) => norm(c.brand) === norm(brand) && norm(c.name) === norm(name))
  const sizeChips = selected?.sizes ?? []

  const openSuggestions = (field: 'brand' | 'flavor', el: HTMLInputElement) => {
    setSuggestField(field)
    // キーボードが出たあとでも入力欄と候補が見える位置へ寄せる
    window.setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250)
  }
  // 入力中は候補を出し続け、入力を空にしたら閉じる（再度タップすれば開く）
  const changeBrand = (v: string) => {
    setBrand(v)
    setSuggestField(v.trim() ? 'brand' : null)
  }
  const changeName = (v: string) => {
    setName(v)
    setSuggestField(v.trim() ? 'flavor' : null)
  }
  const chooseBrand = (b: string) => {
    setBrand(b)
    // 別ブランドのフレーバー名が残っていたら消して、選び直しやすくする
    if (name && !catalog.some((c) => norm(c.brand) === norm(b) && norm(c.name) === norm(name))) {
      setName('')
    }
    setSuggestField('flavor')
    window.setTimeout(() => flavorInputRef.current?.focus(), 50)
  }
  const chooseFlavor = (c: CatalogEntry) => {
    setBrand(c.brand)
    setName(c.name)
    setLeaf(c.leaf)
    setSuggestField(null)
    flavorInputRef.current?.blur()
  }

  const addUnopened = (grams: number) => {
    if (!(grams > 0)) return
    setUnopened((u) => {
      const ex = u.find((x) => x.gramsEach === grams)
      if (ex) return u.map((x) => x.gramsEach === grams ? { ...x, count: x.count + 1 } : x)
      return [...u, { gramsEach: grams, count: 1 }].sort((a, b) => a.gramsEach - b.gramsEach)
    })
    setLastAdded({ grams, at: Date.now() })
    // 追加した行・合計が見える位置まで寄せる（既に見えていれば動かない）
    window.setTimeout(() =>
      unopenedBoxRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60)
  }
  const unopenedTotalBoxes = unopened.reduce((a, u) => a + u.count, 0)
  const unopenedTotalGrams = unopened.reduce((a, u) => a + u.gramsEach * u.count, 0)

  // 風袋が入っている間は、残量欄の値を容器込みの量った値として扱う
  const tareValue = Number(tare)
  const hasTare = tare.trim() !== '' && Number.isFinite(tareValue) && tareValue > 0
  const grossValue = Number(remaining)
  const hasGross = remaining.trim() !== '' && Number.isFinite(grossValue)
  // 風袋を引いた残量（保存される値）。マイナスなら入力ミスとして保存を止める
  const netRemaining = hasTare ? round1((hasGross ? grossValue : 0) - round1(tareValue)) : null
  const tareOver = netRemaining != null && hasGross && netRemaining < 0

  const changeTare = (v: string) => {
    // 風袋の追加・変更・削除では、残量（風袋引き済み）が変わらないよう
    // 残量欄（容器込みの値）を風袋の差分だけ換算し直す。
    // （風袋を足しただけで残量が風袋分減ったり、0にしたら増えたりしない）
    const oldTare = hasTare ? round1(tareValue) : 0
    const parsed = Number(v)
    const newTare = v.trim() !== '' && Number.isFinite(parsed) && parsed > 0
      ? round1(parsed) : 0
    if (hasGross && newTare !== oldTare) {
      setRemaining(String(Math.max(0, round1(grossValue + newTare - oldTare))))
    }
    setTare(v)
  }

  const save = () => {
    if (!brand.trim() || !name.trim() || tareOver) return
    const rem = hasTare
      ? Math.max(0, round1((Number(remaining) || 0) - round1(tareValue)))
      : Math.max(0, round1(Number(remaining) || 0))
    const tareGrams = hasTare ? round1(tareValue) : undefined
    const containers: Flavor['containers'] = []
    if (initial && initialOpened.length > 0) {
      // 編集では既存の開封中容器（複数・風袋・ID）を保持し、
      // 合計残量の差分だけを主容器へ反映する。
      // 名前だけ直した保存で容器が1つに潰れたり風袋が消えたりしない。
      const opened = initialOpened.map((c) => ({ ...c }))
      const delta = round1(rem - openedRemaining(initial))
      if (delta > 0) {
        const main = opened.reduce((best, c) =>
          c.remaining > best.remaining ||
          (c.remaining === best.remaining && c.tareGrams != null && best.tareGrams == null)
            ? c : best, opened[0])
        main.remaining = round1(main.remaining + delta)
      } else if (delta < 0) {
        let left = -delta
        // 風袋なし容器から先に減らし、風袋付き容器の対応を崩しにくくする
        const order = [...opened].sort((a, b) =>
          Number(a.tareGrams != null) - Number(b.tareGrams != null))
        for (const c of order) {
          if (left <= 0) break
          const take = Math.min(c.remaining, left)
          c.remaining = round1(c.remaining - take)
          left = round1(left - take)
        }
      }
      // 風袋欄の値は、元々風袋があった容器（無ければ主容器）へ反映する。
      // 他の容器の風袋はそのまま残す。
      const tareTarget = opened.find((c) => c.id === initialTareContainer?.id)
        ?? opened.reduce((best, c) => (c.remaining > best.remaining ? c : best), opened[0])
      if (tareGrams != null) tareTarget.tareGrams = tareGrams
      else if (initialTareContainer) delete tareTarget.tareGrams
      // 残量0・風袋なしの空容器だけになった場合は、空容器を残さない
      // （風袋がある空容器は次に未開封を開ける容器として残す）
      containers.push(...opened.filter((c) => c.remaining > 0 || c.tareGrams != null))
    } else if (rem > 0 || tareGrams != null) {
      // 新規登録・未開封のみの編集。残量0でも風袋がある場合は、
      // 次に未開封を開ける容器として残す。未開封のみでは空容器を作らない。
      containers.push({
        id: uid(), gramsEach: Math.max(rem, 50), remaining: rem, opened: true,
        ...(tareGrams != null ? { tareGrams } : {}),
      })
    }
    // 未開封が変わっていなければ既存の箱（ID含む）をそのまま残す
    const initialUnopened = initial ? unopenedSummary(initial) : []
    const unopenedUnchanged = initial &&
      initialUnopened.length === unopened.length &&
      initialUnopened.every((u, i) =>
        u.gramsEach === unopened[i].gramsEach && u.count === unopened[i].count)
    if (unopenedUnchanged) {
      containers.push(...initial.containers.filter((c) => !c.opened))
    } else {
      for (const u of unopened) {
        for (let i = 0; i < u.count; i++) {
          containers.push({ id: uid(), gramsEach: u.gramsEach, remaining: u.gramsEach, opened: false })
        }
      }
    }
    onSave({ brand: brand.trim(), name: name.trim(), leaf, containers })
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <label className="field-label" htmlFor="flavor-brand">ブランド</label>
      <input
        id="flavor-brand"
        className="text-input"
        placeholder="ブランド名を入力（日本語でも候補が出ます）"
        value={brand}
        autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false}
        enterKeyHint="next"
        onChange={(e) => changeBrand(e.target.value)}
        onFocus={(e) => openSuggestions('brand', e.currentTarget)}
        onClick={(e) => openSuggestions('brand', e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); flavorInputRef.current?.focus() }
        }}
      />
      {suggestField === 'brand' && brandSuggestions.length > 0 && (
        <ul className="suggest-list">
          <li className="suggest-head">
            <span>ブランド候補</span>
            <button type="button" className="suggest-close" onClick={() => setSuggestField(null)}>閉じる</button>
          </li>
          {brandSuggestions.map((b) => (
            <li key={b}>
              <button type="button" onClick={() => chooseBrand(b)}>
                <span className="dot" style={{ background: brandColor(b) }} />{b}
              </button>
            </li>
          ))}
        </ul>
      )}

      <label className="field-label" htmlFor="flavor-name">フレーバー</label>
      <input
        id="flavor-name"
        ref={flavorInputRef}
        className="text-input"
        placeholder="フレーバー名を入力（日本語でも候補が出ます）"
        value={name}
        autoComplete="off" autoCorrect="off" autoCapitalize="words" spellCheck={false}
        enterKeyHint="done"
        onChange={(e) => changeName(e.target.value)}
        onFocus={(e) => openSuggestions('flavor', e.currentTarget)}
        onClick={(e) => openSuggestions('flavor', e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
        }}
      />
      {suggestField === 'flavor' && flavorSuggestions.length > 0 && (
        <ul className="suggest-list">
          <li className="suggest-head">
            <span>フレーバー候補</span>
            <button type="button" className="suggest-close" onClick={() => setSuggestField(null)}>閉じる</button>
          </li>
          {flavorSuggestions.map((c) => (
            <li key={`${c.brand}-${c.name}`}>
              <button type="button" onClick={() => chooseFlavor(c)}>
                <span className="dot" style={{ background: brandColor(c.brand) }} />
                {c.name}<small className="muted"> {c.brand}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted suggest-note">候補にない名前は、そのまま手入力で保存できます。</p>

      <label className="field-label">葉の種類</label>
      <div className="seg leaf-seg">
        <button className={leaf === 'blonde' ? 'on' : ''} onClick={() => setLeaf('blonde')}>ブロンド</button>
        <button className={leaf === 'dark' ? 'on' : ''} onClick={() => setLeaf('dark')}>ダーク</button>
        <button className={leaf === 'cigar' ? 'on' : ''} onClick={() => setLeaf('cigar')}>シガー</button>
        <button className={leaf === 'nonnicotine' ? 'on' : ''} onClick={() => setLeaf('nonnicotine')}>ノンニコチン</button>
      </div>

      <label className="field-label">
        {hasTare ? '量った値（容器込み・g）' : '開封中の残量（g）'}
      </label>
      <input className="text-input" type="number" inputMode="decimal"
        placeholder={hasTare ? '例: 57.5（容器込みでOK）' : '例: 32.5'}
        value={remaining} onChange={(e) => setRemaining(e.target.value)} />

      <label className="field-label" htmlFor="flavor-tare">風袋（容器の重さ）g（任意）</label>
      <input
        id="flavor-tare"
        className="text-input tare-input"
        type="number" inputMode="decimal" placeholder="例: 25"
        value={tare}
        onChange={(e) => changeTare(e.target.value)}
        onFocus={(e) => window.setTimeout(() =>
          e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 250)}
      />
      {hasTare && hasGross ? (
        <p className={tareOver ? 'tare-preview over' : 'tare-preview'}
          role={tareOver ? 'alert' : undefined}>
          {tareOver
            ? `量った値 ${round1(grossValue)}g − 風袋 ${round1(tareValue)}g ＝ ${netRemaining}g になってしまいます。値を確認してください。`
            : `量った値 ${round1(grossValue)}g − 風袋 ${round1(tareValue)}g ＝ 残量 ${netRemaining}g で保存します`}
          {!tareOver && netRemaining === 0 &&
            '（風袋を登録した空の容器として残ります）'}
        </p>
      ) : (
        <p className="muted tare-note">
          {hasTare
            ? '上の欄に、容器込みで量った値を入れてください。'
            : '風袋を入れると、上の欄は容器込みで量った値でOKになります。'}
        </p>
      )}
      {initialOpened.length > 1 && (
        <p className="muted tare-note">
          開封中の容器が{initialOpened.length}つあります。残量は合計で表示し、
          風袋は最初に登録された容器の値です。容器ごとの内訳はそのまま残ります。
        </p>
      )}

      <div className="unopened-box" ref={unopenedBoxRef}>
        <div className="unopened-head">
          <span className="unopened-title">未開封ストック</span>
          {/* 追加済みの合計を常時表示。変わるたびに key でアニメーションを再生する */}
          <span
            key={`${unopenedTotalBoxes}-${unopenedTotalGrams}`}
            className={unopenedTotalBoxes > 0 ? 'unopened-summary on' : 'unopened-summary'}
          >
            {unopenedTotalBoxes > 0
              ? `${unopened.map((u) => `${u.gramsEach}g×${u.count}`).join('、')}（計${unopenedTotalBoxes}箱）`
              : 'まだなし'}
          </span>
        </div>
        {sizeChips.length > 0 && (
          <div className="chip-row">
            {sizeChips.map((s) => {
              const count = unopened.find((u) => u.gramsEach === s.grams)?.count ?? 0
              return (
                <button key={s.grams} className={count > 0 ? 'chip on' : 'chip'}
                  onClick={() => addUnopened(s.grams)}>
                  {s.grams}g{s.price ? ` ¥${s.price.toLocaleString()}` : ''} ＋1箱
                  {count > 0 && <span className="chip-count">×{count}</span>}
                </button>
              )
            })}
          </div>
        )}
        <div className="row-gap">
          <input className="text-input grow" type="number" inputMode="decimal" placeholder="内容量を自由入力 (g)"
            value={freeSize} onChange={(e) => setFreeSize(e.target.value)}
            onFocus={() => window.setTimeout(() =>
              unopenedBoxRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 250)} />
          <button className="ghost-btn" onClick={() => { addUnopened(Number(freeSize)); setFreeSize('') }}>1箱足す</button>
        </div>
        {unopened.length > 0 ? (
          <ul className="unopened-list">
            {unopened.map((u) => (
              // 同じサイズを続けて足したときも光るよう、追加時刻を key に含める
              <li key={`${u.gramsEach}-${lastAdded?.grams === u.gramsEach ? lastAdded.at : 0}`}
                className={lastAdded?.grams === u.gramsEach ? 'just-added' : ''}>
                <span>{u.gramsEach}g × {u.count}箱</span>
                <span>
                  <button className="mini-btn" onClick={() =>
                    setUnopened((list) => list.map((x) => x.gramsEach === u.gramsEach ? { ...x, count: x.count - 1 } : x).filter((x) => x.count > 0))
                  }>−</button>
                  <button className="mini-btn" onClick={() => addUnopened(u.gramsEach)}>＋</button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted unopened-empty">上のボタンか自由入力で、未開封の箱を足せます。</p>
        )}
      </div>

      <div className="form-actions">
        {unopenedTotalBoxes > 0 && (
          <div key={`${unopenedTotalBoxes}-${unopenedTotalGrams}`} className="form-actions-note">
            未開封 {unopened.map((u) => `${u.gramsEach}g×${u.count}`).join('、')} も一緒に保存
          </div>
        )}
        <button className="primary-btn" onClick={save}
          disabled={!brand.trim() || !name.trim() || tareOver}>保存</button>
      </div>
    </Sheet>
  )
}

// 残量変更の反映（詳細画面・在庫画面の両方から使う）。
// containerId がある場合はその開封中容器だけを書き換え、
// ない場合（開封中容器が無い）は新しい開封中容器として増やす。
function applyRemainingChange(
  update: Update, flavor: Flavor, newRemaining: number, reason: string, containerId?: string,
) {
  const target = containerId
    ? flavor.containers.find((c) => c.id === containerId)
    : undefined
  const current = target ? target.remaining : openedRemaining(flavor)
  const delta = round1(newRemaining - current)
  update((s) => ({
    ...s,
    flavors: s.flavors.map((f) => {
      if (f.id !== flavor.id) return f
      if (target) {
        return {
          ...f, updatedAt: Date.now(),
          containers: f.containers.map((c) =>
            c.id === target.id ? { ...c, remaining: newRemaining } : c),
        }
      }
      return delta >= 0 ? restoreTo(f, delta) : deductFrom(f, -delta)
    }),
    history: [...s.history, { id: uid(), flavorId: flavor.id, at: Date.now(), delta, reason }],
  }), `${flavor.name} の残量を ${newRemaining}g にしました`, true)
}

// 使い切り終了予定に回す。未開封ストックや購入予定がある場合は
// 矛盾しないよう確認を出し、購入予定は外す（未開封も含めて使い切ったら終了）。
function markFinishWhenEmpty(update: Update, flavor: Flavor, hasPlan: boolean) {
  const unopened = unopenedBoxes(flavor).length
  const notes: string[] = []
  if (unopened > 0) {
    notes.push(`未開封が${unopened}箱あります。未開封も含めて使い切ったら終了し、棚から消えます。`)
  }
  if (hasPlan) notes.push('購入予定からは外します。')
  if (notes.length > 0 &&
    !confirm(`「${flavor.name}」を使い切り終了予定にしますか？\n${notes.join('\n')}`)) {
    return
  }
  update((s) => ({
    ...s,
    flavors: s.flavors.map((f) => f.id === flavor.id
      ? { ...f, finishWhenEmpty: true, updatedAt: Date.now() }
      : f),
    plans: s.plans.filter((p) => p.flavorId !== flavor.id),
  }), totalGrams(flavor) <= 0 ? undefined : '使い切り終了予定にしました', true)
}

function unmarkFinishWhenEmpty(update: Update, flavor: Flavor) {
  update((s) => ({
    ...s,
    flavors: s.flavors.map((f) => f.id === flavor.id
      ? { ...f, finishWhenEmpty: undefined, updatedAt: Date.now() }
      : f),
  }), '使い切り予定を解除しました', true)
}

function FlavorDetail({ flavor, state, update, canSendStats, onBack }: {
  flavor: Flavor; state: AppState; update: Update; canSendStats: boolean; onBack: () => void
}) {
  const [menu, setMenu] = useState(false)
  const [modal, setModal] = useState<'remaining' | 'open' | 'add' | 'edit' | null>(null)
  const [editingSession, setEditingSession] = useState<Session | null>(null)
  const remaining = openedRemaining(flavor)
  const summary = unopenedSummary(flavor)
  const splitTare = splitTareContainers(flavor)
  const history = state.history.filter((h) => h.flavorId === flavor.id).slice(-8).reverse()
  // このフレーバーを使った記録（新しい順に最大5件）
  const recentUses = state.sessions
    .filter((s) => s.items.some((i) => i.flavorId === flavor.id))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 5)

  const patch = (fn: (f: Flavor) => Flavor, msg?: string, undoable = false) =>
    update((s) => ({ ...s, flavors: s.flavors.map((f) => f.id === flavor.id ? fn(f) : f) }), msg, undoable)

  return (
    <section>
      <div className="detail-head">
        <button className="ghost-btn" onClick={onBack}>← 在庫</button>
        <div className="menu-wrap">
          <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="メニュー">…</button>
          {menu && (
            <div className="menu">
              <button onClick={() => { setMenu(false); setModal('edit') }}>編集</button>
              <button className="danger" onClick={() => {
                setMenu(false)
                if (confirm(`「${flavor.name}」を削除しますか？過去の記録は名前を残して保持されます。`)) {
                  update((s) => ({ ...s, flavors: s.flavors.filter((f) => f.id !== flavor.id) }), '削除しました', true)
                  onBack()
                }
              }}>削除</button>
            </div>
          )}
        </div>
      </div>
      <h2 className="detail-name">{flavor.name}</h2>
      <p className="muted">
        <span className="dot" style={{ background: brandColor(flavor.brand) }} /> {flavor.brand}
        {' '}・{leafLabel(flavor.leaf)}
      </p>
      <div className="detail-stats">
        <div><span className="big-grams">{remaining}<small>g</small></span><span className="muted"> 開封中</span></div>
        <div className="muted">
          未開封: {summary.length ? summary.map((u) => `${u.gramsEach}g×${u.count}`).join('、') : 'なし'}
        </div>
        {summary.length > 0 && (
          <div className="muted">総量 {totalGrams(flavor)}g（未開封 {unopenedGrams(flavor)}g含む）</div>
        )}
        {isLowStock(flavor, state.settings.lowStockThreshold) && <span className="low-chip">残りわずか</span>}
        {flavor.finishWhenEmpty && (
          <div>
            <span className="finish-chip">使い切り予定</span>
            <span className="muted"> 買い足し候補には出ません。残量が0になると棚から消えます。風袋は次回用に残ります。</span>
          </div>
        )}
        {flavor.finished && (
          <div>
            <span className="finish-chip">終了済み</span>
            <span className="muted"> 使い切って終了しました。</span>
          </div>
        )}
        {flavor.containers.some((c) => c.opened && c.tareGrams != null) && (
          <div className="muted">
            容器の重さ: {flavor.containers.filter((c) => c.opened && c.tareGrams != null)
              .map((c) => `${c.tareGrams}g`).join('、')}（残量変更で風袋引きできます）
          </div>
        )}
      </div>

      {splitTare && (
        <div className="repair-card">
          <p className="repair-title">容器が分かれています</p>
          <p className="muted">
            残り{fmtNum(splitTare.filledNoTare.remaining)}gの容器と、
            風袋{fmtNum(splitTare.emptyTare.tareGrams ?? 0)}gの空容器に分かれています。
            まとめると、容器込みで量った値から残量を計算できるようになります。
            残量・未開封・記録は変わりません。
          </p>
          <button
            className="primary-btn small"
            onClick={() => patch(
              (f) => mergeSplitTareContainer(f),
              '容器をまとめました',
              true,
            )}
          >
            風袋のある容器にまとめる
          </button>
        </div>
      )}

      <button className="primary-btn big" onClick={() => setModal('remaining')}>残量を変更</button>
      <div className="row-gap">
        <button className="secondary-btn grow" disabled={summary.length === 0} onClick={() => setModal('open')}>未開封を開ける</button>
        <button className="secondary-btn grow" onClick={() => setModal('add')}>未開封を追加</button>
      </div>
      {!flavor.finished && (
        <div className="row-gap">
          {flavor.finishWhenEmpty ? (
            <button className="ghost-btn" onClick={() => unmarkFinishWhenEmpty(update, flavor)}>
              使い切り予定を解除
            </button>
          ) : (
            <>
              <button className="ghost-btn" onClick={() =>
                update((s) => ({
                  ...s,
                  plans: [...s.plans, {
                    id: uid(), flavorId: flavor.id, brand: flavor.brand, name: flavor.name,
                    gramsEach: summary[0]?.gramsEach ?? 50, quantity: 1, createdAt: Date.now(),
                  }],
                }), '買い足しに追加しました')
              }>買い足しに追加</button>
              <button className="ghost-btn" onClick={() =>
                markFinishWhenEmpty(
                  update, flavor,
                  state.plans.some((p) => p.flavorId === flavor.id),
                )
              }>使い切り終了予定にする</button>
            </>
          )}
        </div>
      )}

      <h3>最近の使用</h3>
      {recentUses.length === 0 ? (
        <p className="muted">まだ記録がありません</p>
      ) : (
        <ul className="usage-list">
          {recentUses.map((s) => {
            const used = round1(s.items
              .filter((i) => i.flavorId === flavor.id)
              .reduce((sum, i) => sum + i.grams, 0))
            const others = s.items.filter((i) => i.flavorId !== flavor.id)
            return (
              <li key={s.id}>
                <button
                  className="usage-row"
                  onClick={() => setEditingSession(s)}
                  aria-label={`${new Date(s.createdAt).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })}の記録を編集`}
                >
                  <span className="usage-head">
                    <span className="muted">
                      {new Date(s.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span className="usage-grams">{fmtNum(used)}g</span>
                    {s.rating > 0 && <span className="usage-stars">★{s.rating}</span>}
                  </span>
                  <span className="muted">
                    {others.length
                      ? `＋ ${others.map((i) => `${i.name} ${fmtNum(i.grams)}g`).join(' / ')}`
                      : '単体'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {history.length > 0 && (
        <>
          <h3>変更履歴</h3>
          <ul className="history-list">
            {history.map((h) => (
              <li key={h.id}>
                <span>{new Date(h.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <span>{h.delta > 0 ? '+' : ''}{h.delta}g</span>
                <span className="muted">{h.reason}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {modal === 'remaining' && (
        <RemainingSheet flavor={flavor} onClose={() => setModal(null)}
          onSave={(newRemaining, reason, containerId) => {
            applyRemainingChange(update, flavor, newRemaining, reason, containerId)
            setModal(null)
          }}
          onSaveTare={(containerId, tareGrams) => {
            patch((f) => ({
              ...f,
              containers: f.containers.map((c) =>
                c.id === containerId ? { ...c, tareGrams } : c),
            }), tareGrams == null ? '容器の重さを消しました' : `容器の重さを ${tareGrams}g で登録しました`)
          }} />
      )}

      {modal === 'open' && (
        <OpenBoxSheet flavor={flavor} onClose={() => setModal(null)}
          onOpen={(gramsEach, mode) => {
            const discarded = mode === 'replace' ? openedRemaining(flavor) : 0
            update((s) => ({
              ...s,
              flavors: s.flavors.map((f) => f.id === flavor.id
                ? openUnopenedBox(f, gramsEach, mode === 'replace')
                : f),
              history: discarded > 0
                ? [...s.history, {
                    id: uid(), flavorId: flavor.id, at: Date.now(),
                    delta: -discarded, reason: '未開封を開けて入れ替えた',
                  }]
                : s.history,
            }), `${gramsEach}g の箱を開けました`, true)
            setModal(null)
          }} />
      )}

      {modal === 'add' && (
        <AddUnopenedSheet flavor={flavor} onClose={() => setModal(null)}
          onAdd={(list) => {
            patch((f) => ({
              ...f, updatedAt: Date.now(),
              containers: [...f.containers, ...list.flatMap((u) =>
                Array.from({ length: u.count }, () => ({
                  id: uid(), gramsEach: u.gramsEach, remaining: u.gramsEach, opened: false,
                })))],
            }), '未開封を追加しました', true)
            setModal(null)
          }} />
      )}

      {modal === 'edit' && (
        <FlavorForm title="フレーバーを編集" initial={flavor} onClose={() => setModal(null)}
          onSave={(data) => {
            patch((f) => ({ ...f, ...data, updatedAt: Date.now() }), '保存しました')
            setModal(null)
          }} />
      )}

      {editingSession && (
        <SessionForm
          state={state} update={update}
          template={editingSession}
          isEdit
          onClose={() => setEditingSession(null)}
          onSave={(draft, deduct, adjustments, openShortages) => {
            applySessionSave(update, draft, editingSession, deduct, adjustments, openShortages)
            if (canSendStats && state.settings.statsOptIn) {
              void insertStatsEvents(draft).catch(() => { /* 集計送信の失敗は無視 */ })
            }
            setEditingSession(null)
          }}
        />
      )}
    </section>
  )
}

function RemainingSheet({ flavor, onClose, onSave, onSaveTare }: {
  flavor: Flavor; onClose: () => void
  onSave: (newRemaining: number, reason: string, containerId?: string) => void
  onSaveTare: (containerId: string, tareGrams: number | undefined) => void
}) {
  const opened = flavor.containers.filter((c) => c.opened)
  const [containerId, setContainerId] = useState<string | undefined>(
    defaultOpenedContainer(flavor)?.id)
  const target = opened.find((c) => c.id === containerId) ?? defaultOpenedContainer(flavor)
  const current = target ? target.remaining : 0
  const tare = target?.tareGrams
  const [mode, setMode] = useState<'direct' | 'delta'>('direct')
  const [direct, setDirect] = useState(String(current))
  // 風袋登録済みなら「量った値（容器込み）」で入力する。初期値は残量＋風袋。
  const [measured, setMeasured] = useState(
    tare != null ? String(round1(current + tare)) : '')
  const [delta, setDelta] = useState('0')
  const [reason, setReason] = useState('量り直した')
  const [tareEditing, setTareEditing] = useState(false)
  const [tareInput, setTareInput] = useState(tare != null ? String(tare) : '')

  const selectContainer = (id: string) => {
    setContainerId(id)
    const c = opened.find((x) => x.id === id)
    setDirect(String(c?.remaining ?? 0))
    setMeasured(c?.tareGrams != null ? String(round1((c?.remaining ?? 0) + c.tareGrams)) : '')
    setTareInput(c?.tareGrams != null ? String(c.tareGrams) : '')
    setTareEditing(false)
    setDelta('0')
  }

  const useMeasured = mode === 'direct' && tare != null
  const next = mode === 'delta'
    ? Math.max(0, round1(current + (Number(delta) || 0)))
    : useMeasured
      ? Math.max(0, round1((Number(measured) || 0) - tare))
      : Math.max(0, round1(Number(direct) || 0))
  const diff = round1(next - current)
  // 量った値が風袋未満は入力ミスとして保存を止める（黙って0gにしない）
  const measuredUnderTare = useMeasured && measured.trim() !== '' &&
    Number.isFinite(Number(measured)) && round1(Number(measured) - tare) < 0
  // 空容器を選んで残量を入れると、他の容器の分と合わせて総量が増える
  const otherFilled = opened.some((c) => c.id !== target?.id && c.remaining > 0)
  const emptyTargetWarning = Boolean(target) && current <= 0 && next > 0 && otherFilled

  const adjust = (d: number) => {
    if (mode === 'delta') setDelta(String(round1((Number(delta) || 0) + d)))
    else if (useMeasured) setMeasured(String(Math.max(0, round1((Number(measured) || 0) + d))))
    else setDirect(String(Math.max(0, round1((Number(direct) || 0) + d))))
  }

  const saveTare = () => {
    if (!target) return
    const v = Number(tareInput)
    if (!Number.isFinite(v) || v < 0) return
    // 風袋0gは未登録として扱う（画面ごとに意味がずれないように）
    onSaveTare(target.id, v > 0 ? round1(v) : undefined)
    setMeasured(v > 0 ? String(round1(current + round1(v))) : '')
    if (v <= 0) setDirect(String(current))
    setTareEditing(false)
  }

  return (
    <Sheet title={`${flavor.name} の残量`} onClose={onClose}>
      {opened.length > 1 && (
        <>
          <label className="field-label">対象の容器</label>
          <div className="chip-row">
            {opened.map((c, i) => (
              <button
                key={c.id}
                className={target?.id === c.id ? 'chip on' : 'chip'}
                onClick={() => selectContainer(c.id)}
              >容器{i + 1}（{c.remaining}g）</button>
            ))}
          </div>
        </>
      )}
      <div className="seg">
        <button className={mode === 'direct' ? 'on' : ''} onClick={() => setMode('direct')}>残量を直接入力</button>
        <button className={mode === 'delta' ? 'on' : ''} onClick={() => setMode('delta')}>増減で入力</button>
      </div>

      {mode === 'direct' ? (
        useMeasured ? (
          <>
            <label className="field-label">量った値（容器込み・g）</label>
            <input className="text-input big-input" type="number" inputMode="decimal" autoFocus
              value={measured} onChange={(e) => setMeasured(e.target.value)}
              onFocus={(e) => e.target.select()} />
            <p className="muted">容器の重さ {tare}g を引いて、残量 {next}g になります。</p>
          </>
        ) : (
          <>
            <label className="field-label">はかりの数字（g）</label>
            <input className="text-input big-input" type="number" inputMode="decimal" autoFocus
              value={direct} onChange={(e) => setDirect(e.target.value)}
              onFocus={(e) => e.target.select()} />
          </>
        )
      ) : (
        <>
          <label className="field-label">増減（g）</label>
          <input className="text-input big-input" type="number" inputMode="decimal" autoFocus
            value={delta} onChange={(e) => setDelta(e.target.value)}
            onFocus={(e) => e.target.select()} />
        </>
      )}

      <div className="chip-row">
        {[-10, -5, -1, 1, 5, 10].map((d) => (
          <button key={d} className="chip" onClick={() => adjust(d)}>{d > 0 ? `+${d}` : d}g</button>
        ))}
      </div>

      <p className="preview">残量 {current}g → {next}g（{diff > 0 ? '+' : ''}{diff}g）になります</p>
      {measuredUnderTare && (
        <p className="warn">量った値が容器の重さ（{tare}g）未満です。値を確認してください。</p>
      )}
      {emptyTargetWarning && (
        <p className="warn">他の容器にも残量があります。この空容器に残量を入れると、合計がその分増えます。</p>
      )}
      {current <= 0 && next > 0 && unopenedBoxes(flavor).length > 0 && (
        <p className="warn">未開封ストックがあります。未開封を開けた分なら、先に「未開封を開ける」を使うと二重に増えません。</p>
      )}

      {target && (
        tareEditing ? (
          <div className="tare-row">
            <label className="field-label">容器（タッパー）の重さ（g）</label>
            <div className="row-gap">
              <input className="text-input grow" type="number" inputMode="decimal" autoFocus
                placeholder="空の容器を量った値" value={tareInput}
                onChange={(e) => setTareInput(e.target.value)}
                onFocus={(e) => e.target.select()} />
              <button className="secondary-btn" disabled={tareInput.trim() === ''} onClick={saveTare}>登録</button>
              <button className="ghost-btn" onClick={() => setTareEditing(false)}>やめる</button>
            </div>
            {tare != null && (
              <button className="ghost-btn danger" onClick={() => {
                onSaveTare(target.id, undefined)
                setTareInput('')
                setTareEditing(false)
              }}>容器の重さの登録を消す</button>
            )}
          </div>
        ) : (
          <button className="bulk-link" onClick={() => {
            setTareInput(tare != null ? String(tare) : '')
            setTareEditing(true)
          }}>
            {tare != null
              ? `容器の重さ ${tare}g（変更する）`
              : '容器の重さ（風袋）を登録すると、容器込みで量って入力できます'}
          </button>
        )
      )}

      <label className="field-label">理由</label>
      <div className="chip-row">
        {['使った', '量り直した', '捨てた', '補充した'].map((r) => (
          <button key={r} className={reason === r ? 'chip on' : 'chip'} onClick={() => setReason(r)}>{r}</button>
        ))}
      </div>
      {reason === '使った' && (
        <p className="warn">「使った」で減らした分を、あとでミックス記録でも引くと二重に減ります。記録する場合は理由を「量り直した」にしてください。</p>
      )}

      <button className="primary-btn" disabled={measuredUnderTare}
        onClick={() => onSave(next, reason, target?.id)}>反映する</button>
    </Sheet>
  )
}

function OpenBoxSheet({ flavor, onClose, onOpen }: {
  flavor: Flavor; onClose: () => void; onOpen: (gramsEach: number, mode: 'combine' | 'replace') => void
}) {
  const summary = unopenedSummary(flavor)
  const [size, setSize] = useState(summary[0]?.gramsEach ?? 0)
  const [mode, setMode] = useState<'combine' | 'replace'>('combine')
  const remaining = openedRemaining(flavor)
  const emptyTare = flavor.containers.find((c) =>
    c.opened && c.remaining <= 0 && c.tareGrams != null)
  return (
    <Sheet title="未開封を開ける" onClose={onClose}>
      <label className="field-label">開けるサイズ</label>
      <div className="chip-row">
        {summary.map((u) => (
          <button key={u.gramsEach} className={size === u.gramsEach ? 'chip on' : 'chip'}
            onClick={() => setSize(u.gramsEach)}>{u.gramsEach}g（{u.count}箱）</button>
        ))}
      </div>
      {emptyTare && (
        <p className="muted">
          風袋{fmtNum(emptyTare.tareGrams ?? 0)}gを登録した空の容器に入れます。
        </p>
      )}
      {remaining > 0 && (
        <>
          <label className="field-label">開封中の残り {remaining}g はどうしますか</label>
          <div className="seg">
            <button className={mode === 'combine' ? 'on' : ''} onClick={() => setMode('combine')}>合わせる</button>
            <button className={mode === 'replace' ? 'on' : ''} onClick={() => setMode('replace')}>入れ替える</button>
          </div>
        </>
      )}
      <button className="primary-btn" disabled={!size} onClick={() => onOpen(size, mode)}>開ける</button>
    </Sheet>
  )
}

function AddUnopenedSheet({ flavor, onClose, onAdd }: {
  flavor: Flavor; onClose: () => void
  onAdd: (list: { gramsEach: number; count: number }[]) => void
}) {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [list, setList] = useState<{ gramsEach: number; count: number }[]>([])
  const [freeSize, setFreeSize] = useState('')
  useEffect(() => { loadCatalog().then(({ entries }) => setCatalog(entries)) }, [])
  const entry = catalog.find((c) => c.brand === flavor.brand && c.name === flavor.name)

  const add = (grams: number) => {
    if (!(grams > 0)) return
    setList((l) => {
      const ex = l.find((x) => x.gramsEach === grams)
      return ex
        ? l.map((x) => x.gramsEach === grams ? { ...x, count: x.count + 1 } : x)
        : [...l, { gramsEach: grams, count: 1 }].sort((a, b) => a.gramsEach - b.gramsEach)
    })
  }

  const totalBoxes = list.reduce((a, u) => a + u.count, 0)
  return (
    <Sheet title="未開封を追加" onClose={onClose}>
      <div className="unopened-head">
        <span className="unopened-title">追加する箱</span>
        <span key={totalBoxes} className={totalBoxes > 0 ? 'unopened-summary on' : 'unopened-summary'}>
          {totalBoxes > 0
            ? `${list.map((u) => `${u.gramsEach}g×${u.count}`).join('、')}（計${totalBoxes}箱）`
            : 'まだなし'}
        </span>
      </div>
      {entry && entry.sizes.length > 0 && (
        <div className="chip-row">
          {entry.sizes.map((s) => {
            const count = list.find((u) => u.gramsEach === s.grams)?.count ?? 0
            return (
              <button key={s.grams} className={count > 0 ? 'chip on' : 'chip'} onClick={() => add(s.grams)}>
                {s.grams}g{s.price ? ` ¥${s.price.toLocaleString()}` : ''} ＋1箱
                {count > 0 && <span className="chip-count">×{count}</span>}
              </button>
            )
          })}
        </div>
      )}
      <div className="row-gap">
        <input className="text-input grow" type="number" inputMode="decimal" placeholder="内容量を自由入力 (g)"
          value={freeSize} onChange={(e) => setFreeSize(e.target.value)} />
        <button className="ghost-btn" onClick={() => { add(Number(freeSize)); setFreeSize('') }}>1箱足す</button>
      </div>
      {list.map((u) => (
        <div key={u.gramsEach} className="unopened-row">
          <span>{u.gramsEach}g × {u.count}箱</span>
          <span>
            <button className="mini-btn" onClick={() =>
              setList((l) => l.map((x) => x.gramsEach === u.gramsEach ? { ...x, count: x.count - 1 } : x).filter((x) => x.count > 0))}>−</button>
            <button className="mini-btn" onClick={() => add(u.gramsEach)}>＋</button>
          </span>
        </div>
      ))}
      <button className="primary-btn" disabled={list.length === 0} onClick={() => onAdd(list)}>追加する</button>
    </Sheet>
  )
}

function presetUsage(state: AppState, kind: 'heat' | 'hagal') {
  const counts = new Map<string, { count: number; last: number }>()
  for (const s of state.sessions) {
    const name = kind === 'heat' ? s.heat : s.hagal
    if (!name) continue
    const cur = counts.get(name) ?? { count: 0, last: 0 }
    cur.count++
    cur.last = Math.max(cur.last, s.createdAt)
    counts.set(name, cur)
  }
  return counts
}

function sortedPresets(state: AppState, kind: 'heat' | 'hagal'): Preset[] {
  const usage = presetUsage(state, kind)
  return state.presets.filter((p) => p.kind === kind).sort((a, b) => {
    const ua = usage.get(a.name) ?? { count: 0, last: 0 }
    const ub = usage.get(b.name) ?? { count: 0, last: 0 }
    return ub.count - ua.count || ub.last - ua.last || a.name.localeCompare(b.name)
  })
}

// 持っているハガル／ヒートマネジメント（記録タブの「持ち物」で登録）。旧データでは未設定＝空扱い。
const ownedList = (state: AppState, kind: 'heat' | 'hagal'): string[] =>
  (kind === 'hagal' ? state.settings.ownedHagals : state.settings.ownedHeats) ?? []

const withOwnedList = (state: AppState, kind: 'heat' | 'hagal', list: string[]): AppState => ({
  ...state,
  settings: kind === 'hagal'
    ? { ...state.settings, ownedHagals: list }
    : { ...state.settings, ownedHeats: list },
})

// 所有リストをよく使う順（回数→最近使った順→登録順）に並べる
function sortedOwned(state: AppState, kind: 'heat' | 'hagal'): string[] {
  const usage = presetUsage(state, kind)
  return ownedList(state, kind)
    .map((name, index) => ({ name, index }))
    .sort((a, b) => {
      const ua = usage.get(a.name) ?? { count: 0, last: 0 }
      const ub = usage.get(b.name) ?? { count: 0, last: 0 }
      return ub.count - ua.count || ub.last - ua.last || a.index - b.index
    })
    .map((x) => x.name)
}

const kanaFold = (s: string) =>
  s.toLowerCase().replace(/[ぁ-ん]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))

function PresetPicker({ label, kind, value, state, update, onChange }: {
  label: string; kind: 'heat' | 'hagal'; value: string
  state: AppState; update: Update; onChange: (v: string) => void
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [newName, setNewName] = useState('')
  const [showCatalogPicker, setShowCatalogPicker] = useState(false)
  const [showOther, setShowOther] = useState(false)
  // 使用回数の集計は全記録を走査するため、記録・候補が変わったときだけ行う
  // （記録シートでgを入力するたびに再集計しない）。
  const all = useMemo(
    () => sortedPresets(state, kind),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.sessions, state.presets, kind],
  )
  const filtered = all.filter((p) => kanaFold(p.name).includes(kanaFold(query)))
  const shown = expanded || query ? filtered : filtered.slice(0, 8)

  // 所有リスト（持っているハガル／ヒートマネジメント）を主候補にする
  const owned = useMemo(
    () => sortedOwned(state, kind),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.sessions, state.settings, kind],
  )
  const ownedLabel = kind === 'hagal' ? '持っているハガル' : '持っているヒートマネジメント'
  const shortLabel = kind === 'hagal' ? 'ハガル' : 'ヒートマネジメント'
  const hasOwned = owned.length > 0
  const filteredOwned = owned.filter((name) => kanaFold(name).includes(kanaFold(query)))
  const shownOwned = expanded || query ? filteredOwned : filteredOwned.slice(0, 8)

  const tagChips = (
    <div className="chip-row">
      {shown.map((p) => (
        <button key={p.id} className={value === p.name ? 'chip on' : 'chip'}
          onClick={() => onChange(value === p.name ? '' : p.name)}>{p.name}</button>
      ))}
      {!expanded && !query && filtered.length > 8 && (
        <button className="chip" onClick={() => setExpanded(true)}>もっと見る（残り{filtered.length - 8}件）</button>
      )}
    </div>
  )

  // 手入力で持っているものに追加して、そのまま選択値にする
  const manualRow = (
    <div className="row-gap">
      <input className="text-input grow" placeholder={`手入力で${ownedLabel}に追加`} value={newName}
        onChange={(e) => setNewName(e.target.value)} />
      <button className="ghost-btn" disabled={!newName.trim()} onClick={() => {
        const name = newName.trim()
        if (!owned.includes(name)) {
          update(
            (s) => withOwnedList(s, kind, [...ownedList(s, kind), name]),
            `${ownedLabel}に追加しました`,
          )
        }
        onChange(name)
        setNewName('')
      }}>追加して選ぶ</button>
    </div>
  )

  // 候補ピッカーから持っているものに追加して、そのまま選択値にする
  const addOwnedButton = (
    <button className="mini-btn add-owned-btn" onClick={() => setShowCatalogPicker(true)}>
      ＋ 持っているものを追加
    </button>
  )
  const catalogPicker = showCatalogPicker && (
    <CatalogPickerSheet
      kind={kind} state={state} value={value} title={`${ownedLabel}を追加`} registered={owned}
      onClose={() => setShowCatalogPicker(false)}
      onPick={(name) => {
        if (!owned.includes(name)) {
          update(
            (s) => withOwnedList(s, kind, [...ownedList(s, kind), name]),
            `${ownedLabel}に追加しました`,
          )
        }
        onChange(name)
        setShowCatalogPicker(false)
      }}
    />
  )

  // 所有リスト外の値（過去記録の再利用など）が入っているときの案内
  const outsideNote = value && !owned.includes(value) && (
    <p className="muted">「{value}」は所有リスト外です。
      <button className="mini-btn" onClick={() =>
        update(
          (s) => withOwnedList(s, kind, [...ownedList(s, kind), value]),
          `${ownedLabel}に追加しました`,
        )
      }>所有リストに追加</button>
    </p>
  )

  const unregisteredNote = value && !all.some((p) => p.name === value) && !owned.includes(value) && (
    <p className="muted">「{value}」（未登録）
      <button className="mini-btn" onClick={() =>
        update((s) => ({ ...s, presets: [...s.presets, { id: uid(), kind, name: value }] }), '登録しました')
      }>登録する</button>
    </p>
  )

  if (hasOwned) {
    return (
      <div>
        <label className="field-label">{label}</label>
        {owned.length > 8 && (
          <input className="text-input" placeholder={`${ownedLabel}を検索`} value={query}
            onChange={(e) => setQuery(e.target.value)} />
        )}
        <div className="chip-row">
          {shownOwned.map((name) => (
            <button key={name} className={value === name ? 'chip on' : 'chip'}
              onClick={() => onChange(value === name ? '' : name)}>{name}</button>
          ))}
          {!expanded && !query && filteredOwned.length > 8 && (
            <button className="chip" onClick={() => setExpanded(true)}>もっと見る（残り{filteredOwned.length - 8}件）</button>
          )}
        </div>
        {outsideNote}
        {addOwnedButton}
        <button className="mini-btn" onClick={() => setShowOther((v) => !v)}>
          {showOther ? '所有外の選択を閉じる' : `所有外の${shortLabel}（タグ・手入力）`}
        </button>
        {showOther && (
          <>
            {owned.length <= 8 && (
              <input className="text-input" placeholder="登録済みタグを検索" value={query}
                onChange={(e) => setQuery(e.target.value)} />
            )}
            {tagChips}
            {manualRow}
          </>
        )}
        {catalogPicker}
      </div>
    )
  }

  return (
    <div>
      <label className="field-label">{label}</label>
      <>
        <p className="muted">記録タブの「持ち物」か、下のボタンから「{ownedLabel}」を登録すると、ここで自分の{shortLabel}から選べます。</p>
        {addOwnedButton}
      </>
      <input className="text-input" placeholder={`${label}を検索`} value={query}
        onChange={(e) => setQuery(e.target.value)} />
      {tagChips}
      {unregisteredNote}
      {manualRow}
      {catalogPicker}
    </div>
  )
}

// ハガル（メーカー → モデル）／ヒートマネジメント（カテゴリ → モデル）を
// 2段階で選ぶ候補ピッカー。1段階目で検索すると横断でモデルを直接探せる。
// よく使う・最近使ったグループ／モデルを上位に出す（ヒートはカテゴリ順を維持）。
function CatalogPickerSheet({ kind, state, value, onClose, onPick, title, registered = [] }: {
  kind: 'heat' | 'hagal'
  state: AppState; value: string
  onClose: () => void; onPick: (name: string) => void
  title?: string
  // すでに所有リストにある名前（「登録済み」表示にして選べなくする）
  registered?: string[]
}) {
  const groups = kind === 'hagal' ? BOWL_MAKERS : HEAT_CATEGORIES
  const groupWord = kind === 'hagal' ? 'メーカー' : 'カテゴリ'
  const labelOf = (group: string, model?: string | undefined): string =>
    kind === 'hagal' ? bowlLabel(group, model) : (model ?? group)
  const [maker, setMaker] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const q = kanaFold(query.trim())
  const usage = presetUsage(state, kind)

  // グループ単位の使用実績（メーカー名だけ／メーカー+モデル名の両方を数える）
  const makerUsage = (name: string) => {
    let count = 0
    let last = 0
    for (const [used, u] of usage) {
      if (used === name || used.startsWith(`${name} `)) {
        count += u.count
        last = Math.max(last, u.last)
      }
    }
    return { count, last }
  }

  const makers = useMemo(() =>
    kind === 'heat' ? [...groups] : [...groups].sort((a, b) => {
      const ua = makerUsage(a.name)
      const ub = makerUsage(b.name)
      return ub.count - ua.count || ub.last - ua.last || a.name.localeCompare(b.name)
    }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [state.sessions])

  const selectedMaker = maker ? groups.find((m) => m.name === maker) : null

  const modelRow = (makerName: string, model: string | null, showMaker: boolean) => {
    const label = labelOf(makerName, model ?? undefined)
    const used = usage.get(label)?.count ?? 0
    const isRegistered = registered.includes(label)
    return (
      <li key={label}>
        <button
          className={value === label ? 'picker-row on' : 'picker-row'}
          disabled={isRegistered}
          onClick={() => onPick(label)}
        >
          <span className="picker-row-main">
            <span className="picker-row-name">{model ?? (kind === 'hagal' ? `${makerName}（モデル指定なし）` : makerName)}</span>
            {showMaker && <small className="muted"> {makerName}</small>}
          </span>
          <span className="picker-row-meta">
            {isRegistered && <span className="badge">登録済み</span>}
            {value === label && <span className="badge">選択中</span>}
            {used > 0 && <span className="muted">{used}回</span>}
          </span>
        </button>
      </li>
    )
  }

  // 2段階目: 選択中メーカーのモデル（よく使う順）
  const listedModels = selectedMaker
    ? selectedMaker.models
        .filter((model) => !q || kanaFold(model).includes(q) || kanaFold(labelOf(selectedMaker.name, model)).includes(q))
        .sort((a, b) => {
          const ua = usage.get(labelOf(selectedMaker.name, a)) ?? { count: 0, last: 0 }
          const ub = usage.get(labelOf(selectedMaker.name, b)) ?? { count: 0, last: 0 }
          return ub.count - ua.count || ub.last - ua.last || a.localeCompare(b)
        })
    : null

  // 1段階目で検索中: 全メーカー横断のモデル候補（メーカー名だけのブランドも含む）
  const crossResults = !selectedMaker && q
    ? groups.flatMap((m) => {
        const rows: { maker: string; model: string | null }[] = []
        if (m.models.length === 0) {
          if (kanaFold(m.name).includes(q)) rows.push({ maker: m.name, model: null })
        } else {
          for (const model of m.models) {
            if (kanaFold(`${m.name} ${model}`).includes(q)) rows.push({ maker: m.name, model })
          }
        }
        return rows
      }).sort((a, b) => {
        const ua = usage.get(labelOf(a.maker, a.model ?? undefined)) ?? { count: 0, last: 0 }
        const ub = usage.get(labelOf(b.maker, b.model ?? undefined)) ?? { count: 0, last: 0 }
        return ub.count - ua.count || ub.last - ua.last
          || a.maker.localeCompare(b.maker) || (a.model ?? '').localeCompare(b.model ?? '')
      })
    : null

  return (
    <Sheet title={title ?? (kind === 'hagal' ? 'ハガルを選ぶ' : 'ヒートマネジメントを選ぶ')} onClose={onClose}>
      {selectedMaker ? (
        <div className="picker-head">
          <button className="ghost-btn picker-back" onClick={() => { setMaker(null); setQuery('') }}>
            ‹ {groupWord}に戻る
          </button>
          <span className="picker-brand">{selectedMaker.name}</span>
        </div>
      ) : (
        <p className="muted picker-guide">まず{groupWord}を選んでください。検索すると全{groupWord}から直接探せます。</p>
      )}
      <input
        className="text-input" type="search" inputMode="search"
        placeholder={selectedMaker ? `${selectedMaker.name} のモデルを検索` : `${groupWord}名・モデル名で検索`}
        value={query} onChange={(e) => setQuery(e.target.value)}
      />
      {selectedMaker && listedModels ? (
        <ul className="picker-list">
          {!q && modelRow(selectedMaker.name, null, false)}
          {listedModels.map((model) => modelRow(selectedMaker.name, model, false))}
          {listedModels.length === 0 && (
            <li><p className="muted picker-empty">該当するモデルがありません。</p></li>
          )}
        </ul>
      ) : crossResults ? (
        crossResults.length > 0 ? (
          <ul className="picker-list">
            {crossResults.map((r) => modelRow(r.maker, r.model, true))}
          </ul>
        ) : (
          <p className="muted picker-empty">該当する{groupWord}・モデルがありません。</p>
        )
      ) : (
        <ul className="picker-list">
          {makers.map((m) => {
            const used = makerUsage(m.name).count
            const isRegistered = m.models.length === 0 && registered.includes(m.name)
            return (
              <li key={m.name}>
                <button
                  className={value === m.name ? 'picker-row on' : 'picker-row'}
                  disabled={isRegistered}
                  onClick={() => (m.models.length > 0 ? (setMaker(m.name), setQuery('')) : onPick(m.name))}
                >
                  <span className="picker-row-main">
                    <span className="picker-row-name">{m.name}</span>
                  </span>
                  <span className="picker-row-meta">
                    {isRegistered && <span className="badge">登録済み</span>}
                    {value === m.name && <span className="badge">選択中</span>}
                    {used > 0 && <span className="muted">{used}回</span>}
                    {m.models.length > 0
                      ? <>
                          <span className="brand-tab-count">{m.models.length}</span>
                          <span className="picker-chevron" aria-hidden="true">›</span>
                        </>
                      : <span className="muted">{groupWord}名のみ</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Sheet>
  )
}

interface DraftItem {
  flavorId: string
  grams: number
  // 「残りから計算」モード用: 対象の開封中容器と、吸った後に量った値の入力文字列
  containerId?: string
  remainingText?: string
}

type RecordInputMode = 'used' | 'remaining'

// 「残りから計算」モードの保存時に、対象容器の残量を実測値へ合わせるための指示
interface RemainingAdjustment {
  flavorId: string
  containerId: string
  remainingAfter: number
}

const RECORD_MODE_KEY = 'flavor-log-record-input-mode'

// 複数容器あるときの既定の対象は、残量の多い開封中容器。
// 残量が同じなら、容器込みで量れる風袋登録済みの容器を優先する。
function defaultOpenedContainer(f: Flavor | undefined) {
  if (!f) return undefined
  return f.containers
    .filter((c) => c.opened)
    .reduce<typeof f.containers[number] | undefined>((best, c) => {
      if (!best || c.remaining > best.remaining) return c
      if (c.remaining === best.remaining && c.tareGrams != null && best.tareGrams == null) {
        return c
      }
      return best
    }, undefined)
}

// 小数第1位まで表示し、整数なら小数点を省く（7.5 / 50）
const fmtNum = (n: number) => String(round1(n))

// 記録の保存（新規・編集共通）。在庫の差し引き・戻しと履歴もここで合わせる。
// 記録タブとフレーバー詳細の両方から使う。
function applySessionSave(
  update: Update, draft: Session, original: Session | null, deduct: boolean,
  adjustments?: RemainingAdjustment[], openShortages = false,
) {
  update((s) => {
    let flavors = s.flavors
    let history = s.history
    if (adjustments && adjustments.length > 0) {
      // 「残りから計算」: 減算ではなく、対象容器の残量を実測値に直接合わせる。
      // 記録側には使った量（差分）が入っているので、編集・削除時は
      // 従来通り使った量を戻す仕組みで整合する。
      for (const adj of adjustments) {
        flavors = flavors.map((f) => {
          if (f.id !== adj.flavorId) return f
          const target = f.containers.find((c) => c.id === adj.containerId && c.opened)
          if (!target) return f
          const delta = round1(adj.remainingAfter - target.remaining)
          if (delta !== 0) {
            history = [...history, {
              id: uid(), flavorId: f.id, at: Date.now(), delta, reason: '記録・量り直した',
            }]
          }
          return {
            ...f, updatedAt: Date.now(),
            containers: f.containers.map((c) =>
              c.id === target.id ? { ...c, remaining: adj.remainingAfter } : c),
          }
        })
      }
    } else {
      // 編集時は旧差し引きを戻してから新差し引き。
      // 在庫の正味の増減を履歴にも残す（新規の従来モードは今まで通り履歴なし）。
      const net = new Map<string, number>()
      if (original?.deducted) {
        for (const item of original.items) {
          flavors = flavors.map((f) => f.id === item.flavorId ? restoreTo(f, item.grams) : f)
          net.set(item.flavorId, round1((net.get(item.flavorId) ?? 0) + item.grams))
        }
      }
      if (deduct && openShortages) {
        // 不足分を開ける処理も記録保存と同じ更新に入れ、取り消しで両方戻るようにする。
        const needs = new Map<string, number>()
        for (const item of draft.items) {
          needs.set(item.flavorId, round1((needs.get(item.flavorId) ?? 0) + item.grams))
        }
        flavors = flavors.map((f) => {
          const need = needs.get(f.id)
          if (need == null) return f
          let next = f
          while (openedRemaining(next) < need && unopenedBoxes(next).length > 0) {
            const openedNext = openUnopenedBox(next)
            if (openedNext === next) break
            next = openedNext
          }
          return next
        })
      }
      if (deduct) {
        for (const item of draft.items) {
          flavors = flavors.map((f) => f.id === item.flavorId ? deductFrom(f, item.grams) : f)
          net.set(item.flavorId, round1((net.get(item.flavorId) ?? 0) - item.grams))
        }
      }
      if (original) {
        for (const [flavorId, delta] of net) {
          if (delta !== 0) {
            history = [...history, {
              id: uid(), flavorId, at: Date.now(), delta, reason: '記録編集で調整',
            }]
          }
        }
      }
    }
    const sessions = original
      ? s.sessions.map((x) => x.id === original.id ? { ...draft, id: original.id, createdAt: original.createdAt } : x)
      : [...s.sessions, draft]
    return { ...s, flavors, sessions, history }
  }, original ? '記録を更新しました' : '記録しました', true)
}

function RecordTab({ state, update, sort, setSort, canSendStats }: {
  state: AppState; update: Update; sort: SessionSort; setSort: (s: SessionSort) => void
  canSendStats: boolean
}) {
  const [editing, setEditing] = useState<Session | null>(null)
  const [creating, setCreating] = useState<Session | null>(null) // もう一度用テンプレート
  const [showForm, setShowForm] = useState(false)
  const [showBelongings, setShowBelongings] = useState(false)
  const [query, setQuery] = useState('')

  // 検索用テキストは記録が変わったときだけ作り、入力のたびに全記録を
  // 文字列化・かな変換し直さない。
  const sessionSearchTexts = useMemo(
    () => state.sessions.map((s) =>
      kanaFold(`${s.items.map((i) => `${i.brand} ${i.name}`).join(' ')} ${s.heat} ${s.hagal} ${s.memo}`)),
    [state.sessions],
  )
  const sessions = useMemo(() => {
    const q = kanaFold(query)
    const list = state.sessions.filter((_, i) => !q || sessionSearchTexts[i].includes(q))
    const sorted = [...list]
    if (sort === 'new') sorted.sort((a, b) => b.createdAt - a.createdAt)
    if (sort === 'old') sorted.sort((a, b) => a.createdAt - b.createdAt)
    if (sort === 'starDesc') sorted.sort((a, b) => (b.rating || -1) - (a.rating || -1) || b.createdAt - a.createdAt)
    if (sort === 'starAsc') sorted.sort((a, b) => (a.rating || 99) - (b.rating || 99) || b.createdAt - a.createdAt)
    return sorted
  }, [state.sessions, sessionSearchTexts, sort, query])

  const recent = useMemo(
    () => [...state.sessions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3),
    [state.sessions],
  )
  // 「前回と同じ」は直近1件をテンプレートとして複製する（既存の「もう一度」と同じ経路）。
  // 直近カードは直近3件から選ぶ用、こちらは入口からワンタップで前回を再現する用。
  const latest = recent[0]

  const saveSession = (
    draft: Session, original: Session | null, deduct: boolean,
    adjustments?: RemainingAdjustment[], openShortages = false,
  ) => {
    applySessionSave(update, draft, original, deduct, adjustments, openShortages)
    // 匿名集計に協力ONのときだけ、フレーバー名・ブランド・使用量・評価を送る。
    // デモモード・未ログイン時は送らない。失敗しても記録自体には影響させない。
    // 編集・削除との整合は取らず、ログとして蓄積する（人気集計の下準備）。
    if (canSendStats && state.settings.statsOptIn) {
      void insertStatsEvents(draft).catch(() => { /* 集計送信の失敗は無視 */ })
    }
    setShowForm(false); setEditing(null); setCreating(null)
  }

  return (
    <section>
      {/* 入口は2択だけを最初に見せる。直近カードと持ち物はその下に置く。 */}
      <div className={latest ? 'record-actions has-repeat' : 'record-actions'}>
        {latest && (
          <button
            className="secondary-btn record-choice repeat-btn"
            aria-label={`前回と同じミックスで記録（${latest.items.map((i) => `${i.name} ${fmtNum(i.grams)}g`).join(' / ')}）`}
            onClick={() => { setEditing(null); setCreating(latest); setShowForm(true) }}
          >
            <span>前回と同じ</span>
            <small>直近のミックスを複製</small>
          </button>
        )}
        <button
          className="primary-btn record-choice"
          onClick={() => { setCreating(null); setEditing(null); setShowForm(true) }}
        >
          <span>＋ 新しく作る</span>
          <small>フレーバーを選んで記録</small>
        </button>
      </div>
      <div className="record-subrow">
        <button className="ghost-btn belongings-btn" onClick={() => setShowBelongings(true)}>
          持ち物（ハガル・ヒート）›
        </button>
      </div>

      {recent.length > 0 && (
        <>
          <h3 className="section-head">直近のミックス</h3>
          <div className="recent-row">
            {recent.map((s) => (
              <div key={s.id} className="recent-card">
                <div className="recent-items">{s.items.map((i) => `${i.name} ${fmtNum(i.grams)}g（${fmtNum(i.ratio)}%）`).join(' / ')}</div>
                <div className="muted">{s.totalGrams}g{ s.rating ? ` ・★${s.rating}` : ''}</div>
                <button className="secondary-btn" onClick={() => { setCreating(s); setShowForm(true) }}>もう一度</button>
              </div>
            ))}
          </div>
        </>
      )}
      {showBelongings && (
        <BelongingsSheet state={state} update={update} onClose={() => setShowBelongings(false)} />
      )}

      <div className="toolbar">
        <input className="text-input grow" placeholder="記録を検索" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SessionSort)}>
          <option value="new">新しい順</option>
          <option value="starDesc">星が高い順</option>
          <option value="starAsc">星が低い順</option>
          <option value="old">古い順</option>
        </select>
      </div>

      {sessions.length === 0 && (
        <EmptyCard
          title="まだ記録がありません"
          text="吸ったミックスを記録すると、次回「もう一度」で再現できます。"
          actionLabel="＋ 記録をつける"
          onAction={() => { setCreating(null); setEditing(null); setShowForm(true) }}
        />
      )}
      <ul className="session-list">
        {sessions.map((s) => (
          <li key={s.id} className="session-card">
            <div className="session-head">
              <span className="muted">{new Date(s.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              <Stars value={s.rating} />
              <button className={s.favorite ? 'fav on' : 'fav'} aria-label="お気に入り"
                onClick={() => update((st) => ({
                  ...st, sessions: st.sessions.map((x) => x.id === s.id ? { ...x, favorite: !x.favorite } : x),
                }))}>♥</button>
            </div>
            <div>{s.items.map((i) => `${i.name} ${fmtNum(i.grams)}g（${fmtNum(i.ratio)}%）`).join(' / ')}</div>
            <div className="muted">合計 {s.totalGrams}g{s.deducted ? '' : ' ・在庫から引いていない'}</div>
            {(s.heat || s.hagal) && (
              <div className="chip-row">
                {s.heat && <span className="badge">{s.heat}</span>}
                {s.hagal && <span className="badge">ハガル: {s.hagal}</span>}
              </div>
            )}
            {s.memo && <p>{s.memo}</p>}
            <div className="row-gap">
              <button className="ghost-btn" onClick={() => { setCreating(s); setShowForm(true) }}>もう一度作る</button>
              <button className="ghost-btn" onClick={() => { setEditing(s); setShowForm(true) }}>編集</button>
              <button className="ghost-btn danger" onClick={() => {
                if (!confirm('この記録を削除しますか？引いていた在庫は戻ります。')) return
                update((st) => {
                  let flavors = st.flavors
                  let history = st.history
                  if (s.deducted) {
                    for (const item of s.items) {
                      flavors = flavors.map((f) => f.id === item.flavorId ? restoreTo(f, item.grams) : f)
                      history = [...history, {
                        id: uid(), flavorId: item.flavorId, at: Date.now(),
                        delta: item.grams, reason: '記録削除で戻した',
                      }]
                    }
                  }
                  return { ...st, flavors, history, sessions: st.sessions.filter((x) => x.id !== s.id) }
                }, '記録を削除しました', true)
              }}>削除</button>
            </div>
          </li>
        ))}
      </ul>

      {showForm && (
        <SessionForm
          state={state} update={update}
          template={editing ?? creating}
          isEdit={Boolean(editing)}
          onClose={() => { setShowForm(false); setEditing(null); setCreating(null) }}
          onSave={(draft, deduct, adjustments, openShortages) =>
            saveSession(draft, editing, deduct, adjustments, openShortages)}
        />
      )}
    </section>
  )
}

// 使用量gの直接入力欄。入力中は文字列のまま保持し、空欄や途中入力でも
// 勝手に0へ戻らない。入力のたびに数値として反映する。
function GramsInput({ value, onChange }: { value: number; onChange: (g: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input className="text-input grams-input" type="number" inputMode="decimal" step="0.1" min="0"
      aria-label="使用量（g）"
      value={text ?? String(value)}
      onFocus={(e) => { setText(String(value)); e.target.select() }}
      onChange={(e) => {
        setText(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n)
      }}
      onBlur={() => setText(null)} />
  )
}

// ミックス記録用：在庫フレーバーを「メーカー → フレーバー」の2段階で選ぶ。
// メーカー選択画面で検索すると、全メーカー横断でフレーバーを直接探せる。
function FlavorPickerSheet({ flavors, addedIds, onClose, onPick }: {
  flavors: Flavor[]; addedIds: Set<string>
  onClose: () => void; onPick: (f: Flavor) => void
}) {
  const [brand, setBrand] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const brands = useMemo(() => {
    const counts = new Map<string, { count: number; added: number }>()
    for (const f of flavors) {
      const cur = counts.get(f.brand) ?? { count: 0, added: 0 }
      cur.count += 1
      if (addedIds.has(f.id)) cur.added += 1
      counts.set(f.brand, cur)
    }
    return [...counts.entries()]
      .map(([name, { count, added }]) => ({
        name,
        count,
        allAdded: added === count,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [flavors, addedIds])

  const flavorRow = (f: Flavor, showBrand: boolean) => {
    const added = addedIds.has(f.id)
    const unopened = unopenedSummary(f).reduce((s, u) => s + u.count, 0)
    return (
      <li key={f.id}>
        <button className="picker-row" disabled={added} onClick={() => onPick(f)}>
          <span className="picker-row-main">
            <span className="picker-row-name">{f.name}</span>
            {showBrand && <small className="muted"> {f.brand}</small>}
          </span>
          <span className="picker-row-meta">
            {added
              ? <span className="badge">追加済み</span>
              : <>
                  <span className="muted">残り{fmtNum(openedRemaining(f))}g</span>
                  {unopened > 0 && <span className="badge">未開封{unopened}</span>}
                </>}
          </span>
        </button>
      </li>
    )
  }

  // 表示するフレーバー一覧（メーカー選択中はそのメーカー内、検索中は全メーカー横断）。
  // 順位は1件につき1回だけ計算し、並び替えの比較のたびに再計算しない。
  const listedFlavors = useMemo(() => {
    if (!brand && !q) return null
    return flavors
      .filter((f) => !brand || f.brand === brand)
      .map((f) => ({ f, rank: flavorSearchRank(query, f.brand, f.name) }))
      .filter((x) => x.rank !== Infinity)
      .sort((a, b) => a.rank - b.rank
        || (brand ? 0 : a.f.brand.localeCompare(b.f.brand))
        || a.f.name.localeCompare(b.f.name))
      .map((x) => x.f)
  }, [flavors, brand, q, query])

  return (
    <Sheet title="フレーバーを追加" onClose={onClose}>
      {brand ? (
        <div className="picker-head">
          <button className="ghost-btn picker-back" onClick={() => { setBrand(null); setQuery('') }}>
            ‹ メーカーに戻る
          </button>
          <span className="picker-brand">
            <span className="brand-tab-dot" style={{ background: brandColor(brand) }} />
            {brand}
          </span>
        </div>
      ) : (
        <p className="muted picker-guide">まずメーカーを選んでください。検索すると全メーカーから直接探せます。</p>
      )}
      <input
        className="text-input" type="search" inputMode="search"
        placeholder={brand ? `${brand} のフレーバーを検索` : 'フレーバー名・メーカー名で検索'}
        value={query} onChange={(e) => setQuery(e.target.value)}
      />
      {listedFlavors ? (
        listedFlavors.length > 0 ? (
          <ul className="picker-list">
            {listedFlavors.map((f) => flavorRow(f, !brand))}
          </ul>
        ) : (
          <p className="muted picker-empty">該当するフレーバーがありません。</p>
        )
      ) : brands.length > 0 ? (
        <ul className="picker-list">
          {brands.map((b) => (
            <li key={b.name}>
              <button
                className="picker-row" disabled={b.allAdded}
                onClick={() => { setBrand(b.name); setQuery('') }}
              >
                <span className="picker-row-main">
                  <span className="brand-tab-dot" style={{ background: brandColor(b.name) }} />
                  <span className="picker-row-name">{b.name}</span>
                </span>
                <span className="picker-row-meta">
                  {b.allAdded
                    ? <span className="badge">追加済み</span>
                    : <span className="brand-tab-count">{b.count}</span>}
                  <span className="picker-chevron" aria-hidden="true">›</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted picker-empty">在庫にフレーバーが登録されていません。先に棚タブで登録してください。</p>
      )}
    </Sheet>
  )
}

function SessionForm({ state, update, template, isEdit, onClose, onSave }: {
  state: AppState; update: Update; template: Session | null; isEdit: boolean
  onClose: () => void
  onSave: (
    draft: Session, deduct: boolean, adjustments?: RemainingAdjustment[],
    openShortages?: boolean,
  ) => void
}) {
  const [items, setItems] = useState<DraftItem[]>(
    template?.items.map((i) => ({ flavorId: i.flavorId, grams: i.grams })) ?? [])
  const [rating, setRating] = useState(template?.rating ?? 0)
  const [memo, setMemo] = useState(template?.memo ?? '')
  const [heat, setHeat] = useState(template?.heat ?? '')
  const [hagal, setHagal] = useState(template?.hagal ?? '')
  const [shortageChoice, setShortageChoice] = useState<'open' | 'change' | 'noduct' | null>(null)
  const [showPicker, setShowPicker] = useState(false)
  const [showVoice, setShowVoice] = useState(false)
  // ハガル/ヒートは「詳細」として折りたたむ。値が入っている編集・再記録では開いておく。
  const [showDetail, setShowDetail] = useState(Boolean(template?.heat || template?.hagal))
  // 入力モード。編集・「もう一度作る」は従来の「使った量で入力」のまま。
  // 新規記録では前回の選択を覚えておく（初期値は従来モード）。
  const [inputMode, setInputMode] = useState<RecordInputMode>(() => {
    if (template) return 'used'
    try {
      return localStorage.getItem(RECORD_MODE_KEY) === 'remaining' ? 'remaining' : 'used'
    } catch { return 'used' }
  })
  const remainingMode = inputMode === 'remaining'
  const voiceUsageStats = useMemo(
    () => buildVoiceUsageStats(state.sessions),
    [state.sessions],
  )

  // 「残りから計算」の各行の計算。風袋登録済みは容器込みの量った値から
  // 風袋を引いて残り残量を出し、現在の残量との差を使った量にする。
  const rows = items.map((item) => {
    const flavor = state.flavors.find((x) => x.id === item.flavorId)
    const opened = flavor?.containers.filter((c) => c.opened) ?? []
    const selected = opened.find((c) => c.id === item.containerId)
    const fallback = defaultOpenedContainer(flavor)
    // 以前の選択が残量0の容器を指していても、残量のある容器を既定にする。
    const target = selected && (selected.remaining > 0 || !fallback || fallback.remaining <= 0)
      ? selected
      : fallback
    const tare = target?.tareGrams
    const text = item.remainingText ?? ''
    const measured = text.trim() === '' ? NaN : Number(text)
    const remainingAfter = Number.isFinite(measured) ? round1(measured - (tare ?? 0)) : NaN
    const used = target && Number.isFinite(remainingAfter)
      ? round1(target.remaining - remainingAfter) : NaN
    return { item, flavor, opened, target, tare, text, measured, remainingAfter, used }
  })

  // 合計・％・保存に使う使った量。残りモードでは計算結果（0以下は0扱い）。
  const effectiveItems = items.map((item, idx) => remainingMode
    ? { ...item, grams: Number.isFinite(rows[idx].used) ? Math.max(0, rows[idx].used) : 0 }
    : item)
  const total = round1(effectiveItems.reduce((s, i) => s + i.grams, 0))
  const ratioOf = (grams: number) => (total > 0 ? round1((grams / total) * 100) : 0)
  // 編集時は旧記録分が先に戻るので、不足判定にもその分を足す。
  // 同じフレーバーが複数行ある場合は必要量を合算して判定する。
  const restoredByFlavor = new Map<string, number>()
  if (isEdit && template?.deducted) {
    for (const i of template.items) {
      restoredByFlavor.set(i.flavorId, round1((restoredByFlavor.get(i.flavorId) ?? 0) + i.grams))
    }
  }
  const needByFlavor = new Map<string, number>()
  for (const i of items) {
    needByFlavor.set(i.flavorId, round1((needByFlavor.get(i.flavorId) ?? 0) + i.grams))
  }
  const shortages = remainingMode ? [] : [...needByFlavor.entries()].map(([flavorId, need]) => {
    const f = state.flavors.find((x) => x.id === flavorId)
    const have = round1((f ? openedRemaining(f) : 0) + (restoredByFlavor.get(flavorId) ?? 0))
    // 未開封を全部開けても足りるかどうか（足りないのに開封保存すると
    // 差し引きが切り捨てられ、記録削除で在庫が増えてしまう）
    const totalHave = round1((f ? totalGrams(f) : 0) + (restoredByFlavor.get(flavorId) ?? 0))
    return { flavor: f, need, have, totalHave, short: need > have }
  }).filter((x) => x.short)
  const canOpenShortages = shortages.every((x) => x.need <= x.totalHave)
  // 「在庫から引いていない」記録の編集では、メモ変更だけで
  // 勝手に差し引きへ変わらないよう、未差し引きのまま保存する
  const keepNoDeduct = isEdit && Boolean(template) && !template?.deducted

  const canSave = remainingMode
    ? items.length > 0 && total > 0 && rows.every((r) =>
        Boolean(r.target) && Number.isFinite(r.remainingAfter)
        && r.remainingAfter >= 0 && r.used >= 0)
    : items.length > 0 && total > 0 && items.every((i) => i.grams > 0)

  const changeMode = (mode: RecordInputMode) => {
    if (mode === inputMode) return
    // 残りモードで計算した使った量は、従来モードへ戻しても引き継ぐ
    if (mode === 'used') setItems(effectiveItems)
    setShortageChoice(null)
    setInputMode(mode)
    try { localStorage.setItem(RECORD_MODE_KEY, mode) } catch { /* 覚えられなくてもよい */ }
  }

  // 合計を指定して、現在の比率のまま各フレーバーへ配分し直す
  const scaleToTotal = (target: number) => {
    if (total <= 0) return
    setItems(items.map((i) => ({ ...i, grams: round1((i.grams / total) * target) })))
  }

  const doSave = (deduct: boolean, openShortages = false) => {
    // 使った量0の行（残りモードで残量が変わらなかったもの）は記録に含めない
    const saveItems = effectiveItems.filter((i) => i.grams > 0)
    const saveTotal = round1(saveItems.reduce((s, i) => s + i.grams, 0))
    const adjustments: RemainingAdjustment[] | undefined = remainingMode
      ? rows
          .filter((r) => r.target && r.used > 0)
          .map((r) => ({
            flavorId: r.item.flavorId,
            containerId: r.target!.id,
            remainingAfter: r.remainingAfter,
          }))
      : undefined
    onSave({
      id: uid(), createdAt: Date.now(), totalGrams: saveTotal, rating, memo,
      favorite: template?.favorite ?? false, heat, hagal, deducted: deduct,
      items: saveItems.map((i) => {
        const f = state.flavors.find((x) => x.id === i.flavorId)
        return {
          flavorId: i.flavorId, brand: f?.brand ?? '', name: f?.name ?? '(削除済み)',
          ratio: saveTotal > 0 ? round1((i.grams / saveTotal) * 100) : 0,
          grams: round1(i.grams),
        }
      }),
    }, deduct, adjustments, openShortages)
  }

  const handleSave = () => {
    if (keepNoDeduct) { doSave(false); return }
    if (remainingMode || shortages.length === 0) { doSave(true); return }
    setShortageChoice('change')
  }

  const openShortageBoxes = () => {
    // 不足分の開封も記録保存と同じ更新で行う（取り消しで開封前へ戻る）。
    doSave(true, true)
  }

  return (
    <Sheet title={isEdit ? '記録を編集' : template ? 'もう一度作る' : 'ミックスを記録'} onClose={onClose}>
      {!template && (
        <div className="seg record-mode-seg">
          <button type="button" className={!remainingMode ? 'on' : ''}
            onClick={() => changeMode('used')}>使った量で入力</button>
          <button type="button" className={remainingMode ? 'on' : ''}
            onClick={() => changeMode('remaining')}>残りから計算</button>
        </div>
      )}
      <label className="field-label">
        {remainingMode ? 'フレーバーと吸った後の残り' : 'フレーバーと使用量'}
      </label>
      {remainingMode && (
        <p className="muted record-mode-guide">
          吸った後のタッパーを量って入力してください。風袋登録済みなら容器込みでOKです。
          現在の残量との差が使った量になり、在庫も実測の残りに合います。
          例: 現在40g → 残り32.5gなら使った量は7.5gです。
        </p>
      )}
      {items.map((item, idx) => {
        const f = state.flavors.find((x) => x.id === item.flavorId)
        const removeBtn = (
          <button className="mini-btn" aria-label="外す"
            onClick={() => setItems(items.filter((_, i) => i !== idx))}>✕</button>
        )
        if (remainingMode) {
          const row = rows[idx]
          const { opened, target, tare } = row
          const setText = (text: string) =>
            setItems(items.map((x, i) => i === idx ? { ...x, remainingText: text } : x))
          return (
            <div key={idx} className="mix-remaining-row">
              <div className="mix-remaining-head">
                <span className="grow">{f ? `${f.name}` : '(削除済み)'}<small className="muted"> {f?.brand}</small></span>
                {row.used > 0 && (
                  <span className="muted ratio">（{fmtNum(ratioOf(row.used))}%）</span>
                )}
                {removeBtn}
              </div>
              {(() => {
                // 残量のある容器があるときは、空容器を記録対象として選ばせない。
                const selectable = opened
                  .map((c, i) => ({ c, i }))
                  .filter(({ c }) => c.remaining > 0 || !opened.some((x) => x.remaining > 0))
                return selectable.length > 1 ? (
                  <div className="chip-row mix-container-chips">
                    {selectable.map(({ c, i }) => (
                      <button key={c.id} type="button"
                        className={target?.id === c.id ? 'chip on' : 'chip'}
                        onClick={() => setItems(items.map((x, j) => j === idx
                          ? { ...x, containerId: c.id, remainingText: '' } : x))}>
                        容器{i + 1}（残り{fmtNum(c.remaining)}g）
                      </button>
                    ))}
                  </div>
                ) : null
              })()}
              {target ? (
                <>
                  <div className="muted">
                    現在の残量 {fmtNum(target.remaining)}g
                    {tare != null && `・風袋 ${fmtNum(tare)}g`}
                  </div>
                  <label className="field-label mix-remaining-label">
                    {tare != null ? '吸った後の量った値（容器込み・g）' : '吸った後の残り（g）'}
                  </label>
                  <div className="mix-remaining-input-row">
                    <input className="text-input grams-input remaining-input" type="number"
                      inputMode="decimal" step="0.1" min="0"
                      aria-label={tare != null ? '吸った後の量った値（容器込み・g）' : '吸った後の残り（g）'}
                      placeholder={tare != null
                        ? `例: ${fmtNum(round1(target.remaining + tare))}`
                        : `例: ${fmtNum(target.remaining)}`}
                      value={row.text}
                      onChange={(e) => setText(e.target.value)}
                      onFocus={(e) => e.target.select()} />
                    <span>g</span>
                  </div>
                  {row.text.trim() === '' ? (
                    <p className="muted mix-remaining-note">量った値を入れると使った量を計算します。</p>
                  ) : !Number.isFinite(row.measured) || row.remainingAfter < 0 ? (
                    <p className="warn mix-remaining-note">
                      {tare != null
                        ? `量った値が風袋 ${fmtNum(tare)}g より小さいため、残りがマイナスになってしまいます。値を確認してください。`
                        : '残りは0g以上で入力してください。'}
                    </p>
                  ) : row.used < 0 ? (
                    <p className="warn mix-remaining-note">
                      残り {fmtNum(row.remainingAfter)}g が現在の残量 {fmtNum(target.remaining)}g
                      より多いため保存できません。値を確認してください。
                    </p>
                  ) : row.used === 0 ? (
                    <p className="muted mix-remaining-note">
                      使った量0gのため、このフレーバーは記録に含めません。
                    </p>
                  ) : (
                    <p className="tare-preview">
                      {tare != null
                        ? `量った値 ${fmtNum(row.measured)}g − 風袋 ${fmtNum(tare)}g ＝ 残り ${fmtNum(row.remainingAfter)}g → 使った量 ${fmtNum(row.used)}g`
                        : `残り ${fmtNum(row.remainingAfter)}g → 使った量 ${fmtNum(row.used)}g`}
                    </p>
                  )}
                </>
              ) : (
                <p className="warn mix-remaining-note">
                  開封中の容器がありません。未開封を開けるか、「使った量で入力」に切り替えてください。
                </p>
              )}
            </div>
          )
        }
        const setGrams = (g: number) =>
          setItems(items.map((x, i) => i === idx ? { ...x, grams: Math.max(0, round1(g)) } : x))
        return (
          <div key={idx} className="mix-row">
            <span className="grow">{f ? `${f.name}` : '(削除済み)'}<small className="muted"> {f?.brand}</small></span>
            <button className="mini-btn" aria-label="0.5g減らす"
              onClick={() => setGrams(item.grams - 0.5)}>−</button>
            <GramsInput value={item.grams} onChange={setGrams} />
            <span>g</span>
            <button className="mini-btn" aria-label="0.5g増やす"
              onClick={() => setGrams(item.grams + 0.5)}>＋</button>
            <span className="muted ratio">（{fmtNum(ratioOf(item.grams))}%）</span>
            {removeBtn}
          </div>
        )
      })}
      <div className="add-flavor-row">
        <button className="secondary-btn add-flavor-btn" onClick={() => setShowPicker(true)}>
          ＋ フレーバーを追加
        </button>
        {speechSupported() && (
          <button className="secondary-btn voice-record-btn" onClick={() => setShowVoice(true)}>
            <MicIcon /> 音声で入力
          </button>
        )}
      </div>
      {showVoice && (
        <VoiceRecordSheet
          flavors={state.flavors.filter((f) => !f.finished)}
          usageStats={voiceUsageStats}
          mode={inputMode}
          existingCount={items.length}
          onClose={() => setShowVoice(false)}
          onApply={(voiceRows, replace) => {
            // 同じフレーバーが複数ある場合は1行にまとめる
            // （使った量は合算、残りは最後の値）
            const merged = new Map<string, number>()
            for (const r of voiceRows) {
              merged.set(r.flavorId, remainingMode
                ? r.amount
                : round1((merged.get(r.flavorId) ?? 0) + r.amount))
            }
            const newItems: DraftItem[] = [...merged.entries()].map(([flavorId, amount]) => {
              const f = state.flavors.find((x) => x.id === flavorId)
              return remainingMode
                ? {
                    flavorId, grams: 0,
                    containerId: defaultOpenedContainer(f)?.id,
                    remainingText: String(amount),
                  }
                : {
                    flavorId, grams: amount,
                    containerId: defaultOpenedContainer(f)?.id,
                    remainingText: '',
                  }
            })
            if (replace || items.length === 0) {
              setItems(newItems)
            } else {
              const next = [...items]
              for (const ni of newItems) {
                const idx = next.findIndex((x) => x.flavorId === ni.flavorId)
                if (idx < 0) {
                  next.push(ni)
                } else if (remainingMode) {
                  next[idx] = { ...next[idx], containerId: ni.containerId, remainingText: ni.remainingText }
                } else {
                  next[idx] = { ...next[idx], grams: round1(next[idx].grams + ni.grams) }
                }
              }
              setItems(next)
            }
            setShortageChoice(null)
            setShowVoice(false)
          }}
        />
      )}
      {showPicker && (
        <FlavorPickerSheet
          flavors={state.flavors.filter((f) => !f.finished)}
          addedIds={new Set(items.map((i) => i.flavorId))}
          onClose={() => setShowPicker(false)}
          onPick={(f) => {
            setItems([...items, {
              flavorId: f.id,
              grams: items.length === 0 ? 15 : 5,
              containerId: defaultOpenedContainer(f)?.id,
              remainingText: '',
            }])
            setShowPicker(false)
          }}
        />
      )}

      <label className="field-label">
        {remainingMode ? `合計（使った量） ${fmtNum(total)}g` : `合計 ${fmtNum(total)}g`}
      </label>
      {!remainingMode && items.length > 0 && (
        <div className="chip-row">
          {[12, 15, 18].map((g) => (
            <button key={g} className={total === g ? 'chip big-chip on' : 'chip big-chip'}
              onClick={() => scaleToTotal(g)}>合計{g}gに合わせる</button>
          ))}
        </div>
      )}

      <label className="field-label">評価</label>
      <Stars value={rating} onChange={setRating} />
      <label className="field-label">メモ</label>
      <textarea className="text-input" rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} />

      <button type="button" className="detail-toggle" aria-expanded={showDetail}
        onClick={() => setShowDetail((v) => !v)}>
        <span>詳細（ハガル・ヒート）</span>
        {!showDetail && (heat || hagal) && (
          <span className="muted detail-summary">{[hagal, heat].filter(Boolean).join(' / ')}</span>
        )}
        <span aria-hidden="true">{showDetail ? '▴' : '▾'}</span>
      </button>
      {showDetail && (
        <>
          <PresetPicker label="ヒートマネジメント" kind="heat" value={heat} state={state} update={update} onChange={setHeat} />
          <PresetPicker label="ハガル" kind="hagal" value={hagal} state={state} update={update} onChange={setHagal} />
        </>
      )}

      {shortageChoice && shortages.length > 0 && (
        <div className="shortage-box">
          <p>在庫が足りません:
            {shortages.map((x) => ` ${x.flavor?.name} 必要${x.need}g / 残り${x.have}g`).join('、')}
          </p>
          <div className="col-gap">
            {canOpenShortages ? (
              <button className="secondary-btn" onClick={openShortageBoxes}>未開封を開けて保存</button>
            ) : (
              <p className="warn">未開封を全部開けても足りません。使用量を変えるか、在庫から引かずに保存してください。</p>
            )}
            <button className="secondary-btn" onClick={() => setShortageChoice(null)}>使用量を変える</button>
            <button className="secondary-btn" onClick={() => doSave(false)}>在庫から引かずに記録だけ保存</button>
          </div>
        </div>
      )}

      {keepNoDeduct && (
        <p className="muted">この記録は在庫から引いていないため、編集しても在庫は変わりません。</p>
      )}
      <button className="primary-btn" disabled={!canSave} onClick={handleSave}>保存</button>
    </Sheet>
  )
}

function ShoppingTab({ state, update, onOpen }: {
  state: AppState; update: Update; onOpen: (id: string) => void
}) {
  const [showWant, setShowWant] = useState(false)
  // 「欲しい」を買ったときの在庫登録フォーム対象
  const [registering, setRegistering] = useState<PurchasePlan | null>(null)
  const low = state.flavors.filter((f) => isLowStock(f, state.settings.lowStockThreshold))
  const finishers = state.flavors.filter((f) => f.finishWhenEmpty && !f.finished)
  const plannedIds = new Set(state.plans.map((p) => p.flavorId))

  const complete = (plan: PurchasePlan) => {
    // まだ持っていない「欲しい」は、購入済みで在庫登録フォームへ進む
    if (!plan.flavorId) {
      setRegistering(plan)
      return
    }
    update((s) => {
      // 二重タップ等で同じ予定を2回処理しない。現在の予定の値を正とする
      const current = s.plans.find((p) => p.id === plan.id)
      if (!current?.flavorId || !s.flavors.some((f) => f.id === current.flavorId)) return s
      const quantity = Math.min(100, Math.max(1, Math.floor(current.quantity) || 1))
      const gramsEach = Math.max(1, current.gramsEach || 1)
      const flavors = s.flavors.map((f) => f.id === current.flavorId ? {
        ...f, updatedAt: Date.now(),
        containers: [...f.containers, ...Array.from({ length: quantity }, () => ({
          id: uid(), gramsEach, remaining: gramsEach, opened: false,
        }))],
      } : f)
      return { ...s, flavors, plans: s.plans.filter((p) => p.id !== plan.id) }
    }, '購入済みにして未開封ストックへ反映しました', true)
  }

  return (
    <section>
      <h3>購入予定</h3>
      <button className="secondary-btn want-add-btn" onClick={() => setShowWant(true)}>
        ＋ 欲しいフレーバーを追加
      </button>
      {state.plans.length === 0 && (
        <EmptyCard
          title="購入予定はありません"
          text="買い足しと欲しいものを、ここにまとめられます。"
        />
      )}
      <ul className="plan-list">
        {state.plans.map((p) => (
          <li key={p.id} className="plan-row">
            <span className="grow">
              <strong>{p.name}</strong> <small className="muted">{p.brand}</small>
              {!p.flavorId && <span className="want-chip">欲しい</span>}
              <span className="plan-edit">
                <input type="number" className="small-input" value={p.gramsEach} min={1}
                  onChange={(e) => update((s) => ({
                    ...s, plans: s.plans.map((x) => x.id === p.id ? { ...x, gramsEach: Math.max(1, Number(e.target.value) || 1) } : x),
                  }))} />g ×
                <input type="number" className="small-input" value={p.quantity} min={1}
                  onChange={(e) => update((s) => ({
                    ...s, plans: s.plans.map((x) => x.id === p.id ? { ...x, quantity: Math.min(100, Math.max(1, Math.floor(Number(e.target.value)) || 1)) } : x),
                  }))} />箱
              </span>
            </span>
            <button className="secondary-btn" onClick={() => complete(p)}>購入済み</button>
            <button className="ghost-btn danger" onClick={() =>
              update((s) => ({ ...s, plans: s.plans.filter((x) => x.id !== p.id) }), '取り消しました', true)
            }>取消</button>
          </li>
        ))}
      </ul>

      <h3>残りわずか候補</h3>
      {low.length === 0 && (
        <EmptyCard
          title="残りわずかのフレーバーはありません"
          text={`総量が${state.settings.lowStockThreshold}g以下になると、ここに出ます。`}
        />
      )}
      <ul className="flavor-list">
        {low.map((f) => (
          <li key={f.id} className="flavor-row">
            <button className="flavor-row-main" onClick={() => onOpen(f.id)}>
              <span className="thumb placeholder" style={{ background: brandColor(f.brand) }}>{brandAbbr(f.brand)}</span>
              <span className="flavor-row-text">
                <span className="flavor-row-name">{f.name}</span>
                <span className="muted">{f.brand}</span>
              </span>
              <span className="flavor-row-grams">
                {openedRemaining(f)}<small>g</small>
                {unopenedBoxes(f).length > 0 && (
                  <small className="muted"> 総量{totalGrams(f)}g</small>
                )}
              </span>
            </button>
            <span className="shopping-actions">
              {!plannedIds.has(f.id) && (
                <button className="secondary-btn" onClick={() =>
                  update((s) => ({
                    ...s,
                    plans: [...s.plans, {
                      id: uid(), flavorId: f.id, brand: f.brand, name: f.name,
                      gramsEach: 50, quantity: 1, createdAt: Date.now(),
                    }],
                  }), '購入予定に入れました')
                }>予定に入れる</button>
              )}
              <button className="ghost-btn finish-btn" onClick={() =>
                markFinishWhenEmpty(update, f, plannedIds.has(f.id))
              }>使い切り終了</button>
            </span>
          </li>
        ))}
      </ul>

      {finishers.length > 0 && (
        <>
          <h3>使い切り終了予定</h3>
          <p className="muted shopping-note">残量が0になると、棚から消えます。</p>
          <ul className="flavor-list">
            {finishers.map((f) => (
              <li key={f.id} className="flavor-row">
                <button className="flavor-row-main" onClick={() => onOpen(f.id)}>
                  <span className="thumb placeholder" style={{ background: brandColor(f.brand) }}>{brandAbbr(f.brand)}</span>
                  <span className="flavor-row-text">
                    <span className="flavor-row-name">{f.name}</span>
                    <span className="muted">{f.brand}</span>
                  </span>
                  <span className="flavor-row-grams">
                    {openedRemaining(f)}<small>g</small>
                    {unopenedBoxes(f).length > 0 && (
                      <small className="muted"> 総量{totalGrams(f)}g</small>
                    )}
                  </span>
                </button>
                <button className="ghost-btn finish-btn" onClick={() => unmarkFinishWhenEmpty(update, f)}>
                  戻す
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {showWant && (
        <WantFlavorSheet state={state} update={update} onClose={() => setShowWant(false)} />
      )}

      {registering && (
        <FlavorForm
          title="在庫に登録"
          initial={{
            id: registering.id,
            brand: registering.brand,
            name: registering.name,
            leaf: registering.leaf ?? 'blonde',
            containers: Array.from({ length: registering.quantity }, () => ({
              id: uid(), gramsEach: registering.gramsEach,
              remaining: registering.gramsEach, opened: false,
            })),
            sortOrder: 0,
            createdAt: registering.createdAt,
            updatedAt: registering.createdAt,
          }}
          onClose={() => setRegistering(null)}
          onSave={(data) => {
            const planId = registering.id
            update((s) => {
              // 二重保存で同じ購入分を2回足さない
              if (!s.plans.some((p) => p.id === planId)) return s
              // 登録済みの同名フレーバーがあれば、重複させずそちらへ足す
              const key = `${normalizeSearch(data.brand)}|${normalizeSearch(data.name)}`
              const existing = s.flavors.find((f) =>
                `${normalizeSearch(f.brand)}|${normalizeSearch(f.name)}` === key)
              const flavors = existing
                ? s.flavors.map((f) =>
                    f.id === existing.id ? mergeRegisteredFlavor(f, data) : f)
                : [...s.flavors, {
                    id: uid(), ...data, sortOrder: s.flavors.length,
                    createdAt: Date.now(), updatedAt: Date.now(),
                  }]
              return { ...s, flavors, plans: s.plans.filter((p) => p.id !== planId) }
            }, '在庫に登録しました', true)
            setRegistering(null)
          }}
        />
      )}
    </section>
  )
}

// まだ持っていない「欲しい」フレーバーをカタログから選んで購入予定に入れるシート。
// 在庫にあるものを選んだ場合は、従来通り買い足し（flavorId付き）として入れる。
function WantFlavorSheet({ state, update, onClose }: {
  state: AppState; update: Update; onClose: () => void
}) {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [query, setQuery] = useState('')
  const [manual, setManual] = useState(false)
  const [brand, setBrand] = useState('')
  const [name, setName] = useState('')
  const [leaf, setLeaf] = useState<Leaf>('blonde')

  useEffect(() => { loadCatalog().then(({ entries }) => setCatalog(entries)) }, [])

  const keyOf = (b: string, n: string) => `${normalizeSearch(b)}|${normalizeSearch(n)}`
  const ownedByKey = useMemo(() => {
    const map = new Map<string, Flavor>()
    for (const f of state.flavors) {
      if (!f.finished) map.set(keyOf(f.brand, f.name), f)
    }
    return map
  }, [state.flavors])
  const plannedKeys = useMemo(
    () => new Set(state.plans.map((p) => keyOf(p.brand, p.name))),
    [state.plans],
  )

  const results = useMemo(() => {
    if (!query.trim()) return []
    return catalog
      .map((c) => ({ c, rank: flavorSearchRank(query, c.brand, c.name) }))
      .filter((x) => x.rank !== Infinity)
      .sort((a, b) => a.rank - b.rank
        || a.c.brand.localeCompare(b.c.brand) || a.c.name.localeCompare(b.c.name))
      .slice(0, 50)
      .map((x) => x.c)
  }, [catalog, query])

  const add = (entry: CatalogEntry) => {
    const owned = ownedByKey.get(keyOf(entry.brand, entry.name))
    update((s) => ({
      ...s,
      plans: [...s.plans, {
        id: uid(),
        ...(owned ? { flavorId: owned.id } : {}),
        brand: entry.brand, name: entry.name, leaf: entry.leaf,
        gramsEach: entry.sizes[0]?.grams ?? 50, quantity: 1, createdAt: Date.now(),
      }],
    }), owned ? '購入予定に入れました' : '欲しいリストに入れました')
    onClose()
  }

  return (
    <Sheet title="欲しいフレーバーを追加" onClose={onClose}>
      <input
        className="text-input" placeholder="ブランド・フレーバー名で検索（日本語OK）"
        value={query} autoComplete="off" autoCorrect="off" spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!query.trim() && (
        <p className="muted suggest-note">カタログから選んで追加できます。</p>
      )}
      {query.trim() && catalog.length === 0 && <p className="muted suggest-note">カタログを読み込み中…</p>}
      {query.trim() && catalog.length > 0 && results.length === 0 && (
        <p className="muted suggest-note">候補が見つかりませんでした。下の手入力で追加できます。</p>
      )}
      {results.length > 0 && (
        <ul className="suggest-list want-list">
          {results.map((c) => {
            const key = keyOf(c.brand, c.name)
            const planned = plannedKeys.has(key)
            const ownedFlavor = ownedByKey.get(key)
            // 在庫ありは開封残量と未開封を分けて出し、買い足すか判断しやすくする
            const ownedLabel = ownedFlavor && (() => {
              const opened = openedRemaining(ownedFlavor)
              const unopened = unopenedGrams(ownedFlavor)
              const parts = [
                ...(opened > 0 || unopened === 0 ? [`残り${opened}g`] : []),
                ...(unopened > 0 ? [`未開封${unopened}g`] : []),
              ]
              return `在庫あり ${parts.join('＋')}`
            })()
            return (
              <li key={`${c.brand}-${c.name}`}>
                <button type="button" disabled={planned} onClick={() => add(c)}
                  className={ownedFlavor ? 'want-owned-row' : undefined}>
                  <span className="want-main">
                    <span className="dot" style={{ background: brandColor(c.brand) }} />
                    {c.name}<small className="muted"> {c.brand}・{leafLabel(c.leaf)}
                      {c.sizes.length > 0 && `・${c.sizes.map((s) => `${s.grams}g`).join('/')}`}</small>
                  </span>
                  {ownedLabel && <span className="want-chip owned">{ownedLabel}</span>}
                  {planned && <span className="want-chip planned">予定済み</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {!manual ? (
        <button className="ghost-btn" onClick={() => setManual(true)}>候補にないものは手入力で追加</button>
      ) : (
        <>
          <label className="field-label" htmlFor="want-brand">ブランド</label>
          <input id="want-brand" className="text-input" placeholder="例: AL FAKHER"
            value={brand} autoComplete="off" onChange={(e) => setBrand(e.target.value)} />
          <label className="field-label" htmlFor="want-name">フレーバー</label>
          <input id="want-name" className="text-input" placeholder="例: Mint"
            value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <label className="field-label">葉の種類</label>
          <div className="seg leaf-seg">
            <button className={leaf === 'blonde' ? 'on' : ''} onClick={() => setLeaf('blonde')}>ブロンド</button>
            <button className={leaf === 'dark' ? 'on' : ''} onClick={() => setLeaf('dark')}>ダーク</button>
            <button className={leaf === 'cigar' ? 'on' : ''} onClick={() => setLeaf('cigar')}>シガー</button>
            <button className={leaf === 'nonnicotine' ? 'on' : ''} onClick={() => setLeaf('nonnicotine')}>ノンニコチン</button>
          </div>
          <div className="form-actions">
            <button className="primary-btn" disabled={!brand.trim() || !name.trim()
              || plannedKeys.has(keyOf(brand, name))}
              onClick={() => add({ brand: brand.trim(), name: name.trim(), leaf, sizes: [] })}>
              {plannedKeys.has(keyOf(brand, name)) ? 'すでに予定に入っています' : '欲しいリストに入れる'}
            </button>
          </div>
        </>
      )}
    </Sheet>
  )
}

// 数値設定の入力欄。入力中は文字列のまま保持し、空欄や途中入力でも
// 勝手に初期値へ戻らない。確定（フォーカスを外す／Enter）で保存する。
function NumberSetting({ value, min, onCommit }: {
  value: number; min: number; onCommit: (v: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    if (text === null) return
    const n = Number(text)
    if (text.trim() !== '' && Number.isFinite(n)) onCommit(Math.max(min, n))
    setText(null)
  }
  return (
    <input type="number" inputMode="numeric" className="text-input small-input"
      value={text ?? String(value)}
      onFocus={(e) => { setText(String(value)); e.target.select() }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

// 複数アカウント切り替え。保存済みアカウントの一覧と、別アカウントの追加。
// 設定画面（追加フォームあり）とログイン画面（一覧のみ）で共用する。
function AccountSwitcher({ accounts, currentUserId, busy, showAddForm, onSwitch, onRemove, onAdd }: {
  accounts: SavedAccount[]
  currentUserId: string | null
  busy: boolean
  showAddForm: boolean
  onSwitch: (a: SavedAccount) => Promise<string | null>
  onRemove: (userId: string) => void
  onAdd: (
    email: string, password: string, mode: 'login' | 'signup',
  ) => Promise<{ error: string | null; msg?: string }>
}) {
  const [showForm, setShowForm] = useState(false)
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  const [isError, setIsError] = useState(false)
  const [formBusy, setFormBusy] = useState(false)

  const sorted = [...accounts].sort((a, b) =>
    Number(b.userId === currentUserId) - Number(a.userId === currentUserId))

  const doSwitch = async (a: SavedAccount) => {
    if (busy || formBusy || a.userId === currentUserId) return
    setMsg(''); setIsError(false)
    const error = await onSwitch(a)
    if (error) { setIsError(true); setMsg(error) }
  }

  const doRemove = (a: SavedAccount) => {
    if (busy || formBusy) return
    if (!window.confirm(
      `${a.email || 'このアカウント'} をこの端末の保存済み一覧から削除しますか？\n`
      + 'アカウント自体やデータは消えません。再度使うときはログインし直してください。',
    )) return
    onRemove(a.userId)
    setIsError(false)
    setMsg('保存済み一覧から削除しました。')
  }

  const submit = async () => {
    if (busy || formBusy || !email.trim() || pw.length < 6) return
    setFormBusy(true); setMsg(''); setIsError(false)
    const result = await onAdd(email, pw, mode)
    setFormBusy(false)
    setPw('')
    if (result.error) {
      setIsError(true); setMsg(result.error)
    } else {
      setEmail('')
      setShowForm(false)
      setIsError(false)
      setMsg(result.msg ?? 'アカウントを追加しました。')
    }
  }

  return (
    <div className="account-switcher">
      <h3>アカウント切り替え</h3>
      {sorted.length > 0 ? (
        <ul className="account-list">
          {sorted.map((a) => {
            const isCurrent = a.userId === currentUserId
            return (
              <li key={a.userId} className={isCurrent ? 'account-row current' : 'account-row'}>
                <button
                  type="button" className="account-main"
                  disabled={busy || formBusy || isCurrent}
                  onClick={() => void doSwitch(a)}
                  aria-label={isCurrent
                    ? `${a.email}（使用中）`
                    : `${a.email} に切り替える`}
                >
                  <span className="account-email">{a.email || '（メールアドレス不明）'}</span>
                  {isCurrent
                    ? <span className="badge account-current-badge">使用中</span>
                    : <span className="account-switch-label">切り替える</span>}
                </button>
                {!isCurrent && (
                  <button
                    type="button" className="ghost-btn danger account-remove"
                    disabled={busy || formBusy}
                    onClick={() => doRemove(a)}
                  >削除</button>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="muted">保存済みアカウントはまだありません。</p>
      )}
      <p className="muted account-note">
        切り替え用に、ログイン状態（トークン）をこの端末内に保存します。
        パスワードは保存しません。共有端末では使わないでください。
      </p>
      {showAddForm && !showForm && (
        <button type="button" className="secondary-btn" disabled={busy || formBusy}
          onClick={() => { setShowForm(true); setMsg('') }}>
          別のアカウントでログイン
        </button>
      )}
      {showAddForm && showForm && (
        <div className="account-add-form">
          <div className="seg">
            <button type="button" className={mode === 'login' ? 'on' : ''}
              onClick={() => { setMode('login'); setMsg('') }}>ログイン</button>
            <button type="button" className={mode === 'signup' ? 'on' : ''}
              onClick={() => { setMode('signup'); setMsg('') }}>新規登録</button>
          </div>
          <p className="muted">
            {mode === 'login'
              ? '追加するアカウントのメールアドレスとパスワードを入力してください。成功するとそのアカウントに切り替わります。'
              : '新しいアカウント（開発用など）を作って、そのまま切り替えます。'}
          </p>
          <div className="col-gap">
            <input
              className="text-input" type="email" inputMode="email" autoComplete="email"
              placeholder="you@example.com" value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
            />
            <PasswordField
              value={pw} onChange={setPw}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="パスワード（6文字以上）"
              onEnter={() => void submit()}
            />
          </div>
          <div className="row-gap">
            <button type="button" className="primary-btn small grow"
              disabled={!email.trim() || pw.length < 6 || busy || formBusy}
              onClick={() => void submit()}>
              {formBusy ? '処理中…' : mode === 'login' ? 'ログインして追加' : '登録して追加'}
            </button>
            <button type="button" className="ghost-btn" disabled={busy || formBusy}
              onClick={() => { setShowForm(false); setPw(''); setMsg('') }}>
              キャンセル
            </button>
          </div>
        </div>
      )}
      {msg && <p className={isError ? 'login-error' : 'muted'}>{msg}</p>}
    </div>
  )
}

// ログイン中のユーザーがパスワードを設定・変更する。
// メールリンクで登録した既存ユーザーが、パスワードを持てるようにするための入口。
function PasswordSetting() {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState('')
  const [isError, setIsError] = useState(false)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!supabase || busy) return
    if (pw.length < 6) {
      setIsError(true); setMsg('パスワードは6文字以上にしてください。'); return
    }
    if (pw !== pw2) {
      setIsError(true); setMsg('2つのパスワードが一致しません。'); return
    }
    setBusy(true); setMsg('')
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) {
      setIsError(true); setMsg(authErrorJa(error.message))
    } else {
      setIsError(false)
      setMsg('パスワードを設定しました。次回からメールアドレスとこのパスワードでログインできます。')
      setPw(''); setPw2('')
    }
  }

  return (
    <div>
      <p className="muted">パスワードを設定・変更（6文字以上）</p>
      <div className="col-gap">
        <PasswordField value={pw} onChange={setPw} autoComplete="new-password"
          placeholder="新しいパスワード" onEnter={() => void save()} />
        <PasswordField value={pw2} onChange={setPw2} autoComplete="new-password"
          placeholder="もう一度入力" onEnter={() => void save()} />
      </div>
      <button className="secondary-btn" onClick={() => void save()}
        disabled={pw.length < 6 || !pw2 || busy}>
        {busy ? '設定中…' : 'パスワードを設定する'}
      </button>
      {msg && <p className={isError ? 'login-error' : undefined}>{msg}</p>}
    </div>
  )
}

// 管理者用の集計表示。stats_events は RLS で管理者だけが読めるため、
// 一般ユーザーには空（またはエラー）が返り、その旨を表示する。
function StatsViewer({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<StatsEvent[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    fetchStatsEvents()
      .then((data) => { if (alive) setRows(data) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [])

  const aggregated = useMemo(() => {
    const map = new Map<string, {
      brand: string; name: string; count: number; grams: number
      ratingSum: number; ratingCount: number
    }>()
    for (const r of rows ?? []) {
      const key = `${r.brand}\u0000${r.flavor_name}`
      const cur = map.get(key) ?? {
        brand: r.brand, name: r.flavor_name, count: 0, grams: 0, ratingSum: 0, ratingCount: 0,
      }
      cur.count += 1
      cur.grams = round1(cur.grams + (Number(r.grams) || 0))
      if (r.rating > 0) { cur.ratingSum += r.rating; cur.ratingCount += 1 }
      map.set(key, cur)
    }
    return [...map.values()].sort((a, b) => b.count - a.count || b.grams - a.grams)
  }, [rows])

  return (
    <Sheet title="集計（管理者のみ）" onClose={onClose}>
      {failed ? (
        <p className="muted">集計を取得できませんでした。管理者のみ閲覧できます。</p>
      ) : rows === null ? (
        <p className="muted">読み込んでいます…</p>
      ) : rows.length === 0 ? (
        <p className="muted">
          集計データがまだありません。管理者以外のアカウントでは表示されません
          （管理者のみ閲覧できます）。
        </p>
      ) : (
        <>
          <p className="muted">
            匿名ログ {rows.length}件 ・ {aggregated.length}フレーバー（回数が多い順）
          </p>
          <ul className="stats-list">
            {aggregated.map((a) => (
              <li key={`${a.brand}-${a.name}`} className="stats-row">
                <span className="grow">
                  <span className="stats-name">{a.name}</span>
                  <small className="muted"> {a.brand}</small>
                </span>
                <span className="stats-num">{a.count}回</span>
                <span className="stats-num">{fmtNum(a.grams)}g</span>
                <span className="stats-num">
                  {a.ratingCount > 0 ? `★${(a.ratingSum / a.ratingCount).toFixed(1)}` : '★—'}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  )
}

// バックアップ: 在庫CSV／記録CSV／全データJSONの書き出しと、JSONの取り込み（復元）。
// 取り込みは今のデータを置き換えるので確認を挟み、取り消しトーストでも戻せる。
function BackupSection({ state, update }: { state: AppState; update: Update }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')

  const importFile = async (file: File) => {
    setError('')
    const imported = parseBackupJson(await file.text())
    if (!imported) {
      setError('このファイルは読み込めませんでした。書き出したバックアップJSONを選んでください。')
      return
    }
    const ok = confirm(
      `バックアップを取り込みますか？\n` +
      `フレーバー${imported.flavors.length}件・記録${imported.sessions.length}件で、今のデータを置き換えます。`,
    )
    if (!ok) return
    update(() => imported, 'バックアップを取り込みました', true)
  }

  return (
    <div>
      <h3>データを書き出す</h3>
      <p className="muted">
        在庫と記録をファイルに保存できます。JSONは全データのバックアップで、
        あとから取り込んで復元できます。
      </p>
      <div className="col-gap">
        <button className="secondary-btn" onClick={() => exportStockCsv(state)}>在庫CSVをダウンロード</button>
        <button className="secondary-btn" onClick={() => exportSessionsCsv(state)}>記録CSVをダウンロード</button>
        <button className="secondary-btn" onClick={() => exportJson(state)}>全データJSONをダウンロード</button>
        <button className="ghost-btn" onClick={() => fileRef.current?.click()}>
          バックアップJSONを取り込む（復元）
        </button>
      </div>
      <input
        ref={fileRef} type="file" accept=".json,application/json" hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importFile(f)
        }}
      />
      {error && <p className="warn">{error}</p>}
    </div>
  )
}

type BulkTareRow = {
  key: string
  flavor: Flavor
  container: Flavor['containers'][number] | null
  label: string
  tareGrams: number | undefined
  status: string
}

// 風袋（容器の重さ）の一括設定。同じタッパーを複数使っている場合に、
// フレーバー／容器を複数選んで同じ重さをまとめて登録できる。
// 未開封ストックのみで開封中容器が無いフレーバーも一覧に出し、
// 設定時に残量0gの開封中容器を作って保存先を用意する。
function BulkTareSection({ state, update }: { state: AppState; update: Update }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [tareText, setTareText] = useState('')

  const rows = useMemo<BulkTareRow[]>(() => {
    const list = state.flavors.filter((f) => !f.finished).flatMap<BulkTareRow>((f) => {
      const opened = f.containers.filter((c) => c.opened)
      const unopened = unopenedSummary(f)
      const unopenedText = unopened
        .map((u) => `${u.gramsEach}g×${u.count}箱`)
        .join('、')
      const finishedText = f.finished ? '終了・' : ''
      if (opened.length === 0) {
        return [{
          key: `flavor:${f.id}`,
          flavor: f,
          container: null,
          label: '',
          tareGrams: undefined,
          status: unopened.length > 0
            ? `${finishedText}未開封のみ（${unopenedText}）・開封中なし`
            : `${finishedText}開封中なし・未開封なし`,
        }]
      }
      return opened.map((c, i) => ({
        key: `container:${c.id}`,
        flavor: f,
        container: c,
        label: opened.length > 1 ? `容器${i + 1}` : '',
        tareGrams: c.tareGrams,
        status: `${finishedText}開封中 残量${c.remaining}g` +
          (unopened.length > 0 ? `・未開封${unopenedText}` : ''),
      }))
    })
    return list.sort((a, b) =>
      a.flavor.brand.localeCompare(b.flavor.brand) ||
      a.flavor.name.localeCompare(b.flavor.name))
  }, [state.flavors])

  const visible = rows.filter((r) => matchesFlavorQuery(query, r.flavor.brand, r.flavor.name))
  const selectedRows = rows.filter((r) => selected.has(r.key))
  const overwriteCount = selectedRows.filter((r) => r.tareGrams != null).length
  const deletableCount = overwriteCount
  const tareValue = tareText.trim() === '' ? NaN : Number(tareText)
  const tareValid = Number.isFinite(tareValue) && tareValue > 0

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const selectVisible = (onlyUnregistered: boolean) => setSelected((prev) => {
    const next = new Set(prev)
    for (const r of visible) {
      if (onlyUnregistered && r.tareGrams != null) continue
      next.add(r.key)
    }
    return next
  })

  const applyAll = (value: number | undefined) => {
    if (selected.size === 0) return
    const containerIds = new Set(
      selectedRows.flatMap((r) => (r.container ? [r.container.id] : [])),
    )
    const flavorIds = new Set(
      selectedRows.filter((r) => !r.container).map((r) => r.flavor.id),
    )
    update(
      (s) => ({
        ...s,
        flavors: s.flavors.map((f) => {
          const hasSelectedContainer = f.containers.some((c) => containerIds.has(c.id))
          if (!hasSelectedContainer && !flavorIds.has(f.id)) return f
          const containers = f.containers.map((c) =>
            containerIds.has(c.id) ? { ...c, tareGrams: value } : c)
          if (value == null || !flavorIds.has(f.id)) return { ...f, containers }
          if (!containers.some((c) => c.opened)) {
            // 未開封のみ等で保存先が無い場合は、登録フォームと同様に
            // 残量0gの開封中容器を作って風袋を保存する。
            return {
              ...f,
              containers: [
                ...containers,
                { id: uid(), gramsEach: 50, remaining: 0, opened: true, tareGrams: value },
              ],
            }
          }
          // 選択後に開封中容器ができた場合は、容器を増やさず先頭の容器へ保存する。
          let applied = false
          return {
            ...f,
            containers: containers.map((c) => {
              if (applied || !c.opened) return c
              applied = true
              return { ...c, tareGrams: value }
            }),
          }
        }),
      }),
      value == null
        ? `${deletableCount}件の容器の重さの登録を消しました`
        : `${selected.size}件に風袋 ${round1(value)}g を設定しました`,
      true,
    )
    setSelected(new Set())
  }

  const registeredCount = rows.filter((r) => r.tareGrams != null).length

  return (
    <div>
      <h3>風袋をまとめて設定</h3>
      <p className="muted">
        同じタッパーを使っているフレーバーを複数選んで、容器の重さを一気に登録できます。
        未開封のみのフレーバーも表示します。
        登録すると残量変更で容器込みの量った値から残量を出せます。
        {rows.length > 0 && `全${rows.length}件のうち${registeredCount}件が登録済みです。`}
      </p>
      <button className="secondary-btn" disabled={rows.length === 0} onClick={() => setOpen(true)}>
        フレーバーを選んでまとめて設定
      </button>
      {rows.length === 0 && <p className="muted">フレーバーがまだありません。</p>}

      {open && (
        <Sheet title="風袋をまとめて設定" onClose={() => setOpen(false)}>
          <label className="field-label">容器（タッパー）の重さ（g）</label>
          <div className="row-gap">
            <input className="text-input grow" type="number" inputMode="decimal"
              placeholder="空の容器を量った値" value={tareText}
              onChange={(e) => setTareText(e.target.value)}
              onFocus={(e) => e.target.select()} />
            <span>g</span>
          </div>

          <label className="field-label">対象のフレーバー・容器</label>
          <input className="text-input" type="search" placeholder="フレーバー・ブランドで検索（日本語OK）"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="chip-row">
            <button className="chip" onClick={() => selectVisible(false)}>表示中をすべて選択</button>
            <button className="chip" onClick={() => selectVisible(true)}>表示中の未登録だけ選択</button>
            <button className="chip" disabled={selected.size === 0}
              onClick={() => setSelected(new Set())}>選択解除</button>
          </div>
          <p className="muted">
            {selected.size}件を選択中
            {overwriteCount > 0 && `（うち${overwriteCount}件は登録済みで上書きになります）`}
          </p>

          {visible.length === 0 ? (
            <p className="empty">該当するフレーバーがありません。</p>
          ) : (
            <ul className="tare-bulk-list">
              {visible.map(({ key, flavor, label, status, tareGrams }) => {
                const checked = selected.has(key)
                return (
                  <li key={key}>
                    <label className={checked ? 'tare-bulk-row on' : 'tare-bulk-row'}>
                      <input type="checkbox" className="tare-bulk-check"
                        checked={checked} onChange={() => toggle(key)} />
                      <span className="grow tare-bulk-name">
                        <span className="tare-bulk-flavor">
                          {flavor.name}{label && <small className="muted">（{label}）</small>}
                        </span>
                        <small className="muted">{flavor.brand} ・ {status}</small>
                      </span>
                      {tareGrams != null ? (
                        <span className="badge">
                          風袋{tareGrams}g{checked ? '・上書き' : ''}
                        </span>
                      ) : (
                        <span className="tare-bulk-unregistered">未登録</span>
                      )}
                    </label>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="form-actions">
            <button className="primary-btn" disabled={selected.size === 0 || !tareValid}
              onClick={() => applyAll(round1(tareValue))}>
              選択した{selected.size}件に設定
            </button>
            <button className="ghost-btn danger tare-bulk-delete"
              disabled={deletableCount === 0}
              onClick={() => applyAll(undefined)}>
              選択中の登録済み{deletableCount}件の登録を消す（未登録に戻す）
            </button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

// 設定タブのグループ（折りたたみ）。開閉状態は端末に覚える。
function SettingsGroup({ id, title, defaultOpen = false, children }: {
  id: string; title: string; defaultOpen?: boolean; children: React.ReactNode
}) {
  const [open, setOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(`settingsGroup:${id}`)
      return saved === null ? defaultOpen : saved === '1'
    } catch { return defaultOpen }
  })
  const toggle = () => setOpen((v) => {
    try { localStorage.setItem(`settingsGroup:${id}`, v ? '0' : '1') } catch { /* 保存できなくても開閉はする */ }
    return !v
  })
  return (
    <div className="settings-group">
      <button className="settings-group-head" aria-expanded={open} onClick={toggle}>
        <span className="grow">{title}</span>
        <span className={open ? 'settings-chevron open' : 'settings-chevron'} aria-hidden="true">▾</span>
      </button>
      {open && <div className="settings-group-body">{children}</div>}
    </div>
  )
}

// 持ち物画面（記録タブから開く）。持っているハガル／ヒートマネジメントを
// まとめた別画面。風袋の一括設定は設定タブに置く。
function BelongingsSheet({ state, update, onClose }: {
  state: AppState; update: Update; onClose: () => void
}) {
  return (
    <Sheet title="持ち物" onClose={onClose}>
      <p className="muted">登録しておくと、記録のときに選べます。</p>
      <OwnedManager kind="hagal" state={state} update={update} />
      <OwnedManager kind="heat" state={state} update={update} />
    </Sheet>
  )
}

function SettingsTab({
  state, update, userId, demoMode, onExitDemo,
  savedAccounts, accountBusy, onSwitchAccount, onRemoveAccount, onAddAccount, onLogout,
}: {
  state: AppState; update: Update; userId: string | null; demoMode: boolean
  onExitDemo: () => void
  savedAccounts: SavedAccount[]; accountBusy: boolean
  onSwitchAccount: (a: SavedAccount) => Promise<string | null>
  onRemoveAccount: (userId: string) => void
  onAddAccount: (
    email: string, password: string, mode: 'login' | 'signup',
  ) => Promise<{ error: string | null; msg?: string }>
  onLogout: () => Promise<void>
}) {
  const [showStats, setShowStats] = useState(false)
  const setSetting = (key: 'lowStockThreshold' | 'containerCapacity', value: number) =>
    update((s) => ({ ...s, settings: { ...s.settings, [key]: value } }))

  return (
    <section>
      <SettingsGroup id="display" title="表示">
        <label className="field-label">残りわずかの基準</label>
        <div className="row-gap">
          <NumberSetting value={state.settings.lowStockThreshold} min={0}
            onCommit={(v) => setSetting('lowStockThreshold', v)} />
          <span>g以下（開封中＋未開封の総量）で「残り少」</span>
        </div>
        <label className="field-label">棚の中身の高さの分母（容器の満量）</label>
        <div className="row-gap">
          <NumberSetting value={state.settings.containerCapacity} min={1}
            onCommit={(v) => setSetting('containerCapacity', v)} />
          <span>g</span>
        </div>

        <BulkTareSection state={state} update={update} />
      </SettingsGroup>

      <SettingsGroup id="data" title="データ">
        <BackupSection state={state} update={update} />

        <h3>匿名集計</h3>
        <label className="toggle-row">
          <span className="grow">匿名集計に協力する</span>
          <input
            type="checkbox" className="toggle-input"
            checked={Boolean(state.settings.statsOptIn)}
            onChange={(e) => {
              const on = e.target.checked
              update(
                (s) => ({ ...s, settings: { ...s.settings, statsOptIn: on } }),
                on ? '匿名集計への協力をONにしました' : '匿名集計への協力をOFFにしました',
              )
            }}
          />
          <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb" /></span>
        </label>
        <p className="muted">
          ONにすると、フレーバー名・ブランド・使用量・評価だけを匿名で送ります。
        </p>
        <details className="more-note">
          <summary>詳しく</summary>
          <p className="muted">
            ミックス記録を保存したときに送ります。名前やメールアドレスは送りません。
            集計結果は管理者だけが見て、他の利用者には表示されません。
            {demoMode && 'デモモードでは送信されません。'}
          </p>
        </details>
        <button className="secondary-btn" disabled={demoMode || !userId}
          onClick={() => setShowStats(true)}>
          集計を見る（管理者のみ）
        </button>
        {showStats && <StatsViewer onClose={() => setShowStats(false)} />}
      </SettingsGroup>

      <SettingsGroup id="account" title="アカウント">
        {demoMode && <p className="muted">デモモードです。データはこの端末の中だけに保存されます。</p>}
        {demoMode && (
          <button className="primary-btn" onClick={onExitDemo}>デモを終了してログインへ</button>
        )}
        {supabase && (
          <AccountSwitcher
            accounts={savedAccounts} currentUserId={userId} busy={accountBusy}
            showAddForm
            onSwitch={onSwitchAccount} onRemove={onRemoveAccount} onAdd={onAddAccount}
          />
        )}
        {userId && supabase && <PasswordSetting />}
        {userId && supabase && (
          <button className="ghost-btn" disabled={accountBusy}
            onClick={() => void onLogout()}>ログアウト</button>
        )}

        <FlavorNameRepairCheck state={state} update={update} />

        <AppVersionInfo />
      </SettingsGroup>
    </section>
  )
}

// 現在のバージョン（ビルド日時）表示と、手動の更新確認。
// ホーム画面アプリが古い版のままになっていないか、ここで確認できる。
function AppVersionInfo() {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const label = buildVersionLabel()

  const checkUpdate = async () => {
    setBusy(true)
    setMsg('')
    try {
      const check = (window as unknown as {
        __flavorLogCheckUpdate?: () => Promise<boolean>
      }).__flavorLogCheckUpdate
      if (!check) {
        setMsg('この環境では更新確認ができません。ページを再読み込みしてください。')
        return
      }
      const found = await check()
      setMsg(found
        ? '新しいバージョンが見つかりました。まもなく切り替わります。'
        : '最新バージョンです。')
    } catch {
      setMsg('更新確認に失敗しました。通信環境を確認して、もう一度試してください。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <h3>バージョン</h3>
      <p className="muted">現在のバージョン: {label} ビルド</p>
      <button className="secondary-btn" onClick={() => void checkUpdate()} disabled={busy}>
        {busy ? '確認中…' : '更新を確認'}
      </button>
      {msg && <p className="muted">{msg}</p>}
    </div>
  )
}

// 持ち物画面の「持っているハガル／ヒートマネジメント」。2段階ピッカーか
// 手入力で所有器具を登録し、記録フォームではこの一覧から選ぶ。
// 登録後も名前を編集できる（手入力の書き換え／ピッカーからの選び直し）。
// 名前を変えても過去の記録に保存された名前はそのまま残る。
function OwnedManager({ kind, state, update }: {
  kind: 'heat' | 'hagal'; state: AppState; update: Update
}) {
  const ownedLabel = kind === 'hagal' ? '持っているハガル' : '持っているヒートマネジメント'
  const shortLabel = kind === 'hagal' ? 'ハガル' : 'ヒートマネジメント'
  const pickLabel = kind === 'hagal' ? 'メーカー・モデル' : 'カテゴリ・モデル'
  const example = kind === 'hagal' ? 'Oblako Phunnel M' : 'Kaloud Lotus I+'
  const [showPicker, setShowPicker] = useState(false)
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [showEditPicker, setShowEditPicker] = useState(false)
  const owned = ownedList(state, kind)
  const usage = presetUsage(state, kind)

  const add = (raw: string) => {
    const name = raw.trim()
    if (!name || owned.includes(name)) return
    update(
      (s) => withOwnedList(s, kind, [...ownedList(s, kind), name]),
      `${ownedLabel}に追加しました`,
    )
  }

  const rename = (oldName: string, raw: string) => {
    const name = raw.trim()
    setShowEditPicker(false)
    if (!name || name === oldName) { setEditing(null); return }
    if (owned.includes(name)) {
      alert(`同じ名前の${shortLabel}がすでに登録されています`)
      return
    }
    update(
      (s) => withOwnedList(s, kind, ownedList(s, kind).map((x) => (x === oldName ? name : x))),
      '名前を変えました', true,
    )
    setEditing(null)
  }

  return (
    <div>
      <h3>{ownedLabel}</h3>
      <p className="muted">記録のときに選べます。名前は「編集」で変えられます。</p>
      <details className="more-note">
        <summary>詳しく</summary>
        <p className="muted">名前を変えても、過去の記録に保存された名前はそのまま残ります。</p>
      </details>
      <button className="ghost-btn bowl-pick-btn" onClick={() => setShowPicker(true)}>
        {pickLabel}から追加
      </button>
      <div className="row-gap">
        <input className="text-input grow" placeholder={`手入力で追加（例: ${example}）`} value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newName.trim()) { add(newName); setNewName('') }
          }} />
        <button className="secondary-btn" disabled={!newName.trim()} onClick={() => {
          add(newName)
          setNewName('')
        }}>追加</button>
      </div>
      {owned.length > 0 ? (
        <ul className="preset-list">
          {owned.map((name) => {
            const u = usage.get(name)
            return (
              <Fragment key={name}>
              <li>
                <span className="grow">
                  {name}
                  {u && <small className="muted"> {u.count}回 ・最終 {new Date(u.last).toLocaleDateString('ja-JP')}</small>}
                </span>
                <button className="ghost-btn" onClick={() => {
                  if (editing === name) { setEditing(null) } else { setEditing(name); setEditText(name) }
                }}>{editing === name ? '閉じる' : '編集'}</button>
                <button className="ghost-btn danger" onClick={() =>
                  update(
                    (s) => withOwnedList(s, kind, ownedList(s, kind).filter((x) => x !== name)),
                    '削除しました', true,
                  )
                }>削除</button>
              </li>
              {editing === name && (
                <li>
                  <div className="grow">
                    <div className="row-gap">
                      <input className="text-input grow" value={editText} autoFocus
                        placeholder={`新しい名前（例: ${example}）`}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') rename(name, editText) }} />
                      <button className="secondary-btn" disabled={!editText.trim()}
                        onClick={() => rename(name, editText)}>保存</button>
                      <button className="ghost-btn" onClick={() => setEditing(null)}>キャンセル</button>
                    </div>
                    <button className="mini-btn" onClick={() => setShowEditPicker(true)}>
                      {pickLabel}から選び直す
                    </button>
                  </div>
                </li>
              )}
              </Fragment>
            )
          })}
        </ul>
      ) : (
        <p className="muted">まだ登録がありません。{pickLabel}から選ぶか、手入力で追加してください。</p>
      )}
      {showPicker && (
        <CatalogPickerSheet
          kind={kind} state={state} value="" title={`${ownedLabel}を追加`} registered={owned}
          onClose={() => setShowPicker(false)}
          onPick={(name) => { add(name); setShowPicker(false) }}
        />
      )}
      {showEditPicker && editing && (
        <CatalogPickerSheet
          kind={kind} state={state} value={editing} title={`${pickLabel}から選び直す`}
          registered={owned.filter((x) => x !== editing)}
          onClose={() => setShowEditPicker(false)}
          onPick={(name) => rename(editing, name)}
        />
      )}
    </div>
  )
}

