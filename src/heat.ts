// ヒートマネジメントのカテゴリ・モデル候補。
// 日本のシーシャ通販（FRU+TAS、Shisha Mart、楽天市場、Kaloud Japan公式、
// 日本配送対応のEl-Badia等）で実際に売られている器具を中心にまとめた
// （2026-12-25確認）。海外でしか手に入らないものは優先度を下げて除いた。
// 色違いはモデルとして数えない。炭の種類・個数は含めない。
// モデルが無いカテゴリ（方式のみ）は models を空にし、カテゴリ名だけで選べる。
// モデル名はそのまま記録に保存される名前（ブランド込みの正式名）。
export interface HeatCategory {
  name: string
  models: string[]
}

export const HEAT_CATEGORIES: HeatCategory[] = [
  { name: 'アルミ直置き', models: [] },
  {
    name: 'HMD（ロータス型）',
    models: [
      'Kaloud Lotus I+', 'Kaloud Lotus I+3', 'Kaloud Lotus II', 'Kaloud Lotus III',
      'ONMO HMD', 'ONMO Stainless Steel Classic',
      'Na Grani',
      'Oduman Ignis Venus',
      'VEGA HMD λ',
      'Maxx Crown HMD', 'Maxx Guard HMD', 'Maxx Crown Shell HMD',
      'Hoob Pyro Pro',
      'Blade Hotter HMD',
      'Danmos Krone Pro+ HMD',
      'AO HMD V2',
      'Steamulation HMS',
      'El-Badia P1 HMD', 'ARC V3', 'Cyclop',
      'Sheeshaya Obsidius HMD',
    ],
  },
  {
    name: 'プロボスト',
    models: [
      'Apple On Top Provost', 'Apple On Top Provost II', 'Apple On Top Provost III',
    ],
  },
  { name: 'バチャ', models: ['Badcha'] },
  {
    name: 'チムニー',
    models: ['Brohood', 'Dragon', 'Dschinni Vulcan Air'],
  },
  {
    name: 'サーマル',
    models: [
      'Quasar Raas', 'Quasar Raas 2', 'Quasar Petit Raas', 'Quasar Petit Raas 2',
    ],
  },
  {
    name: 'ウィンドカバー',
    models: ['ウィンドカバー'],
  },
]

export const heatCandidateCount = HEAT_CATEGORIES.reduce(
  (sum, c) => sum + Math.max(c.models.length, 1), 0,
)
