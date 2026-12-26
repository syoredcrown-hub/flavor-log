// 音声入力のテキスト解析と在庫マッチング。
// 「アフザル アールグレイ 22g」のような聞き取り結果から、
// 対象フレーバー（登録済み在庫）と残量を取り出す。
// ブランド読み・フレーバー英日辞書は search.ts のものをそのまま使う。

import type { Flavor, Session } from './types'
import { round1 } from './types'
import {
  flavorSearchRank, inventoryVoiceKeyParts, inventoryVoiceKeys, normalizeSearch,
  relatedBrandNames, voiceBrandReadings,
} from './search'

// ---- 数値の解析 ----

// かな・漢数字の読み → 値。位取り（じゅう/十、ひゃく/百）も含む。
const KANA_DIGITS: Record<string, number> = {
  れい: 0, ぜろ: 0, いち: 1, に: 2, さん: 3, し: 4, よん: 4, ご: 5,
  ろく: 6, なな: 7, しち: 7, はち: 8, きゅう: 9, く: 9,
}
const KANJI_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9,
}
// 長い読みから先に当てる（きゅうじゅう を きゅう+じゅう と読むため）
const KANA_TOKENS = [
  'じゅう', 'ひゃく', 'きゅう', 'しち', 'なな', 'はち', 'ろく', 'さん',
  'よん', 'いち', 'れい', 'ぜろ', 'に', 'し', 'ご', 'く',
]

// かな数字の並び（例: にじゅうに / じゅう / ひゃくご）を数値にする。
// 読めない文字が混ざっていたら null。
function parseKanaNumber(s: string): number | null {
  if (!s) return null
  let rest = s
  let total = 0
  let current: number | null = null
  let seen = false
  while (rest.length > 0) {
    const token = KANA_TOKENS.find((t) => rest.startsWith(t))
    if (!token) return null
    rest = rest.slice(token.length)
    seen = true
    if (token === 'じゅう' || token === 'ひゃく') {
      const place = token === 'じゅう' ? 10 : 100
      total += (current ?? 1) * place
      current = null
    } else {
      if (current != null) return null // 「にさん」のような並びは数として読まない
      current = KANA_DIGITS[token]
    }
  }
  if (!seen) return null
  return total + (current ?? 0)
}

// 漢数字の並び（例: 二十二 / 十 / 百五）を数値にする。
function parseKanjiNumber(s: string): number | null {
  if (!s) return null
  let total = 0
  let current: number | null = null
  for (const ch of s) {
    if (ch === '十' || ch === '百') {
      const place = ch === '十' ? 10 : 100
      total += (current ?? 1) * place
      current = null
    } else if (ch in KANJI_DIGITS) {
      if (current != null) return null
      current = KANJI_DIGITS[ch]
    } else {
      return null
    }
  }
  return total + (current ?? 0)
}

// 小数部（てん の後ろ）は1桁ずつ読む: てんご → .5、てんにご → .25
function parseDecimalPart(s: string): number | null {
  if (!s) return null
  let digits = ''
  let rest = s
  while (rest.length > 0) {
    const kanji = rest[0]
    if (kanji in KANJI_DIGITS) {
      digits += String(KANJI_DIGITS[kanji])
      rest = rest.slice(1)
      continue
    }
    const token = KANA_TOKENS.find(
      (t) => t !== 'じゅう' && t !== 'ひゃく' && rest.startsWith(t),
    )
    if (!token) return null
    digits += String(KANA_DIGITS[token])
    rest = rest.slice(token.length)
  }
  return digits ? Number(`0.${digits}`) : null
}

// かな・漢数字（小数含む）の文字列を数値にする。
function parseJapaneseNumber(s: string): number | null {
  const [intPart, ...rest] = s.split(/てん|点/)
  const intVal = /[零〇一二三四五六七八九十百]/.test(intPart)
    ? parseKanjiNumber(intPart)
    : parseKanaNumber(intPart)
  if (intVal == null) return null
  if (rest.length === 0) return intVal
  const dec = parseDecimalPart(rest.join(''))
  return dec == null ? null : intVal + dec
}

