import type { AppState } from './types'
import { emptyState, leafLabel, openedRemaining, totalGrams, unopenedSummary } from './types'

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
// 壊れたファイルで今のデータを消さないよう、最低限の形が合わないものは弾く。
export function parseBackupJson(text: string): AppState | null {
  let data: unknown
  try { data = JSON.parse(text) } catch { return null }
  const raw = (data as { state?: unknown })?.state ?? data
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Partial<AppState>
  if (!Array.isArray(s.flavors) || !Array.isArray(s.sessions)) return null
  const flavorOk = s.flavors.every((f) =>
    f && typeof f === 'object' &&
    typeof (f as { brand?: unknown }).brand === 'string' &&
    typeof (f as { name?: unknown }).name === 'string' &&
    Array.isArray((f as { containers?: unknown }).containers))
  if (!flavorOk) return null
  const base = emptyState()
  return {
    flavors: s.flavors,
    sessions: s.sessions,
    plans: Array.isArray(s.plans) ? s.plans : [],
    presets: Array.isArray(s.presets) ? s.presets : [],
    history: Array.isArray(s.history) ? s.history : [],
    settings: { ...base.settings, ...(s.settings ?? {}) },
  }
}
