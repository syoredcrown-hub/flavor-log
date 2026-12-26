// 音声入力のテキスト解析と在庫マッチング。
// 「アフザル アールグレイ 22g」のような聞き取り結果から、
// 対象フレーバー（登録済み在庫）と残量を取り出す。
// ブランド読み・フレーバー英日辞書は search.ts のものをそのまま使う。

import type { Flavor } from './types'
import { round1 } from './types'
import { flavorSearchRank, normalizeSearch } from './search'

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
  // 一致の強さ。小さいほど確からしい（search.ts の rank）
  rank: number
}

// 検索語に合う登録済みフレーバーを、確からしい順に返す。
// 終了済みは対象外。rank が同じ候補が複数ある場合は呼び出し側で選ばせる。
export function matchVoiceStock(query: string, flavors: Flavor[]): VoiceCandidate[] {
  const q = normalizeSearch(query)
  if (!q) return []
  const hits: VoiceCandidate[] = []
  for (const flavor of flavors) {
    if (flavor.finished) continue
    const rank = flavorSearchRank(query, flavor.brand, flavor.name)
    if (rank !== Infinity) hits.push({ flavor, rank })
  }
  hits.sort((a, b) =>
    a.rank - b.rank ||
    a.flavor.brand.localeCompare(b.flavor.brand) ||
    a.flavor.name.localeCompare(b.flavor.name))
  return hits.slice(0, 8)
}

// 候補が1つに絞れているか（先頭だけ自動選択してよいか）。
// 先頭と2番目の rank が同じなら、ユーザーに選ばせる。
export function isClearWinner(candidates: VoiceCandidate[]): boolean {
  if (candidates.length === 0) return false
  if (candidates.length === 1) return true
  return candidates[0].rank < candidates[1].rank
}