export interface VoiceParse {
  // 聞き取れた残量（g）。見つからなければ null
  amount: number | null
  // 数値を取り除いた残り（フレーバー検索に使う）
  query: string
}

// 聞き取りテキストから残量と検索語を取り出す。
// 対応する形: 「22g」「22グラム」「22.5グラム」「22点5グラム」
// 「二十二グラム」「にじゅうにグラム」「にじゅうにてんごグラム」、
// 単位なしの末尾数字（「ミント 18」）。
// フレーバー名に数字が含まれる場合（Love 66 等）は、単位付きの数値を優先する。
export function parseVoiceText(raw: string): VoiceParse {
  const text = raw.normalize('NFKC').trim()
  // 「22点5」のような小数点表記を先にそろえる
  const dotted = text.replace(/(\d)\s*点\s*(\d)/g, '$1.$2')

  // 1) 単位付きの数字（22g / 22グラム）。最後に出てきたものを残量とする
  const unitMatches = [...dotted.matchAll(/(\d+(?:\.\d+)?)\s*(?:グラム|ぐらむ|g)/gi)]
  if (unitMatches.length > 0) {
    const m = unitMatches[unitMatches.length - 1]
    return { amount: round1(Number(m[1])), query: cleanQuery(dotted, m) }
  }

  // 2) かな・漢数字＋グラム（にじゅうにグラム / 二十二グラム）
  const jpMatch = dotted.match(
    /([零〇一二三四五六七八九十百点]+|[ぁ-ん]+?)(?:グラム|ぐらむ)/,
  )
  if (jpMatch) {
    // フレーバー名の末尾の「に」等を数の一部と誤読しないよう、
    // 読める最長の末尾を探す（例: ミントにじゅうにグラム → にじゅうに）
    const body = jpMatch[1]
    for (let start = 0; start < body.length; start++) {
      const candidate = body.slice(start)
      // 「に」単体のような助詞っぽい短い候補は、他に読める形が無いときだけ
      const value = parseJapaneseNumber(candidate)
      if (value != null && (candidate.length >= 2 || start === 0)) {
        const whole = dotted.slice(
          jpMatch.index! + start,
          jpMatch.index! + jpMatch[0].length,
        )
        const query = cleanQuery(dotted, { 0: whole, index: jpMatch.index! + start } as RegExpMatchArray)
        return { amount: round1(value), query }
      }
    }
  }

  // 3) 単位なしの末尾数字（ミント 18 / ミント18.5）
  const tail = dotted.match(/(\d+(?:\.\d+)?)\s*$/)
  if (tail && tail.index! > 0) {
    return { amount: round1(Number(tail[1])), query: cleanQuery(dotted, tail) }
  }

  return { amount: null, query: cleanQuery(dotted, null) }
}

