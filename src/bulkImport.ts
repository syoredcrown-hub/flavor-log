import type { CatalogEntry } from './catalog'
import {
  brandSearchRank, canonicalBrandForAlias, flavorSearchRank, normalizeSearch,
} from './search'
import { round1, uid, type AppState, type Flavor, type Leaf } from './types'

// 友達が写真をAIに読ませて一括登録するためのプロンプト。
// 接頭辞を付けないよう明記するが、付いてしまった出力も下のパーサで吸収する。
export const BULK_AI_PROMPT =
  '添付した写真は自宅シーシャのフレーバーです。写真に写っているフレーバーをすべて読み取って、次の形式で1行に1つずつ出力してください。' +
  '開封済みは「ブランド名, フレーバー名」、未開封は「ブランド名, フレーバー名, 未開封50g」とだけ書いてください。' +
  '行頭に「開封済み:」「未開封:」などの接頭辞、見出し、箇条書き記号、番号は付けないでください。' +
  'ブランド名とフレーバー名は英語表記。同じフレーバーが2つある場合は同じ行を2回。' +
  '未開封は内容量が分かる場合その数字、分からなければ未開封50g。' +
  '読み取れないものはリストに入れず、コードブロックの後に書いてください。' +
  '説明文は付けず、リストだけをコードブロックで出力してください。'

export interface ParsedBulkRow {
  brand: string
  name: string
  /** null は開封中、数値は未開封1箱の内容量g */
  unopenedGrams: number | null
}

export interface BulkParseResult {
  rows: ParsedBulkRow[]
  invalid: number
}

type StockKind = 'opened' | 'unopened'

interface StatusPrefix {
  kind: StockKind
  grams?: number
  count?: number
  rest: string
}

const STATUS_WORD = '(?:未開封品|未開封|新品|開封済み|開封済|開封中|開封品|開封)'
const STATUS_PREFIX_RE = new RegExp(
  `^[\\[【(（]?\\s*(${STATUS_WORD})(?:の?(?:リスト|一覧|フレーバー|もの|箱|ストック))?` +
  `(?:\\s*[（(]\\s*(\\d+(?:\\.\\d+)?)\\s*g\\s*[）)]|\\s*(\\d+(?:\\.\\d+)?)\\s*g)?` +
  `(?:\\s*[×xX]\\s*(\\d+))?\\s*` +
  `(?:[\\]】)）]\\s*|[:：|｜、,]\\s*|[-–—]\\s+|\\s+|$)`,
)
const ENGLISH_STATUS_PREFIX_RE = /^(unopened|sealed|opened)\s*[:：|｜]\s*/i

function statusKind(word: string): StockKind {
  return word.startsWith('未') || word === '新品' ? 'unopened' : 'opened'
}

function extractStatusPrefix(input: string): StatusPrefix | null {
  const m = input.match(STATUS_PREFIX_RE)
  if (m) {
    return {
      kind: statusKind(m[1]),
      grams: m[2] ?? m[3] ? Number(m[2] ?? m[3]) : undefined,
      count: m[4] ? Number(m[4]) : undefined,
      rest: input.slice(m[0].length).trim(),
    }
  }
  const en = input.match(ENGLISH_STATUS_PREFIX_RE)
  if (en) {
    return {
      kind: en[1].toLowerCase() === 'opened' ? 'opened' : 'unopened',
      rest: input.slice(en[0].length).trim(),
    }
  }
  return null
}

