import type { AppState, Container, Flavor, Leaf, Session } from './types'
import { uid } from './types'

const DAY = 86400000
const HOUR = 3600000

export function demoState(): AppState {
  const now = Date.now()

  const opened = (remaining: number, gramsEach = 50, tareGrams?: number): Container => ({
    id: uid(), gramsEach, remaining, opened: true, ...(tareGrams ? { tareGrams } : {}),
  })
  const unopened = (gramsEach: number): Container => ({
    id: uid(), gramsEach, remaining: gramsEach, opened: false,
  })

  let order = 0
  const flavor = (
    brand: string, name: string, leaf: Leaf, containers: Container[],
    extra: Partial<Flavor> = {},
  ): Flavor => ({
    id: uid(), brand, name, leaf, containers,
    sortOrder: order++,
    createdAt: now - DAY * (30 - order),
    updatedAt: now - HOUR * order,
    ...extra,
  })

  const flavors: Flavor[] = [
    // AL FAKHER
    flavor('AL FAKHER', 'Mint', 'blonde', [opened(32.5, 50, 25), unopened(50), unopened(250)]),
    flavor('AL FAKHER', 'Two Apples', 'blonde', [opened(41, 50, 25)]),
    flavor('AL FAKHER', 'Grape', 'blonde', [opened(18.5)]),
    flavor('AL FAKHER', 'Watermelon', 'blonde', [opened(8)]), // 残りわずか
    flavor('AL FAKHER', 'Vanilla', 'blonde', [opened(26), unopened(50), unopened(50)]),
    // AFZAL
    flavor('AFZAL', 'Earl Grey', 'blonde', [opened(22, 50, 25), unopened(50)]),
    flavor('AFZAL', 'Pan Masala Supreme', 'blonde', [opened(13.5)]), // 残りわずか
    flavor('AFZAL', 'Lychee', 'blonde', [opened(37)]),
    // DOZAJ
    flavor('DOZAJ', 'Ice', 'blonde', [opened(44.5)]),
    flavor('DOZAJ', 'Black Tea', 'blonde', [opened(29)]),
    flavor('DOZAJ', 'Casablanca', 'blonde', [opened(6.5)], { finishWhenEmpty: true }), // 使い切り予定
    flavor('DOZAJ', 'Mango', 'blonde', [unopened(50)]), // 未開封のみ
    // MALAKI
    flavor('MALAKI', 'White Peach', 'blonde', [opened(35.5, 50, 25)]),
    flavor('MALAKI', 'Gum Mint', 'blonde', [opened(19), unopened(25), unopened(25)]),
    flavor('MALAKI', 'Melon', 'blonde', [opened(48)]),
    // AL AMASI
    flavor('AL AMASI', 'Double Apple', 'blonde', [opened(27.5)]),
    flavor('AL AMASI', 'Istanbul Nights', 'blonde', [opened(15.5)]),
    flavor('AL AMASI', 'Honey Milk', 'blonde', [opened(11)], { finishWhenEmpty: true }), // 使い切り予定
    // Golden Layalina
    flavor('Golden Layalina', 'Key Lime', 'blonde', [opened(39), unopened(50)]),
    flavor('Golden Layalina', 'Blue Heaven', 'blonde', [opened(24)]),
    // FUMARI
    flavor('FUMARI', 'Ambrosia', 'blonde', [opened(31)]),
    flavor('FUMARI', 'White Gummi Bear', 'blonde', [opened(9.5)]), // 残りわずか
    // ADALYA
    flavor('ADALYA', 'Love 66', 'blonde', [opened(45)]),
    // ダーク系
    flavor('DARKSIDE', 'Supernova', 'dark', [opened(68, 100), unopened(100)]),
    flavor('DARKSIDE', 'Bananapapa', 'dark', [opened(52, 100)]),
    flavor('Tangiers', 'Cane Mint', 'dark', [opened(73, 100)]),
    flavor('Must Have', 'Pinkman', 'dark', [opened(21, 125)]),
    // シガー
    flavor('Bonche', 'Cigar', 'cigar', [opened(16.5)]),
    // ノンニコチン
    flavor('DeCloud', 'Mint', 'nonnicotine', [opened(28)]),
    flavor('DeCloud', 'Two Apple', 'nonnicotine', [opened(33.5), unopened(50)]),
    flavor('FRU+TAS', 'Screaming Mint', 'nonnicotine', [opened(42)]),
    flavor('FRU+TAS', 'Matcha', 'nonnicotine', [opened(12.5)]), // 残りわずか
  ]

  const byName = (brand: string, name: string) =>
    flavors.find((f) => f.brand === brand && f.name === name)!
  const item = (brand: string, name: string, grams: number, total: number) => ({
    flavorId: byName(brand, name).id, brand, name,
    ratio: Math.round((grams / total) * 1000) / 10, grams,
  })

  const sessions: Session[] = [
    {
      id: uid(), createdAt: now - HOUR * 2, totalGrams: 15, rating: 5, favorite: true,
      memo: 'ミント強めで爽快', heat: 'Kaloud Lotus I+', hagal: 'Oblako Phunnel M', deducted: true,
      items: [item('AL FAKHER', 'Mint', 6, 15), item('MALAKI', 'White Peach', 9, 15)],
    },
    {
      id: uid(), createdAt: now - DAY, totalGrams: 15, rating: 4, favorite: false,
      memo: 'ダブアポ単品寄り', heat: 'アルミ直置き', hagal: 'Solaris Bowl', deducted: true,
      items: [item('AL AMASI', 'Double Apple', 10.5, 15), item('DOZAJ', 'Ice', 4.5, 15)],
    },
    {
      id: uid(), createdAt: now - DAY * 2, totalGrams: 12, rating: 5, favorite: true,
      memo: '紅茶ミックス', heat: 'Kaloud Lotus I+', hagal: 'Oblako Phunnel M', deducted: true,
      items: [item('AFZAL', 'Earl Grey', 7.2, 12), item('DOZAJ', 'Black Tea', 3, 12), item('AL FAKHER', 'Vanilla', 1.8, 12)],
    },
    {
      id: uid(), createdAt: now - DAY * 3, totalGrams: 18, rating: 3, favorite: false,
      memo: '', heat: 'Apple On Top Provost', hagal: 'Alpaca Rook', deducted: true,
      items: [item('ADALYA', 'Love 66', 12.6, 18), item('DARKSIDE', 'Supernova', 5.4, 18)],
    },
    {
      id: uid(), createdAt: now - DAY * 5, totalGrams: 15, rating: 4, favorite: false,
      memo: 'ノンニコで軽めに', heat: 'アルミ直置き', hagal: 'Solaris Bowl', deducted: true,
      items: [item('FRU+TAS', 'Screaming Mint', 7.5, 15), item('DeCloud', 'Two Apple', 7.5, 15)],
    },
    {
      id: uid(), createdAt: now - DAY * 7, totalGrams: 15, rating: 0, favorite: false,
      memo: '', heat: 'Kaloud Lotus I+', hagal: 'Oblako Phunnel M', deducted: true,
      items: [item('Golden Layalina', 'Key Lime', 9, 15), item('AL FAKHER', 'Mint', 6, 15)],
    },
  ]

  const low = byName('AL FAKHER', 'Watermelon')
  const low2 = byName('FUMARI', 'White Gummi Bear')

  return {
    flavors,
    sessions,
    plans: [
      { id: uid(), flavorId: low.id, brand: low.brand, name: low.name, gramsEach: 50, quantity: 2, createdAt: now - HOUR },
      { id: uid(), flavorId: low2.id, brand: low2.brand, name: low2.name, gramsEach: 100, quantity: 1, createdAt: now - HOUR * 3 },
    ],
    presets: [
      { id: uid(), kind: 'heat', name: 'Kaloud Lotus I+' },
      { id: uid(), kind: 'heat', name: 'アルミ直置き' },
      { id: uid(), kind: 'heat', name: 'Apple On Top Provost' },
      { id: uid(), kind: 'hagal', name: 'Oblako Phunnel M' },
      { id: uid(), kind: 'hagal', name: 'Solaris Bowl' },
      { id: uid(), kind: 'hagal', name: 'Alpaca Rook' },
    ],
    history: [],
    settings: {
      lowStockThreshold: 15, containerCapacity: 100,
      ownedHagals: ['Oblako Phunnel M', 'Solaris Bowl', 'Alpaca Rook'],
      ownedHeats: ['Kaloud Lotus I+', 'アルミ直置き', 'Apple On Top Provost'],
    },
  }
}