// 数値部分を取り除き、助詞・言い回しを落として検索語にする。
function cleanQuery(text: string, amountMatch: RegExpMatchArray | null): string {
  let q = text
  if (amountMatch && amountMatch.index != null) {
    q = q.slice(0, amountMatch.index) + ' ' + q.slice(amountMatch.index + amountMatch[0].length)
  }
  q = q
    .replace(/[。、！!？?]/g, ' ')
    .replace(/(を|は|に|で|へ|の)?(して|ください|お願いします|お願い|です|だよ|ね)?\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  // 「アフザルのアールグレイを」のような助詞は検索キーに無いので落とす
  return q.replace(/[のを]/g, ' ').replace(/\s+/g, ' ').trim()
}

// ---- 在庫マッチング ----

export interface VoiceCandidate {
  flavor: Flavor
  // 一致の強さ。小さいほど確からしい。
  // 0〜4 は既存検索の一致、5以上は音声向けのあいまい一致。
  rank: number
  // 0〜1 の確信度。低い候補は自動選択せず、ユーザーに選ばせる。
  confidence: number
  // あいまい一致（聞き取りゆれ）で拾った候補か
  fuzzy?: boolean
  // ブランドかフレーバー名のどちらか一部だけが当たった候補か。
  // 誤って自動選択しないよう、必ずユーザーに選ばせる。
  partial?: boolean
  // 記録での使用回数。候補の並び順の優先に使う。
  usageCount: number
}

export interface VoiceUsage {
  count: number
  lastUsedAt: number
}

export type VoiceUsageStats = ReadonlyMap<string, VoiceUsage>

export interface VoiceMatchOptions {
  usageStats?: VoiceUsageStats
}

// 記録からフレーバーごとの使用回数・最終使用日時を集計する。
export function buildVoiceUsageStats(sessions: readonly Session[] = []): VoiceUsageStats {
  const stats = new Map<string, VoiceUsage>()
  for (const session of sessions) {
    for (const item of session.items) {
      const prev = stats.get(item.flavorId)
      stats.set(item.flavorId, {
        count: (prev?.count ?? 0) + 1,
        lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, session.createdAt),
      })
    }
  }
  return stats
}

function usageBonus(usage: VoiceUsage | undefined): number {
  if (!usage) return 0
  const ageDays = (Date.now() - usage.lastUsedAt) / 86_400_000
  const recency = ageDays <= 30 ? 0.03 : ageDays <= 90 ? 0.015 : 0
  return Math.min(0.08, Math.log1p(usage.count) * 0.035 + recency)
}

// 聞き取りゆれを吸収するための音の正規化。
// 濁音・半濁音・ファ行などの混同を同じ音として比べる。
const phoneticCache = new Map<string, string>()
function phoneticNormalize(text: string): string {
  const cached = phoneticCache.get(text)
  if (cached !== undefined) return cached
  const normalized = normalizeSearch(text)
    .replace(/フア/g, 'ハ').replace(/フイ/g, 'ヒ')
    .replace(/フエ/g, 'ヘ').replace(/フオ/g, 'ホ')
    .replace(/ヴア/g, 'ハ').replace(/ヴイ/g, 'ヒ')
    .replace(/ヴエ/g, 'ヘ').replace(/ヴオ/g, 'ホ').replace(/ヴ/g, 'フ')
    .replace(/[バパ]/g, 'ハ').replace(/[ビピ]/g, 'ヒ')
    .replace(/[ブプ]/g, 'フ').replace(/[ベペ]/g, 'ヘ')
    .replace(/[ボポ]/g, 'ホ')
    .replace(/[ガ]/g, 'カ').replace(/[ギ]/g, 'キ')
    .replace(/[グ]/g, 'ク').replace(/[ゲ]/g, 'ケ').replace(/[ゴ]/g, 'コ')
    .replace(/[ザ]/g, 'サ').replace(/[ジ]/g, 'シ')
    .replace(/[ズ]/g, 'ス').replace(/[ゼ]/g, 'セ').replace(/[ゾ]/g, 'ソ')
    .replace(/[ダ]/g, 'タ').replace(/[ヂ]/g, 'チ')
    .replace(/[ヅ]/g, 'ツ').replace(/[デ]/g, 'テ').replace(/[ド]/g, 'ト')
    .replace(/ヲ/g, 'オ')
  phoneticCache.set(text, normalized)
  return normalized
}

// 編集距離（隣り合う文字の入れ替えも1回として数える）
function editDistance(a: string, b: string): number {
  const rows = a.length + 1
  const cols = b.length + 1
  const dp = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1)
      }
    }
  }
  return dp[a.length][b.length]
}

interface FuzzyHit {
  similarity: number
  phoneticExact: boolean
}

