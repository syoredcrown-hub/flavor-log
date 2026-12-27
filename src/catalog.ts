import type { Leaf } from './types'

export interface CatalogSize {
  grams: number
  price?: number
}
export interface CatalogEntry {
  brand: string
  name: string
  leaf: Leaf
  sizes: CatalogSize[]
}

// 主要メーカーの蓋色（固定）。その他はハッシュで彩度のある色を割り当てる。
const BRAND_COLORS: Record<string, string> = {
  'AL FAKHER': '#2d36b4',
  'AL AMASI': '#ae297d',
  'AL WAHA': '#0e7c86',
  ADALYA: '#c0392b',
  'AFZAL': '#e67e22',
  'AL RAYAN': '#16a085',
  'AZURE': '#2980b9',
  'BAZA': '#6d4c41',
  'DARKSIDE': '#34495e',
  'DEBAJ': '#8e44ad',
  'DOZAJ': '#d35400',
  'ELEMENT': '#27ae60',
  'FUMARI': '#e84393',
  'JIBIAR': '#b8860b',
  'MAZAYA': '#6c3483',
  'MUSTHAVE': '#1a5276',
  'NAKHLA': '#935116',
  'REVOSHI': '#117a65',
  'SAPPHIRE CROWN': '#154c9e',
  'SERBETLI': '#ca6f1e',
  'SOCIAL SMOKE': '#2e86c1',
  'STARBUZZ': '#7d3c98',
  'TANGIERS': '#922b21',
  'TRIFECTA': '#1e8449',
  'ZOMO': '#b03a2e',
  // ノンニコチン（2026-12-27追加分）
  'AHIRU SHISHA': '#b7950b',
  'CHABA': '#2e7d32',
  'CHILLCLOUD': '#2471a3',
  'COVA': '#a93226',
  'FANTASIA HERBAL': '#c2185b',
  'HYDRO HERBAL': '#00838f',
  'KORODO': '#6a1b9a',
  'MOHALA': '#e65100',
  'SOEX': '#1565c0',
  'SPACE SMOKE PASTE': '#283593',
  'SPACE SMOKE': '#283593',
  'TOMBACCO HERBAL': '#558b2f',
}

const PALETTE = [
  '#2d36b4', '#ae297d', '#0e7c86', '#c0392b', '#e67e22', '#16a085',
  '#8e44ad', '#d35400', '#27ae60', '#2980b9', '#b8860b', '#6c3483',
]

