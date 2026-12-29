export type Leaf = 'blonde' | 'dark' | 'cigar' | 'nonnicotine'

export const LEAF_LABELS: Record<Leaf, string> = {
  blonde: 'ブロンド',
  dark: 'ダーク',
  cigar: 'シガー',
  nonnicotine: 'ノンニコチン',
}

export const leafLabel = (leaf: Leaf) => LEAF_LABELS[leaf] ?? 'ブロンド'

// 種類の表示・並び替えの順番
export const LEAF_ORDER: Leaf[] = ['blonde', 'dark', 'cigar', 'nonnicotine']

export interface Container {
  id: string
  gramsEach: number // 内容量（未開封）/ 開封時は開けた箱の内容量
  remaining: number // 開封中のみ意味を持つ
  opened: boolean
  // 容器（タッパー）自体の重さ。量った値（容器込み）から残量を出す風袋引き用。
  // 旧データには無いので optional。
  tareGrams?: number
}

export interface Flavor {
  id: string
  brand: string
  name: string
  leaf: Leaf
  containers: Container[]
  finished?: boolean
  // 買い足さず、残りを使い切ったら終了する予定。風袋付き容器は次回用に残す。
  // 旧データには無いので optional。総量が0になった時点で finished になる。
  finishWhenEmpty?: boolean
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export interface SessionItem {
  flavorId: string
  brand: string
  name: string
  ratio: number // %
  grams: number
}

export interface Session {
  id: string
  createdAt: number
  totalGrams: number
  items: SessionItem[]
  rating: number // 0-5, 0 = 星なし
  memo: string
  favorite: boolean
  heat: string
  hagal: string
  deducted: boolean
}

export interface PurchasePlan {
  id: string
  // 在庫にあるフレーバーの買い足しは flavorId 付き。
  // まだ持っていない「欲しい」フレーバーは flavorId なしで、買ったら在庫登録する。
  flavorId?: string
  brand: string
  name: string
  // 「欲しい」の登録時に葉種を引き継ぐための任意項目。旧データには無い。
  leaf?: Leaf
  gramsEach: number
  quantity: number
  createdAt: number
}

export interface Preset {
  id: string
  kind: 'heat' | 'hagal'
  name: string
}

export interface HistoryEntry {
  id: string
  flavorId: string
  at: number
  delta: number
  reason: string
  note?: string
}

export interface Settings {
  lowStockThreshold: number
  containerCapacity: number
  // 匿名集計への協力（初期OFF）。旧データには無い場合があるので optional
  statsOptIn?: boolean
  // 持っているハガル（ボウル）の名前一覧。旧データには無い場合があるので optional
  ownedHagals?: string[]
  // 持っているヒートマネジメントの名前一覧。旧データには無い場合があるので optional
  ownedHeats?: string[]
}

export interface AppState {
  flavors: Flavor[]
  sessions: Session[]
  plans: PurchasePlan[]
  presets: Preset[]
  history: HistoryEntry[]
  settings: Settings
}

export const emptyState = (): AppState => ({
  flavors: [],
  sessions: [],
  plans: [],
  presets: [],
  history: [],
  settings: { lowStockThreshold: 15, containerCapacity: 100, statsOptIn: false, ownedHagals: [], ownedHeats: [] },
})

export const uid = () =>
  Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

export const openedRemaining = (f: Flavor) =>
  round1(f.containers.filter((c) => c.opened).reduce((s, c) => s + c.remaining, 0))

export const unopenedBoxes = (f: Flavor) => f.containers.filter((c) => !c.opened)

export const unopenedSummary = (f: Flavor) => {
  const map = new Map<number, number>()
  for (const c of unopenedBoxes(f)) map.set(c.gramsEach, (map.get(c.gramsEach) ?? 0) + 1)
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([g, n]) => ({ gramsEach: g, count: n }))
}

// 未開封ストックの内容量合計
export const unopenedGrams = (f: Flavor) =>
  round1(unopenedBoxes(f).reduce((s, c) => s + c.gramsEach, 0))

// 総量 = 開封中の残量 + 未開封の内容量。並び替え・残りわずか判定・買い足し候補はこれで見る
export const totalGrams = (f: Flavor) =>
  round1(openedRemaining(f) + unopenedGrams(f))

// 使い切り終了予定は、残りわずかでも買い足し候補・残り少表示に出さない
export const isLowStock = (f: Flavor, threshold: number) =>
  !f.finished && !f.finishWhenEmpty && totalGrams(f) <= threshold

export const round1 = (n: number) => Math.round(n * 10) / 10
