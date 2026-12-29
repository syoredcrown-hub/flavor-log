import type { AppState, Container, Flavor, Leaf, PurchasePlan, Session } from './types'
import { emptyState, leafLabel, openedRemaining, totalGrams, uid, unopenedSummary } from './types'

// バックアップ（書き出し／取り込み）。
// CSV は Excel で文字化けしないよう BOM 付き UTF-8 で出す。
// JSON は全データの復元用。取り込み時は形をざっくり検証してから置き換える。

const stamp = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

export function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const toCsv = (rows: (string | number)[][]) =>
  '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

export function exportStockCsv(state: AppState) {
  const rows: (string | number)[][] = [
    ['ブランド', 'フレーバー名', '葉', '開封中残量g', '未開封', '総量g', '容器の重さg', '状態'],
  ]
  for (const f of state.flavors) {
    const unopened = unopenedSummary(f).map((u) => `${u.gramsEach}g×${u.count}`).join('、')
    const tare = f.containers.find((c) => c.opened && c.tareGrams != null)?.tareGrams ?? ''
    rows.push([
      f.brand, f.name, leafLabel(f.leaf),
      openedRemaining(f), unopened, totalGrams(f), tare,
      f.finished ? '終了済み' : f.finishWhenEmpty ? '使い切り予定' : '',
    ])
  }
  downloadFile(`flavor-log-在庫-${stamp()}.csv`, toCsv(rows), 'text/csv;charset=utf-8')
}

export function exportSessionsCsv(state: AppState) {
  const rows: (string | number)[][] = [
    ['日時', '合計g', '星', 'フレーバー', 'ヒートマネジメント', 'ハガル', 'メモ'],
  ]
  const sorted = [...state.sessions].sort((a, b) => b.createdAt - a.createdAt)
  for (const s of sorted) {
    rows.push([
      new Date(s.createdAt).toLocaleString('ja-JP'),
      s.totalGrams,
      s.rating || '',
      s.items.map((i) => `${i.brand} ${i.name} ${i.grams}g（${i.ratio}%）`).join(' / '),
      s.heat, s.hagal, s.memo,
    ])
  }
  downloadFile(`flavor-log-記録-${stamp()}.csv`, toCsv(rows), 'text/csv;charset=utf-8')
}