// 在庫辞書のキーと聞き取りテキストの近さ。
// 短い語ほど誤判定しやすいので、しきい値を厳しくする。
function bestFuzzyHit(query: string, keys: string[]): FuzzyHit | null {
  const q = phoneticNormalize(query)
  if (q.length < 3) return null
  let best: FuzzyHit | null = null
  for (const key of keys) {
    const k = phoneticNormalize(key)
    if (k.length < 3) continue
    if (q === k) return { similarity: 1, phoneticExact: true }
    const maxLength = Math.max(q.length, k.length)
    if (Math.abs(q.length - k.length) > Math.max(2, Math.floor(maxLength * 0.35))) continue
    const distance = editDistance(q, k)
    const similarity = 1 - distance / maxLength
    if (similarity < 0.74) continue
    if (q.length <= 4 && distance > 1) continue
    if (q.length <= 6 && distance > 2) continue
    // 先頭の音が違うものは、かなり近くない限り拾わない
    if (q[0] !== k[0] && similarity < 0.86) continue
    if (!best || similarity > best.similarity) {
      best = { similarity, phoneticExact: false }
    }
  }
  return best
}

// 在庫辞書のキーとの完全一致・前方一致・部分一致。
// 既存検索で当たらない在庫固有の読み（自動生成・略称）を拾う。
function inventoryKeyRank(query: string, keys: string[]): number {
  const q = normalizeSearch(query)
  if (!q) return Infinity
  if (keys.some((key) => key === q)) return 2.25
  if (q.length >= 2 && keys.some((key) => key.startsWith(q))) return 2.75
  if (q.length >= 2 && keys.some((key) => key.includes(q))) return 3.25
  return Infinity
}

function exactConfidence(rank: number): number {
  if (rank <= 0) return 1
  if (rank <= 1) return 0.96
  if (rank <= 2) return 0.98
  if (rank <= 2.25) return 0.97
  if (rank <= 2.75) return 0.9
  if (rank <= 3.25) return 0.86
  if (rank <= 4) return 0.86
  return 0.8
}

// ---- 部分一致の候補 ----
// 「ファーヘル バニラ」が「Aヘルバニラ」と聞き取られるように、
// ブランドかフレーバー名のどちらかだけが聞き取れることがある。
// その場合は全体一致でなくても、当たった部分から候補を提示する。
// 逆にブランドだけ当たってフレーバー名が崩れている場合も、
// そのブランドのフレーバーを候補に出す。

interface PartHit {
  // 0〜1。当たった部分の強さ。
  strength: number
  exact: boolean
}

// 連続して共通する部分の長さ（例: Aヘル と ハヘル の共通部分は ヘル）
function longestCommonSubstringLength(a: string, b: string): number {
  let best = 0
  let prev = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    const current = new Array<number>(b.length + 1).fill(0)
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] !== b[j - 1]) continue
      current[j] = prev[j - 1] + 1
      best = Math.max(best, current[j])
    }
    prev = current
  }
  return best
}

// 聞き取りテキストの中に、キー（ブランド読み・フレーバー名の読み等）が
// どれくらい含まれているかを見る。
// キーそのものが含まれていれば強く、キーの大半が共通する・
// 1〜2音だけ違う程度でも弱めの一致として拾う。
function bestPartHit(query: string, keys: string[]): PartHit | null {
  const q = normalizeSearch(query)
  const qPhonetic = phoneticNormalize(query)
  if (!q) return null
  let best: PartHit | null = null

  for (const key of keys) {
    const k = normalizeSearch(key)
    const kPhonetic = phoneticNormalize(key)
    if (k.length < 2) continue
    let strength = 0
    let exact = false

    if (q.includes(k) || qPhonetic.includes(kPhonetic)) {
      exact = true
      strength = 0.78 + 0.22 * Math.min(1, k.length / 6)
    } else if (kPhonetic.length >= 3) {
      // キーの大半がそのまま聞き取れている場合
      // （例: バニレ の バニ、Aヘル の ヘル）
      const common = longestCommonSubstringLength(qPhonetic, kPhonetic)
      const commonRatio = common / kPhonetic.length
      if (common >= 2 && commonRatio >= 0.5 && (kPhonetic.length <= 5 || common >= 3)) {
        strength = Math.max(strength, 0.42 + 0.38 * commonRatio)
      }
      // キーと同じくらいの長さの区間が、1〜2音違いで聞き取れている場合
      const minWindow = Math.max(2, kPhonetic.length - 1)
      const maxWindow = Math.min(qPhonetic.length, kPhonetic.length + 1)
      for (let size = minWindow; size <= maxWindow; size++) {
        for (let start = 0; start + size <= qPhonetic.length; start++) {
          const segment = qPhonetic.slice(start, start + size)
          const distance = editDistance(segment, kPhonetic)
          const similarity = 1 - distance / Math.max(size, kPhonetic.length)
          if (similarity < 0.66) continue
          if (distance > (kPhonetic.length <= 4 ? 1 : 2)) continue
          strength = Math.max(strength, 0.38 + 0.42 * similarity)
        }
      }
    }

    if (strength >= 0.55 && (!best || strength > best.strength)) {
      best = { strength, exact }
    }
  }
  return best
}