// 箇条書き・番号・コードブロック・引用・強調など、AI出力の飾りを取り除く。
function stripLineDecorations(input: string): string {
  let s = input.replace(/^\uFEFF/, '').trim()
  for (let i = 0; i < 8; i++) {
    const before = s
    s = s
      .replace(/^```(?:plain\s*text|plaintext|text)?\s*/i, '')
      .replace(/\s*```$/, '')
      .replace(/^~~~(?:plain\s*text|plaintext|text)?\s*/i, '')
      .replace(/\s*~~~$/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^[-*+]\s*\[[ xX]\]\s*/, '')
      .replace(/^[・•▪▶✓✔]\s*/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^(?:\d{1,3}\s*[.)、]|[①-⑳])\s*/, '')
      .trim()
    const wrapped = s.match(/^(?:\*\*|__|`|「|『|“|")(.+?)(?:\*\*|__|`|」|』|”|")$/)
    if (wrapped) s = wrapped[1].trim()
    if (s === before) break
  }
  return s
}

function cleanField(input: string): string {
  return stripLineDecorations(input)
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const UNOPENED_FIELD_RE = new RegExp(
  `^(?:未開封品|未開封|新品)\\s*(?:[（(]?\\s*(\\d+(?:\\.\\d+)?)\\s*g?\\s*[）)]?)?(?:\\s*[×xX]\\s*(\\d+))?$`,
)
const OPENED_FIELD_RE = /^(?:開封済み|開封済|開封中|開封品|開封)$/
const GRAMS_FIELD_RE = /^(\d+(?:\.\d+)?)\s*(?:g|グラム)(?:\s*[×xX]\s*(\d+))?$/i
const BOX_COUNT_FIELD_RE = /^(\d+)\s*(?:箱|個|packs?)$/i
const TRAILING_STATUS_RE = new RegExp(
  `[（(\\[【]\\s*(${STATUS_WORD})(?:\\s*(\\d+(?:\\.\\d+)?)\\s*g)?(?:\\s*[×xX]\\s*(\\d+))?\\s*[）)\\]】]\\s*$`,
)

// ChatGPT等のAI出力ゆらぎに強い「まとめて登録」パーサ。
// 「開封済み: ブランド, 名前」「未開封: ブランド, 名前」（内容量なしは50g）、
// 箇条書き・番号・コードブロック、見出し行（開封済み: だけの行の後に続く行）も吸収する。
export function parseBulkText(text: string): BulkParseResult {
  const rows: ParsedBulkRow[] = []
  let invalid = 0
  let sectionKind: StockKind | null = null
  let sectionGrams: number | undefined

  for (const rawLine of text.split(/\r?\n/)) {
    let line = stripLineDecorations(rawLine.normalize('NFKC'))
    if (!line) continue
    if (/^(?:plain\s*text|plaintext|text|結果|リスト|フレーバー一覧|一覧)$/i.test(line)) continue
    if (/^(?:不明|読み取れ(?:ない|なかった|ません))[:：]/.test(line)) continue

    let prefixKind: StockKind | null = null
    let prefixGrams: number | undefined
    let prefixCount: number | undefined
    // 「- 開封済み: ...」「開封済み: - ...」のどちらでも剥がせるよう繰り返す
    for (let i = 0; i < 4; i++) {
      line = stripLineDecorations(line)
      const prefix = extractStatusPrefix(line)
      if (!prefix) break
      prefixKind = prefix.kind
      prefixGrams = prefix.grams ?? prefixGrams
      prefixCount = prefix.count ?? prefixCount
      line = prefix.rest
      if (!line) break
    }
    if (!line) {
      // 「開封済み:」だけの見出し行。以後の行に引き継ぐ
      if (prefixKind) {
        sectionKind = prefixKind
        sectionGrams = prefixGrams
      }
      continue
    }

    let fields = line.includes('|')
      ? line.replace(/^\|/, '').replace(/\|$/, '').split('|')
      : line.split(/[,，\t;；]/)
    fields = fields.map(cleanField).filter((f, i) => f !== '' || i === 0)
    if (fields.length === 1) {
      const single = fields[0]
      const sep = single.match(/^(.+?)\s+(?:\/|[-–—])\s+(.+)$/) ?? single.match(/^(.+?)[:：]\s*(.+)$/)
      if (sep) fields = [cleanField(sep[1]), cleanField(sep[2])]
    }
    // Markdown表の見出し・区切り行は読み飛ばす
    if (fields.every((f) => /^:?-{2,}:?$/.test(f))) continue
    if (
      fields.length >= 2 &&
      /^(?:ブランド|メーカー|brand|maker)$/i.test(fields[0]) &&
      /^(?:フレーバー(?:名)?|名前|flavor|name)$/i.test(fields[1])
    ) continue

    let kind: StockKind | null = prefixKind
    let grams: number | undefined = prefixGrams
    let count: number | undefined = prefixCount

    // 末尾の「未開封50g」「50g」「開封済み」「2箱」などを取り出す
    while (fields.length > 2) {
      const last = fields[fields.length - 1]
      const unopened = last.match(UNOPENED_FIELD_RE)
      const gramsOnly = last.match(GRAMS_FIELD_RE)
      const boxCount = last.match(BOX_COUNT_FIELD_RE)
      if (unopened) {
        kind = 'unopened'
        grams = unopened[1] ? Number(unopened[1]) : grams
        count = unopened[2] ? Number(unopened[2]) : count
      } else if (OPENED_FIELD_RE.test(last)) {
        kind = 'opened'
      } else if (gramsOnly) {
        kind = 'unopened'
        grams = Number(gramsOnly[1])
        count = gramsOnly[2] ? Number(gramsOnly[2]) : count
      } else if (boxCount && (kind === 'unopened' || sectionKind === 'unopened')) {
        count = Number(boxCount[1])
      } else break
      fields.pop()
    }

    const brand = fields[0] ?? ''
    let name = fields.slice(1).join(', ').trim()

    // 名前末尾の「（未開封50g）」「（開封済み）」
    const trailing = name.match(TRAILING_STATUS_RE)
    if (trailing) {
      kind = statusKind(trailing[1])
      grams = trailing[2] ? Number(trailing[2]) : grams
      count = trailing[3] ? Number(trailing[3]) : count
      name = name.slice(0, trailing.index).trim()
    }
    // 名前末尾の「×2」は個数として扱う
    const quantity = name.match(/\s*[×xX]\s*(\d+)\s*$/)
    if (quantity && count === undefined) {
      count = Number(quantity[1])
      name = name.slice(0, quantity.index).trim()
    }

    const resolvedKind = kind ?? sectionKind ?? 'opened'
    const resolvedGrams = grams ?? sectionGrams ?? 50
    const resolvedCount = count ?? 1
    if (
      !brand || !name ||
      extractStatusPrefix(brand)?.rest === '' ||
      !(resolvedCount >= 1 && resolvedCount <= 100) ||
      (resolvedKind === 'unopened' && !(resolvedGrams > 0))
    ) {
      invalid++
      continue
    }
    for (let i = 0; i < resolvedCount; i++) {
      rows.push({
        brand,
        name,
        unopenedGrams: resolvedKind === 'unopened' ? resolvedGrams : null,
      })
    }
  }
  return { rows, invalid }
}

// 誤読（Grape Fruzt → Grapefruit 等）を寄せるための編集距離。
// 隣り合う文字の入れ替えも1回と数える。
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let prev2: number[] | null = null
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2] + 1)
      }
      cur.push(v)
      rowMin = Math.min(rowMin, v)
    }
    if (rowMin > limit) return limit + 1
    prev2 = prev
    prev = cur
  }
  return prev[b.length]
}