export function brandColor(brand: string): string {
  const key = brand.trim().toUpperCase()
  if (BRAND_COLORS[key]) return BRAND_COLORS[key]
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export const brandAbbr = (brand: string) =>
  brand.trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || '?'

// ---- 台帳スナップショット（フォールバック） ----
// 認可たばこデータベース https://flavor-authorization.y8a.jp/ の台帳が
// 読めない場合に使う代表的な銘柄。サイズは一般的な内容量。
const S = (...grams: number[]): CatalogSize[] => grams.map((g) => ({ grams: g }))

export const CATALOG_SNAPSHOT: CatalogEntry[] = [
  // AL FAKHER (blonde)
  ...['Mint', 'Double Apple', 'Grape', 'Blueberry', 'Watermelon', 'Lemon Mint', 'Orange', 'Strawberry', 'Peach', 'Mango', 'Gum', 'Coconut', 'Vanilla', 'Coffee', 'Rose', 'Jasmine', 'Kiwi', 'Pineapple', 'Cherry', 'Melon']
    .map((name): CatalogEntry => ({ brand: 'AL FAKHER', name, leaf: 'blonde', sizes: S(50, 250, 500, 1000) })),
  // AL AMASI (blonde)
  ...['Blueberry', 'Mint', 'Double Apple', 'Grape', 'Watermelon', 'Lemon', 'Strawberry', 'Peach', 'Mango', 'Orange']
    .map((name): CatalogEntry => ({ brand: 'AL AMASI', name, leaf: 'blonde', sizes: S(50, 250, 1000) })),
  // ADALYA (blonde)
  ...['Love 66', 'Lady Killer', 'Blue Melon', 'Hawaii', 'Moscow Nights', 'Ice Bonbon', 'Mango Tango', 'Berlin Nights']
    .map((name): CatalogEntry => ({ brand: 'ADALYA', name, leaf: 'blonde', sizes: S(50, 250) })),
  // AFZAL (blonde)
  ...['Mint', 'Double Apple', 'Grape', 'Pan Raas', 'Blueberry', 'Watermelon', 'Lemon', 'Orange', 'Strawberry', 'Cherry']
    .map((name): CatalogEntry => ({ brand: 'AFZAL', name, leaf: 'blonde', sizes: S(50, 250) })),
  // AL WAHA (blonde)
  ...['Mint', 'Double Apple', 'Grape', 'Blueberry', 'Watermelon', 'Lemon Mint', 'Strawberry', 'Peach']
    .map((name): CatalogEntry => ({ brand: 'AL WAHA', name, leaf: 'blonde', sizes: S(50, 200, 250) })),
  // DARKSIDE (dark)
  ...['Supernova', 'Bananapapa', 'Cola', 'Grape Core', 'Lemonblast', 'Mango Lassi', 'Needls', 'Polar Cream']
    .map((name): CatalogEntry => ({ brand: 'DARKSIDE', name, leaf: 'dark', sizes: S(30, 100, 250) })),
  // MUSTHAVE (dark)
  ...['Pineapple Rings', 'Kiwi Smoothie', 'Blueberry', 'Cola', 'Grape', 'Lemon Pie', 'Mango', 'Watermelon']
    .map((name): CatalogEntry => ({ brand: 'MUSTHAVE', name, leaf: 'dark', sizes: S(25, 125, 250) })),
  // TANGIERS (dark)
  ...['Cane Mint', 'Kashmir Peach', 'Static Starlight', 'Welsh Cream', 'Pinepas', 'Orange Soda']
    .map((name): CatalogEntry => ({ brand: 'TANGIERS', name, leaf: 'dark', sizes: S(100, 250) })),
  // FUMARI (blonde)
  ...['White Gummi Bear', 'Blueberry Muffin', 'Mint', 'Ambrosia', 'Citrus Tea', 'Lemon Mint']
    .map((name): CatalogEntry => ({ brand: 'FUMARI', name, leaf: 'blonde', sizes: S(100) })),
  // SERBETLI (blonde)
  ...['Mint', 'Double Apple', 'Grape', 'Blueberry', 'Watermelon', 'Lemon', 'Strawberry', 'Peach', 'Orange', 'Mango']
    .map((name): CatalogEntry => ({ brand: 'SERBETLI', name, leaf: 'blonde', sizes: S(50, 250) })),
  // STARBUZZ (blonde)
  ...['Blue Mist', 'Pirates Cave', 'Code 69', 'Sex on the Beach', 'White Peach']
    .map((name): CatalogEntry => ({ brand: 'STARBUZZ', name, leaf: 'blonde', sizes: S(100, 250) })),
  // AZURE (blonde/dark)
  ...['Lemon Muffin', 'Bermuda Mint', 'Winter Rose', 'Blueberry']
    .map((name): CatalogEntry => ({ brand: 'AZURE', name, leaf: 'blonde', sizes: S(100, 250) })),
  // TRIFECTA (blonde)
  ...['Peppermint Shake', 'Twice the Ice', 'Mountain Fog', 'Blue Strawberry']
    .map((name): CatalogEntry => ({ brand: 'TRIFECTA', name, leaf: 'blonde', sizes: S(100, 250) })),
  // ZOMO (blonde)
  ...['Strong Mint', 'Blue Caribbean', 'Watermelon', 'Grape']
    .map((name): CatalogEntry => ({ brand: 'ZOMO', name, leaf: 'blonde', sizes: S(50) })),
  // DEBAJ (blonde)
  ...['Mint', 'Double Apple', 'Grape', 'Blueberry', 'Watermelon']
    .map((name): CatalogEntry => ({ brand: 'DEBAJ', name, leaf: 'blonde', sizes: S(50, 250) })),
  // MAZAYA (blonde)
  ...['Mint', 'Double Apple', 'Grape', 'Blueberry', 'Watermelon', 'Lemon']
    .map((name): CatalogEntry => ({ brand: 'MAZAYA', name, leaf: 'blonde', sizes: S(50, 250) })),
  // ELEMENT (dark)
  ...['Mint', 'Grape', 'Cola', 'Lemon', 'Mango']
    .map((name): CatalogEntry => ({ brand: 'ELEMENT', name, leaf: 'dark', sizes: S(40, 200) })),
]

// shishadex（https://shishadex.com/database/）の認可済み銘柄に、
// ノンニコチンのDeCloud・FRU+TAS、Lirraの認可銘柄、認可台帳で確認できた
// 直近認可分（BAZA・Sapphire Crown含む）、国内通販・公式ストアで
// 名前・内容量・価格を確認できたノンニコチン銘柄（216件、11ブランド。
// Tombacco HERBALのみ価格未確認のため価格0＝表示なし）を加えて同梱した
// public/catalog.json（2026-12-27更新、88ブランド・3,855フレーバー）。
// 登録フォームを開いたときだけ遅延読み込みし、読めなかった場合は
// 上のスナップショットにフォールバックする。
// 形式: { brands: [[ブランド, [[フレーバー名, [[内容量g, 認可価格円], ...], 葉種], ...]], ...] }
// 葉種は 'b'=ブロンド / 'd'=ダーク / ''=不明。内容量・認可価格は
// 認可たばこデータベースの台帳と突き合わせて補完した（一致しない銘柄は空）。
// ブランド名は一般的な表記に寄せてある（shishadexの「Layalina Ya Layl」は
// 「Golden Layalina」に変更済み。再生成時もこの表記にすること）。

// 葉種が不明な銘柄は、ダークリーフ系ブランドで推定する（登録時に変更可）。
// ノンニコチンのブランド（カタログ候補から選ぶと初期値がノンニコチンになる）
const NON_NICOTINE_BRANDS = new Set([
  'DECLOUD', 'FRU+TAS',
  'AHIRU SHISHA', 'CHABA', 'CHILLCLOUD', 'COVA', 'FANTASIA HERBAL',
  'HYDRO HERBAL', 'KORODO', 'MOHALA', 'SOEX', 'SPACE SMOKE PASTE',
  'TOMBACCO HERBAL',
])

const DARK_BRANDS = new Set([
  'BAZA', 'DARKSIDE', 'MUST HAVE', 'MUSTHAVE', 'TANGIERS', 'ELEMENT',
  'BLACK BURN', 'BONCHE', 'DEUS', 'DOGMA', 'DOOBACCO', 'KRAKEN',
  'NASH', 'OVERDOZZ', 'SAPPHIRE CROWN', 'SHISHA KARTEL',
  'TOMBACCO BLACKLINE', 'STARBUZZ VINTAGE',
])

type RawCatalog = { brands: [string, [string, [number, number][], string?][]][] }

let catalogPromise: Promise<{ entries: CatalogEntry[]; live: boolean }> | null = null

export function loadCatalog(): Promise<{ entries: CatalogEntry[]; live: boolean }> {
  if (!catalogPromise) {
    catalogPromise = (async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}catalog.json`)
        if (!res.ok) throw new Error(String(res.status))
        const data = (await res.json()) as RawCatalog
        const entries: CatalogEntry[] = []
        for (const [brand, flavors] of data.brands) {
          const fallbackLeaf: Leaf = NON_NICOTINE_BRANDS.has(brand.trim().toUpperCase())
            ? 'nonnicotine'
            : DARK_BRANDS.has(brand.trim().toUpperCase()) ? 'dark' : 'blonde'
          for (const [name, sizes, leafCode] of flavors) {
            entries.push({
              brand, name,
              leaf: fallbackLeaf === 'nonnicotine' ? 'nonnicotine'
                : leafCode === 'd' ? 'dark' : leafCode === 'b' ? 'blonde' : fallbackLeaf,
              sizes: sizes.map(([grams, price]) => ({ grams, price })),
            })
          }
        }
        if (entries.length > 50) return { entries, live: true }
        throw new Error('catalog too small')
      } catch {
        return { entries: CATALOG_SNAPSHOT, live: false }
      }
    })()
  }
  return catalogPromise
}