interface PartialHit {
  rank: number
  confidence: number
  matchedBrand: boolean
  matchedName: boolean
}

// ブランド部分・フレーバー名部分の当たり具合から、部分一致候補の
// 順位と確信度を作る。両方当たれば上位、フレーバー名だけ、
// ブランドだけの順に弱くなる。確信度は自動選択のしきい値未満に抑える。
function partialHit(
  query: string, brand: string, name: string, usage: VoiceUsage | undefined,
): PartialHit | null {
  const { brandKeys, nameKeys } = inventoryVoiceKeyParts(brand, name)
  const brandHit = bestPartHit(query, brandKeys)
  const nameHit = bestPartHit(query, nameKeys)
  if (!brandHit && !nameHit) return null

  let score: number
  if (brandHit && nameHit) {
    score = nameHit.strength * 0.55 + brandHit.strength * 0.45 + 0.12
  } else if (nameHit) {
    score = nameHit.strength * 0.62
  } else {
    score = brandHit!.strength * 0.5
  }

  return {
    rank: 9 - score * 2.2 - usageBonus(usage),
    confidence: Math.min(0.79, 0.38 + score * 0.42),
    matchedBrand: Boolean(brandHit),
    matchedName: Boolean(nameHit),
  }
}

// 検索語に合う登録済みフレーバーを、確からしい順に返す。
// 音声入力は在庫にあるフレーバー専用で、終了済みは対象外。
// 既存辞書の一致を最優先し、在庫名から生成した読み・略称、
// 聞き取りゆれのあいまい一致、ブランドかフレーバー名だけが当たる
// 部分一致の順に拾う。
// 同程度の候補では記録でよく使うものを上位にする。
export function matchVoiceStock(
  query: string, flavors: Flavor[], options: VoiceMatchOptions = {},
): VoiceCandidate[] {
  const q = normalizeSearch(query)
  if (!q) return []
  const hits: (VoiceCandidate & {
    lastUsedAt: number
    partialBrandOnly?: boolean
    partialName?: boolean
  })[] = []

  for (const flavor of flavors) {
    if (flavor.finished) continue
    const usage = options.usageStats?.get(flavor.id)
    const keys = inventoryVoiceKeys(flavor.brand, flavor.name)
    const searchRank = flavorSearchRank(query, flavor.brand, flavor.name)
    const keyRank = inventoryKeyRank(query, keys)
    const exactRank = Math.min(searchRank, keyRank)

    if (exactRank !== Infinity) {
      hits.push({
        flavor,
        rank: exactRank,
        confidence: exactConfidence(exactRank),
        usageCount: usage?.count ?? 0,
        lastUsedAt: usage?.lastUsedAt ?? 0,
      })
      continue
    }

    const fuzzy = bestFuzzyHit(query, keys)
    if (fuzzy) {
      const confidence = fuzzy.phoneticExact ? 0.93 : fuzzy.similarity
      const rank = (fuzzy.phoneticExact ? 4.5 : 5 + (1 - fuzzy.similarity) * 1.5) -
        usageBonus(usage)
      hits.push({
        flavor,
        rank,
        confidence,
        fuzzy: true,
        usageCount: usage?.count ?? 0,
        lastUsedAt: usage?.lastUsedAt ?? 0,
      })
      continue
    }

    // 全体では当たらなくても、ブランドかフレーバー名の一部が
    // 聞き取れていれば候補に出す（例: Aヘルバニラ → バニラのあるもの）
    const partial = partialHit(query, flavor.brand, flavor.name, usage)
    if (!partial) continue
    hits.push({
      flavor,
      rank: partial.rank,
      confidence: partial.confidence,
      partial: true,
      partialBrandOnly: partial.matchedBrand && !partial.matchedName,
      partialName: partial.matchedName,
      usageCount: usage?.count ?? 0,
      lastUsedAt: usage?.lastUsedAt ?? 0,
    })
  }

  // はっきり当たる候補があるときは、弱いあいまい・部分一致候補で一覧を埋めない。
  // フレーバー名が当たる候補があるときは、ブランドだけ当たった候補も外す
  // （例: Aヘルバニラ ではバニラのあるものだけを出す）。
  // ブランドだけ当たってフレーバー名が当たらない場合に限り、
  // そのブランドのフレーバーを候補として残す。
  const hasStrong = hits.some((hit) => hit.rank <= 3.25)
  const hasNameHit = hits.some((hit) => !hit.partial || hit.partialName)
  const filtered = hasStrong
    ? hits.filter((hit) => hit.rank <= 4.5)
    : hasNameHit
      ? hits.filter((hit) => !hit.partialBrandOnly)
      : hits
  filtered.sort((a, b) =>
    a.rank - b.rank ||
    b.usageCount - a.usageCount ||
    b.lastUsedAt - a.lastUsedAt ||
    a.flavor.brand.localeCompare(b.flavor.brand) ||
    a.flavor.name.localeCompare(b.flavor.name))
  // ブランドだけ当たった場合はそのブランドのフレーバーが並ぶので、
  // 候補は少し多めに出す
  return filtered.slice(0, 12).map(({
    lastUsedAt: _lastUsedAt,
    partialBrandOnly: _partialBrandOnly,
    partialName: _partialName,
    ...candidate
  }) => candidate)
}