// カタログ照合: ブランド・フレーバー双方の一致の強さで最良の候補を選ぶ。
// 大文字小文字・空白・記号のゆらぎは normalizeSearch で吸収し、
// 日本語は search.ts の読み・通称辞書（flavorSearchRank / brandSearchRank）で当てる。
// 通常の照合で当たらなかった場合だけ、1〜2文字の誤読を編集距離で寄せる。
// カタログはブランドごとにまとまっているため、照合のたびに全銘柄へ
// ブランド判定を繰り返さず、ブランド単位の索引を再利用する。
// 同点時の優先順位が従来と変わらないよう、元の並び順も保持する。
interface CatalogBrandGroup {
  brand: string
  entries: { entry: CatalogEntry; index: number }[]
}
const catalogBrandGroupsCache = new WeakMap<CatalogEntry[], CatalogBrandGroup[]>()

function catalogBrandGroups(catalog: CatalogEntry[]): CatalogBrandGroup[] {
  let groups = catalogBrandGroupsCache.get(catalog)
  if (groups) return groups
  const byBrand = new Map<string, CatalogBrandGroup>()
  catalog.forEach((entry, index) => {
    let group = byBrand.get(entry.brand)
    if (!group) {
      group = { brand: entry.brand, entries: [] }
      byBrand.set(entry.brand, group)
    }
    group.entries.push({ entry, index })
  })
  groups = [...byBrand.values()]
  catalogBrandGroupsCache.set(catalog, groups)
  return groups
}

