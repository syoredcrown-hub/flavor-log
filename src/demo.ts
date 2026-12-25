import type { AppState } from './types'
import { uid } from './types'

export function demoState(): AppState {
  const now = Date.now()
  const f1 = uid(), f2 = uid(), f3 = uid(), f4 = uid()
  return {
    flavors: [
      {
        id: f1, brand: 'AL FAKHER', name: 'Mint', leaf: 'blonde', sortOrder: 0,
        createdAt: now - 86400000 * 10, updatedAt: now - 3600000,
        containers: [
          { id: uid(), gramsEach: 50, remaining: 32.5, opened: true },
          { id: uid(), gramsEach: 50, remaining: 50, opened: false },
          { id: uid(), gramsEach: 250, remaining: 250, opened: false },
        ],
      },
      {
        id: f2, brand: 'AL AMASI', name: 'Blueberry', leaf: 'blonde', sortOrder: 1,
        createdAt: now - 86400000 * 9, updatedAt: now - 7200000,
        containers: [{ id: uid(), gramsEach: 50, remaining: 12, opened: true }],
      },
      {
        id: f3, brand: 'DARKSIDE', name: 'Supernova', leaf: 'dark', sortOrder: 2,
        createdAt: now - 86400000 * 8, updatedAt: now - 86400000,
        containers: [
          { id: uid(), gramsEach: 100, remaining: 68, opened: true },
          { id: uid(), gramsEach: 100, remaining: 100, opened: false },
        ],
      },
      {
        id: f4, brand: 'ADALYA', name: 'Love 66', leaf: 'blonde', sortOrder: 3,
        createdAt: now - 86400000 * 7, updatedAt: now - 86400000 * 2,
        containers: [{ id: uid(), gramsEach: 50, remaining: 45, opened: true }],
      },
    ],
    sessions: [
      {
        id: uid(), createdAt: now - 3600000, totalGrams: 15, rating: 5, favorite: true,
        memo: 'ミント強めで爽快', heat: 'HMD・炭キューブ×3', hagal: 'ドーナツ', deducted: true,
        items: [
          { flavorId: f1, brand: 'AL FAKHER', name: 'Mint', ratio: 40, grams: 6 },
          { flavorId: f2, brand: 'AL AMASI', name: 'Blueberry', ratio: 60, grams: 9 },
        ],
      },
      {
        id: uid(), createdAt: now - 86400000, totalGrams: 12, rating: 4, favorite: false,
        memo: '', heat: 'アルミ直置き・炭フラット×3', hagal: '全面', deducted: true,
        items: [
          { flavorId: f4, brand: 'ADALYA', name: 'Love 66', ratio: 70, grams: 8.4 },
          { flavorId: f3, brand: 'DARKSIDE', name: 'Supernova', ratio: 30, grams: 3.6 },
        ],
      },
    ],
    plans: [
      { id: uid(), flavorId: f2, brand: 'AL AMASI', name: 'Blueberry', gramsEach: 250, quantity: 1, createdAt: now },
    ],
    presets: [
      { id: uid(), kind: 'heat', name: 'HMD・炭キューブ×3' },
      { id: uid(), kind: 'heat', name: 'アルミ直置き・炭フラット×3' },
      { id: uid(), kind: 'heat', name: 'プロボスト・炭キューブ×2' },
      { id: uid(), kind: 'hagal', name: 'ドーナツ' },
      { id: uid(), kind: 'hagal', name: '全面' },
      { id: uid(), kind: 'hagal', name: '星型' },
    ],
    history: [],
    settings: {
      lowStockThreshold: 15, containerCapacity: 100,
      ownedHagals: ['Oblako Phunnel M', 'Solaris Bowl'],
      ownedHeats: ['Kaloud Lotus I+', 'アルミ直置き'],
    },
  }
}