// 聞き取り候補（複数返る場合）の良さを比べるためのスコア。
export function voiceCandidatesScore(candidates: VoiceCandidate[]): number {
  const top = candidates[0]
  if (!top) return 0
  return 2 + top.confidence +
    (isClearWinner(candidates) ? 0.5 : 0) +
    Math.min(0.2, Math.log1p(top.usageCount) * 0.04)
}

// 候補が1つに絞れているか（先頭だけ自動選択してよいか）。
// あいまい一致は、確信度が高く2番目との差も十分なときだけ自動選択する。
// 部分一致は候補が1つだけでも自動選択せず、必ずユーザーに選ばせる。
// それ以外は候補選択に回し、誤判定を増やさない。
export function isClearWinner(candidates: VoiceCandidate[]): boolean {
  if (candidates.length === 0) return false
  const top = candidates[0]
  if (top.partial) return false
  if (candidates.length === 1) return top.confidence >= 0.82
  const second = candidates[1]
  if (top.rank >= 5) {
    return top.confidence >= 0.82 &&
      second.rank - top.rank >= 0.18 &&
      top.confidence - second.confidence >= 0.07
  }
  return top.rank < second.rank
}

// ---- メーカー固定モードの照合 ----
// メーカーを先に選んでおくと「ミント 18g」のようにフレーバー名＋gだけで
// 入力できる。照合対象は固定メーカーの在庫のみ。
// ただし別のメーカー名をはっきり話した場合は、そのメーカーを優先する
// （固定は次の入力のために維持し、確認画面でその旨を表示する）。