export function matchCatalog(catalog: CatalogEntry[], brand: string, name: string): CatalogEntry | null {
  let best: CatalogEntry | null = null
  let bestScore = Infinity
  let bestIndex = Infinity
  for (const group of catalogBrandGroups(catalog)) {
    const brandRank = brandSearchRank(brand, group.brand)
    if (brandRank > 3) continue
    for (const { entry, index } of group.entries) {
      const flavorRank = flavorSearchRank(name, entry.brand, entry.name)
      if (flavorRank > 4) continue
      // 同点なら名前が短い方（Mint 入力で Lemon Mint より Mint を優先する等）
      const score = brandRank * 10 + flavorRank + entry.name.length / 1000
      if (score < bestScore || (score === bestScore && index < bestIndex)) {
        bestScore = score; bestIndex = index; best = entry
      }
    }
  }
  if (best) return best

  const query = normalizeSearch(name)
  if (query.length < 5 || !/^[a-z0-9]+$/.test(query)) return null
  const limit = query.length >= 8 ? 2 : 1
  const candidates: {
    entry: CatalogEntry; distance: number; brandRank: number; index: number
  }[] = []
  for (const group of catalogBrandGroups(catalog)) {
    const brandRank = brandSearchRank(brand, group.brand)
    if (brandRank > 2) continue
    for (const { entry, index } of group.entries) {
      const target = normalizeSearch(entry.name)
      if (!/^[a-z0-9]+$/.test(target)) continue
      const distance = editDistance(query, target, limit)
      if (distance <= limit) candidates.push({ entry, distance, brandRank, index })
    }
  }
  candidates.sort((x, y) =>
    x.distance - y.distance ||
    x.brandRank - y.brandRank ||
    x.entry.name.length - y.entry.name.length ||
    x.index - y.index)
  const top = candidates[0]
  if (!top) return null
  // 同じ近さで別フレーバーが並ぶ場合は誤って寄せない
  // （Grape Fruit / Grapefruit のような正規化後同一の表記ゆれは除く）
  const rival = candidates.find((c) =>
    normalizeSearch(c.entry.name) !== normalizeSearch(top.entry.name))
  if (rival && rival.distance === top.distance && rival.brandRank === top.brandRank) return null
  return top.entry
}

// ---- 登録済みデータの名前修復 ----
// 「開封済み: Golden Layalina」のように接頭辞付きで登録されてしまった
// フレーバーを検出し、接頭辞を外してカタログ表記にそろえる。

export interface FlavorNameRepair {
  id: string
  beforeBrand: string
  beforeName: string
  afterBrand: string
  afterName: string
  leaf: Leaf
  matched: boolean
  /** 修正後に同名の既存フレーバーと統合されるか */
  duplicate: boolean
}

export interface FlavorNameRepairSummary {
  repairs: FlavorNameRepair[]
  /** 統合で減るフレーバー件数 */
  mergedCount: number
  duplicateGroups: number
}

const STATUS_TOKEN_RE = new RegExp(STATUS_WORD)
const BRACKETED_STATUS_RE = new RegExp(
  `\\s*[（(\\[【]\\s*${STATUS_WORD}(?:\\s*\\d+(?:\\.\\d+)?\\s*g)?\\s*[）)\\]】]\\s*`, 'g')
const INLINE_STATUS_RE = new RegExp(
  `(^|[\\s:：|｜、,/\\-])${STATUS_WORD}(?:\\s*\\d+(?:\\.\\d+)?\\s*g)?(?=$|[\\s:：|｜、,/\\-])`, 'g')

function cleanIdentityPart(value: string): { text: string; hadStatus: boolean } {
  let s = value.normalize('NFKC').trim()
  const hadStatus = STATUS_TOKEN_RE.test(s)
  if (!hadStatus) return { text: cleanField(s), hadStatus }
  s = stripLineDecorations(s)
  for (let i = 0; i < 4; i++) {
    const prefix = extractStatusPrefix(s)
    if (!prefix) break
    s = prefix.rest
    if (!s) break
    s = stripLineDecorations(s)
  }
  s = s
    .replace(BRACKETED_STATUS_RE, ' ')
    .replace(INLINE_STATUS_RE, '$1')
    .replace(/^[\s:：|｜、,/-]+/, '')
    .replace(/[\s:：|｜、,/-]+$/, '')
  return { text: cleanField(s), hadStatus }
}