export function exportJson(state: AppState) {
  const payload = { app: 'flavor-log', version: 1, exportedAt: new Date().toISOString(), state }
  downloadFile(
    `flavor-log-バックアップ-${stamp()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json',
  )
}

// 取り込み用 JSON の検証。{ state: {...} } 形式と素の state 形式の両方を受ける。
// 壊れたファイルで今のデータを消したり、NaN・負数・重複IDで総量がずれたり
// しないよう、容器・数値・IDまで確認してから置き換える。
// 形が合わないものは全体を弾く（現データは無事）。

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)
const isNonNeg = (v: unknown): v is number => isNum(v) && v >= 0
const LEAVES: Leaf[] = ['blonde', 'dark', 'cigar', 'nonnicotine']

function parseContainer(raw: unknown, seenIds: Set<string>): Container | null {
  if (!isObj(raw)) return null
  // opened 欠落を未開封扱いにすると総量が過大になるため、欠落は弾く
  if (typeof raw.opened !== 'boolean') return null
  if (!isNonNeg(raw.gramsEach) || !isNonNeg(raw.remaining)) return null
  if (raw.tareGrams != null && !(isNum(raw.tareGrams) && raw.tareGrams > 0)) return null
  let id = typeof raw.id === 'string' && raw.id ? raw.id : uid()
  if (seenIds.has(id)) id = uid()
  seenIds.add(id)
  return {
    id,
    gramsEach: raw.gramsEach,
    remaining: raw.remaining,
    opened: raw.opened,
    ...(raw.tareGrams != null ? { tareGrams: raw.tareGrams as number } : {}),
  }
}

function parseFlavor(raw: unknown, seenIds: Set<string>): Flavor | null {
  if (!isObj(raw)) return null
  if (typeof raw.brand !== 'string' || typeof raw.name !== 'string') return null
  if (!Array.isArray(raw.containers)) return null
  const containerIds = new Set<string>()
  const containers: Container[] = []
  for (const c of raw.containers) {
    const parsed = parseContainer(c, containerIds)
    if (!parsed) return null
    containers.push(parsed)
  }
  let id = typeof raw.id === 'string' && raw.id ? raw.id : uid()
  if (seenIds.has(id)) return null // フレーバーID重複は差し引きが両方に効くため弾く
  seenIds.add(id)
  return {
    id,
    brand: raw.brand,
    name: raw.name,
    leaf: LEAVES.includes(raw.leaf as Leaf) ? (raw.leaf as Leaf) : 'blonde',
    containers,
    ...(raw.finished === true ? { finished: true } : {}),
    ...(raw.finishWhenEmpty === true ? { finishWhenEmpty: true } : {}),
    sortOrder: isNum(raw.sortOrder) ? raw.sortOrder : 0,
    createdAt: isNum(raw.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: isNum(raw.updatedAt) ? raw.updatedAt : Date.now(),
  }
}

function parseSession(raw: unknown): Session | null {
  if (!isObj(raw) || !Array.isArray(raw.items)) return null
  const items: Session['items'] = []
  for (const item of raw.items) {
    if (!isObj(item) || typeof item.flavorId !== 'string' || !isNonNeg(item.grams)) {
      return null
    }
    items.push({
      flavorId: item.flavorId,
      brand: typeof item.brand === 'string' ? item.brand : '',
      name: typeof item.name === 'string' ? item.name : '',
      ratio: isNonNeg(item.ratio) ? item.ratio : 0,
      grams: item.grams,
    })
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    createdAt: isNum(raw.createdAt) ? raw.createdAt : Date.now(),
    totalGrams: isNonNeg(raw.totalGrams)
      ? raw.totalGrams
      : items.reduce((s, i) => s + i.grams, 0),
    items,
    rating: isNum(raw.rating) ? Math.min(5, Math.max(0, raw.rating)) : 0,
    memo: typeof raw.memo === 'string' ? raw.memo : '',
    favorite: raw.favorite === true,
    heat: typeof raw.heat === 'string' ? raw.heat : '',
    hagal: typeof raw.hagal === 'string' ? raw.hagal : '',
    deducted: raw.deducted === true,
  }
}

function parsePlan(raw: unknown): PurchasePlan | null {
  if (!isObj(raw)) return null
  if (typeof raw.brand !== 'string' || typeof raw.name !== 'string') return null
  if (!isNum(raw.gramsEach) || raw.gramsEach <= 0) return null
  if (!isNum(raw.quantity) || raw.quantity < 1) return null
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    ...(typeof raw.flavorId === 'string' && raw.flavorId
      ? { flavorId: raw.flavorId } : {}),
    brand: raw.brand,
    name: raw.name,
    ...(LEAVES.includes(raw.leaf as Leaf) ? { leaf: raw.leaf as Leaf } : {}),
    gramsEach: raw.gramsEach,
    quantity: Math.min(100, Math.floor(raw.quantity)),
    createdAt: isNum(raw.createdAt) ? raw.createdAt : Date.now(),
  }
}

export function parseBackupJson(text: string): AppState | null {
  let data: unknown
  try { data = JSON.parse(text) } catch { return null }
  const raw = (data as { state?: unknown })?.state ?? data
  if (!isObj(raw)) return null
  const s = raw as Partial<AppState>
  if (!Array.isArray(s.flavors) || !Array.isArray(s.sessions)) return null

  const flavorIds = new Set<string>()
  const flavors: Flavor[] = []
  for (const f of s.flavors) {
    const parsed = parseFlavor(f, flavorIds)
    if (!parsed) return null
    flavors.push(parsed)
  }
  const sessions: Session[] = []
  for (const session of s.sessions) {
    const parsed = parseSession(session)
    if (!parsed) return null
    sessions.push(parsed)
  }
  const plans: PurchasePlan[] = []
  if (Array.isArray(s.plans)) {
    for (const p of s.plans) {
      const parsed = parsePlan(p)
      if (parsed) plans.push(parsed)
    }
  }
  const presets = Array.isArray(s.presets)
    ? s.presets.filter((p) => isObj(p) &&
        (p.kind === 'heat' || p.kind === 'hagal') && typeof p.name === 'string')
        .map((p) => ({
          id: typeof p.id === 'string' && p.id ? p.id : uid(),
          kind: p.kind as 'heat' | 'hagal',
          name: p.name as string,
        }))
    : []
  const history = Array.isArray(s.history)
    ? s.history.filter((h) => isObj(h) &&
        typeof h.flavorId === 'string' && isNum(h.delta))
        .map((h) => ({
          id: typeof h.id === 'string' && h.id ? h.id : uid(),
          flavorId: h.flavorId as string,
          at: isNum(h.at) ? h.at : Date.now(),
          delta: h.delta as number,
          reason: typeof h.reason === 'string' ? h.reason : '',
          ...(typeof h.note === 'string' ? { note: h.note } : {}),
        }))
    : []
  const base = emptyState()
  const rawSettings: Record<string, unknown> = isObj(s.settings) ? s.settings : {}
  return {
    flavors,
    sessions,
    plans,
    presets,
    history,
    settings: {
      lowStockThreshold: isNonNeg(rawSettings.lowStockThreshold)
        ? rawSettings.lowStockThreshold : base.settings.lowStockThreshold,
      containerCapacity: isNum(rawSettings.containerCapacity) &&
          rawSettings.containerCapacity > 0
        ? rawSettings.containerCapacity : base.settings.containerCapacity,
      statsOptIn: rawSettings.statsOptIn === true,
      ownedHagals: Array.isArray(rawSettings.ownedHagals)
        ? rawSettings.ownedHagals.filter((x): x is string => typeof x === 'string') : [],
      ownedHeats: Array.isArray(rawSettings.ownedHeats)
        ? rawSettings.ownedHeats.filter((x): x is string => typeof x === 'string') : [],
    },
  }
}