export interface VoiceStockMatch {
  candidates: VoiceCandidate[]
  // 話した内容から読み取れたメーカー名（在庫にあるもの）。無ければ null
  spokenBrand: string | null
  // 実際に照合したメーカー。null はすべてのメーカー
  scopeBrand: string | null
  // 固定メーカーと違うメーカー名を話したため、固定を外して照合したか
  fixedBrandIgnored: boolean
}

// 同じメーカーか（表記ゆれ・別表記も同じとみなす）
function isSameBrand(a: string, b: string): boolean {
  const keyA = normalizeSearch(a)
  const keyB = normalizeSearch(b)
  return keyA === keyB || relatedBrandNames(a).includes(keyB)
}

// メーカー名として話されうる形
// （英語表記・別表記・既存辞書の読み・自動生成読み・略称）
function brandSpeechKeys(brand: string): string[] {
  return [...new Set([
    normalizeSearch(brand),
    ...relatedBrandNames(brand),
    ...voiceBrandReadings(brand),
  ])].filter((key) => key.length >= 2)
}

// 検索語の中にメーカー名が含まれていれば、そのメーカーを返す。
// 複数当たる場合は一番長い読みを優先し、同点なら固定メーカーを優先する。
// 同点で決められない場合（同じ読みのメーカーが複数）は null。
function detectSpokenBrand(
  query: string, brands: string[], fixedBrand: string,
): string | null {
  const q = normalizeSearch(query)
  if (!q) return null
  const phoneticQ = phoneticNormalize(query)
  const hits: { brand: string; keyLength: number }[] = []
  for (const brand of brands) {
    let keyLength = 0
    for (const key of brandSpeechKeys(brand)) {
      if (q.includes(key) || phoneticQ.includes(phoneticNormalize(key))) {
        keyLength = Math.max(keyLength, key.length)
      }
    }
    if (keyLength > 0) hits.push({ brand, keyLength })
  }
  if (hits.length === 0) return null
  const longest = Math.max(...hits.map((h) => h.keyLength))
  const best = hits.filter((h) => h.keyLength === longest)
  if (fixedBrand) {
    const fixed = best.find((h) => isSameBrand(h.brand, fixedBrand))
    if (fixed) return fixed.brand
  }
  return best.length === 1 ? best[0].brand : null
}

export function matchVoiceStockScoped(
  query: string, flavors: Flavor[], fixedBrand = '', options: VoiceMatchOptions = {},
): VoiceStockMatch {
  const active = flavors.filter((f) => !f.finished)
  const brands = [...new Set(active.map((f) => f.brand))]
  const spokenBrand = detectSpokenBrand(query, brands, fixedBrand)

  let scopeBrand: string | null = null
  let fixedBrandIgnored = false
  if (fixedBrand) {
    if (spokenBrand && !isSameBrand(spokenBrand, fixedBrand)) {
      scopeBrand = spokenBrand
      fixedBrandIgnored = true
    } else {
      scopeBrand = fixedBrand
    }
  }

  const scoped = scopeBrand
    ? active.filter((f) => isSameBrand(f.brand, scopeBrand!))
    : active
  return {
    candidates: matchVoiceStock(query, scoped, options),
    spokenBrand,
    scopeBrand,
    fixedBrandIgnored,
  }
}

// ---- 記録入力（複数フレーバー）の解析 ----
// 「ファーヘル ミント 7.5グラム、アフザル アールグレイ 5グラム」のように
// フレーバー名＋数値を繰り返し喋った聞き取り結果を、行ごとに分ける。

export interface VoiceRecordEntry {
  // 数値を取り除いた検索語
  query: string
  // 聞き取れた数値（g）。モードにより「使った量」か「吸った後の残り」。
  // 見つからなければ null（確認画面で入力してもらう）
  amount: number | null
  candidates: VoiceCandidate[]
}

interface AmountSpan {
  start: number
  end: number
  value: number
}