function cleanFlavorIdentity(brand: string, name: string): {
  brand: string; name: string; hadStatus: boolean
} {
  const b = cleanIdentityPart(brand)
  const n = cleanIdentityPart(name)
  let cleanedBrand = b.text
  let cleanedName = n.text
  // ブランド欄が接頭辞だけ／名前欄に「ブランド, 名前」が入っている形を組み直す
  if (!cleanedBrand && cleanedName.includes(',')) {
    const [first, ...rest] = cleanedName.split(',')
    cleanedBrand = first.trim()
    cleanedName = rest.join(',').trim()
  }
  if (!cleanedName && cleanedBrand.includes(',')) {
    const [first, ...rest] = cleanedBrand.split(',')
    cleanedBrand = first.trim()
    cleanedName = rest.join(',').trim()
  }
  return { brand: cleanedBrand, name: cleanedName, hadStatus: b.hadStatus || n.hadStatus }
}

interface PlannedFlavor {
  flavor: Flavor
  target: boolean
  afterBrand: string
  afterName: string
  leaf: Leaf
  matched: boolean
  key: string
}

function planRepairs(state: AppState, catalog: CatalogEntry[] | null): {
  planned: PlannedFlavor[]
  groups: Map<string, PlannedFlavor[]>
} {
  const planned = state.flavors.map((flavor): PlannedFlavor => {
    const cleaned = cleanFlavorIdentity(flavor.brand, flavor.name)
    // 旧ブランド表記（Layalina Ya Layl 等）も名前修正の対象にする
    const aliasCanonical = canonicalBrandForAlias(cleaned.brand)
    if (!cleaned.hadStatus && !aliasCanonical) {
      return {
        flavor, target: false,
        afterBrand: flavor.brand, afterName: flavor.name,
        leaf: flavor.leaf, matched: false,
        key: `${normalizeSearch(flavor.brand)}\n${normalizeSearch(flavor.name)}`,
      }
    }
    let brand = aliasCanonical ?? cleaned.brand
    let name = cleaned.name
    // ブランドが接頭辞だけで消えた場合は、名前が一意に当たるカタログ銘柄から補う
    if (!brand && name && catalog) {
      const hits = catalog.filter((e) => normalizeSearch(e.name) === normalizeSearch(name))
      const brands = [...new Set(hits.map((e) => e.brand))]
      if (brands.length === 1) brand = brands[0]
    }
    if (!brand) brand = 'ブランド不明'
    if (!name) name = 'フレーバー名不明'
    const hit = catalog ? matchCatalog(catalog, brand, name) : null
    const afterBrand = hit?.brand ?? brand
    const afterName = hit?.name ?? name
    return {
      flavor, target: true,
      afterBrand, afterName,
      leaf: hit?.leaf ?? flavor.leaf,
      matched: !!hit,
      key: `${normalizeSearch(afterBrand)}\n${normalizeSearch(afterName)}`,
    }
  })
  const groups = new Map<string, PlannedFlavor[]>()
  for (const p of planned) {
    const group = groups.get(p.key) ?? []
    group.push(p)
    groups.set(p.key, group)
  }
  return { planned, groups }
}

export function summarizeFlavorNameRepairs(
  state: AppState,
  catalog: CatalogEntry[] | null,
): FlavorNameRepairSummary {
  const { planned, groups } = planRepairs(state, catalog)
  let mergedCount = 0
  let duplicateGroups = 0
  for (const group of groups.values()) {
    if (group.some((p) => p.target) && group.length > 1) {
      duplicateGroups++
      mergedCount += group.length - 1
    }
  }
  const repairs = planned
    .filter((p) => p.target)
    .map((p): FlavorNameRepair => ({
      id: p.flavor.id,
      beforeBrand: p.flavor.brand,
      beforeName: p.flavor.name,
      afterBrand: p.afterBrand,
      afterName: p.afterName,
      leaf: p.leaf,
      matched: p.matched,
      duplicate: (groups.get(p.key)?.length ?? 1) > 1,
    }))
  return { repairs, mergedCount, duplicateGroups }
}

export interface FlavorNameRepairResult extends FlavorNameRepairSummary {
  state: AppState
}

// 名前を修正して保存する。残量・容器（開封中/未開封とも）はそのまま保持し、
// 記録・買い足し・履歴の紐付けも付け替える。
// 修正後に同名になる既存フレーバーがある場合は、容器を統合して1件にする
// （同じブランド・名前は本来1フレーバーで容器を複数持つ形のため）。
export function repairFlavorNames(
  state: AppState,
  catalog: CatalogEntry[] | null,
): FlavorNameRepairResult {
  const summary = summarizeFlavorNameRepairs(state, catalog)
  if (summary.repairs.length === 0) return { ...summary, state }

  const { planned, groups } = planRepairs(state, catalog)
  const now = Date.now()
  const identityByOldId = new Map<string, { id: string; brand: string; name: string }>()
  const flavors: Flavor[] = []
  const emitted = new Set<string>()

  for (const p of planned) {
    const group = groups.get(p.key) ?? [p]
    if (!group.some((x) => x.target)) {
      flavors.push(p.flavor)
      continue
    }
    if (emitted.has(p.key)) continue
    emitted.add(p.key)

    const byAge = [...group].sort((a, b) =>
      a.flavor.sortOrder - b.flavor.sortOrder || a.flavor.createdAt - b.flavor.createdAt)
    // 既存の正常なフレーバーがあればそれを残し、無ければカタログ一致したものを残す
    const survivor =
      byAge.find((x) => !x.target) ??
      byAge.find((x) => x.matched) ??
      byAge[0]
    const canonical = group.find((x) => x.target && x.matched) ?? survivor

    const seenContainerIds = new Set<string>()
    const containers = group.flatMap((x) => x.flavor.containers).map((c) => {
      if (!seenContainerIds.has(c.id)) {
        seenContainerIds.add(c.id)
        return c
      }
      const id = uid()
      seenContainerIds.add(id)
      return { ...c, id }
    })

    const merged: Flavor = {
      ...survivor.flavor,
      brand: canonical.afterBrand,
      name: canonical.afterName,
      leaf: canonical.leaf,
      containers,
      finished: group.every((x) => x.flavor.finished) ? true : undefined,
      sortOrder: Math.min(...group.map((x) => x.flavor.sortOrder)),
      createdAt: Math.min(...group.map((x) => x.flavor.createdAt)),
      updatedAt: now,
    }
    flavors.push(merged)
    for (const x of group) {
      identityByOldId.set(x.flavor.id, {
        id: merged.id, brand: merged.brand, name: merged.name,
      })
    }
  }

  const sessions = state.sessions.map((session) => {
    let affected = false
    const items = session.items.map((item) => {
      const identity = identityByOldId.get(item.flavorId)
      if (!identity) return item
      affected = true
      return { ...item, flavorId: identity.id, brand: identity.brand, name: identity.name }
    })
    if (!affected) return session
    // 統合で同じフレーバーが1記録に2つ並んだら、使用量を合算して1つにする
    const combined: typeof items = []
    for (const item of items) {
      const existing = combined.find((x) => x.flavorId === item.flavorId)
      if (existing && session.items.filter((x) =>
        (identityByOldId.get(x.flavorId)?.id ?? x.flavorId) === item.flavorId).length > 1) {
        existing.grams = round1(existing.grams + item.grams)
        existing.ratio = round1(existing.ratio + item.ratio)
      } else {
        combined.push({ ...item })
      }
    }
    return { ...session, items: combined }
  })

  const remappedPlans = state.plans.map((plan) => {
    if (!plan.flavorId) return plan
    const identity = identityByOldId.get(plan.flavorId)
    if (!identity) return plan
    return { ...plan, flavorId: identity.id, brand: identity.brand, name: identity.name }
  })
  const plans: typeof remappedPlans = []
  for (const plan of remappedPlans) {
    const existing = plan.flavorId
      ? plans.find((x) => x.flavorId === plan.flavorId && x.gramsEach === plan.gramsEach)
      : undefined
    const wasRemapped = state.plans.some((x) =>
      x.id === plan.id && x.flavorId && identityByOldId.has(x.flavorId))
    if (existing && wasRemapped) {
      existing.quantity += plan.quantity
      existing.createdAt = Math.min(existing.createdAt, plan.createdAt)
    } else {
      plans.push({ ...plan })
    }
  }

  const history = state.history.map((entry) => {
    const identity = identityByOldId.get(entry.flavorId)
    return identity ? { ...entry, flavorId: identity.id } : entry
  })

  return {
    ...summary,
    state: { ...state, flavors, sessions, plans, history },
  }
}