// テキスト中の「数値＋単位（グラム/g）」をすべて探す。
// 数字表記（7.5グラム）と、かな・漢数字表記（ななてんごグラム）の両方。
function findAmountSpans(text: string): AmountSpan[] {
  const spans: AmountSpan[] = []
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(?:グラム|ぐらむ|g)/gi)) {
    spans.push({ start: m.index!, end: m.index! + m[0].length, value: Number(m[1]) })
  }
  // かな・漢数字＋グラム。数字表記で拾った範囲と重なるものは除く
  for (const m of text.matchAll(/グラム|ぐらむ/g)) {
    const gramStart = m.index!
    if (spans.some((s) => gramStart >= s.start && gramStart < s.end)) continue
    // 直前の区切り（、や前の数値の終わり）からグラムの手前までが対象
    const boundary = Math.max(
      text.lastIndexOf('、', gramStart - 1),
      text.lastIndexOf('。', gramStart - 1),
      ...spans.filter((s) => s.end <= gramStart).map((s) => s.end - 1),
      -1,
    )
    const bodyStart = boundary + 1
    const body = text.slice(bodyStart, gramStart).trimEnd()
    // フレーバー名の末尾を数の一部と誤読しないよう、読める最長の末尾を探す
    // （例: ミントななてんご → ななてんご）
    for (let start = 0; start < body.length; start++) {
      const candidate = body.slice(start)
      const value = parseJapaneseNumber(candidate)
      // 「ご」のような1文字の数は、空白で区切られているときだけ数として読む
      // （「いちごグラム」の末尾の「ご」を5gと誤読しないため）
      const separated = start === 0 || /\s/.test(body[start - 1])
      if (value != null && (candidate.length >= 2 || separated)) {
        spans.push({
          start: bodyStart + start,
          end: gramStart + m[0].length,
          value,
        })
        break
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start)
}

// 区切りや接続詞（「、」「次に」「と」等）を取り除いて検索語にする。
function cleanSegmentQuery(text: string): string {
  let q = cleanQuery(text, null)
  q = q
    .replace(/^(次に|それから|そして|あとは|あと|と|、)+/, '')
    .replace(/(次に|それから|そして|あとは|あと|と)+$/, '')
    .trim()
  return q
}

// 聞き取りテキストをフレーバー行ごとに分けて解析する。
// 数値＋単位の繰り返しを区切りにし、数値の無い末尾（「…、アールグレイ」）は
// amount: null の行として残す。単位が1つも無い場合は従来の単体解析に落とす
// （「ミント 7.5、アールグレイ 5」のような区切りありの単位なしにも対応）。
export function parseVoiceRecordText(
  raw: string, flavors: Flavor[], options: VoiceMatchOptions = {},
): VoiceRecordEntry[] {
  const text = raw.normalize('NFKC').trim()
    .replace(/(\d)\s*点\s*(\d)/g, '$1.$2')
  const spans = findAmountSpans(text)

  const entries: { query: string; amount: number | null }[] = []
  if (spans.length > 0) {
    let prevEnd = 0
    for (const span of spans) {
      const before = text.slice(prevEnd, span.start)
      entries.push({ query: cleanSegmentQuery(before), amount: round1(span.value) })
      prevEnd = span.end
    }
    const tail = cleanSegmentQuery(text.slice(prevEnd))
    if (tail) entries.push({ query: tail, amount: null })
  } else {
    // 単位なし: 「、」等の区切りがあれば区切って単体解析、無ければ全体を1行に
    const parts = text.split(/[、,，\n。]+/).map((p) => p.trim()).filter(Boolean)
    for (const part of parts.length > 0 ? parts : [text]) {
      const p = parseVoiceText(part)
      entries.push({ query: cleanSegmentQuery(p.query), amount: p.amount })
    }
  }

  return entries
    .filter((e) => e.query || e.amount != null)
    .map((e) => ({ ...e, candidates: matchVoiceStock(e.query, flavors, options) }))
}
