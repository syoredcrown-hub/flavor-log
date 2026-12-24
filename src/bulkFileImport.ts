// 「まとめて登録」のファイル取り込み（CSV / TSV / Excel）。
// App.tsx から dynamic import されるので、初期表示のバンドルには含まれない。
// 読み取った行はタブ区切りテキストに変換してテキスト欄へ入れ、
// 既存の parseBulkText + カタログ照合プレビューで確認してから登録する。

export interface BulkFileResult {
  /** テキスト欄へ入れるタブ区切りテキスト */
  text: string
  fileName: string
  /** 取り込んだ行数（見出し行を除く） */
  rowCount: number
  /** 見出し行を読み飛ばした場合 true */
  skippedHeader: boolean
}

const MAX_FILE_BYTES = 10 * 1024 * 1024

export async function readBulkFile(file: File): Promise<BulkFileResult> {
  if (file.size === 0) throw new Error('ファイルが空です。内容のあるファイルを選んでください。')
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('ファイルが大きすぎます（10MBまで）。シートを分けるか、CSVで保存し直してください。')
  }
  const ext = (file.name.split('.').pop() ?? '').toLowerCase()
  let rows: string[][]
  if (ext === 'xlsx') {
    rows = await readXlsxRows(await file.arrayBuffer())
  } else if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = decodeTextFile(await file.arrayBuffer())
    rows = parseDelimitedText(text, ext === 'tsv' ? '\t' : undefined)
  } else if (ext === 'xls' || ext === 'xlsm' || ext === 'xlsb' || ext === 'ods' || ext === 'numbers') {
    throw new Error(
      `「.${ext}」形式には対応していません。Excelで開いて「.xlsx」か「CSV」で保存し直してください。`,
    )
  } else {
    throw new Error('対応しているのは Excel（.xlsx）と CSV / TSV ファイルです。')
  }
  return rowsToBulkText(rows, file.name)
}

// ---- 文字コード判定（UTF-8 / UTF-16 / Shift_JIS） ----

function decodeTextFile(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    // 厳密に読めればUTF-8。日本語ExcelのCSVはShift_JISのことが多く、
    // その場合はここで失敗して下のShift_JIS読みに落ちる。
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('shift-jis').decode(bytes)
    } catch {
      throw new Error('文字コードを判定できませんでした。UTF-8のCSVで保存し直してください。')
    }
  }
}

// ---- CSV / TSV パース（引用符・セル内改行・区切り文字の自動判定） ----

function detectDelimiter(text: string): string {
  // 最初の空でない行で、引用符の外にある区切り文字の数を数える
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const counts: Record<string, number> = { ',': 0, '\t': 0, ';': 0 }
    let inQuotes = false
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes
      else if (!inQuotes && ch in counts) counts[ch]++
    }
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
    return best[1] > 0 ? best[0] : ','
  }
  return ','
}

export function parseDelimitedText(text: string, delimiter?: string): string[][] {
  const delim = delimiter ?? detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++ } else inQuotes = false
      } else cell += ch
    } else if (ch === '"' && cell === '') {
      inQuotes = true
    } else if (ch === delim) {
      row.push(cell); cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell); cell = ''
      rows.push(row); row = []
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row) }
  return rows
}

// ---- 行データ → まとめて登録用テキスト ----
// 列順は「ブランド, フレーバー名, 未開封50g等」が前提。
// 見出し行があれば列の意味を判定し、残量・メモなどの列は取り込まない。

const HEADER_WORDS: Record<'brand' | 'name' | 'unopened', string[]> = {
  brand: ['ブランド', 'ブランド名', 'メーカー', 'メーカー名', 'brand', 'maker', 'manufacturer'],
  name: ['フレーバー', 'フレーバー名', '名前', '商品名', '銘柄', 'flavor', 'flavour', 'name', 'product'],
  unopened: ['未開封', '未開封g', '未開封内容量', '未開封ストック', '内容量', '箱', 'ストック', 'unopened', 'stock'],
}

function normalizeHeader(cell: string): string {
  return cell.normalize('NFKC').trim().toLowerCase().replace(/[\s　_・/()（）]/g, '')
}

function findHeaderColumns(row: string[]): { brand: number; name: number; unopened: number } | null {
  const find = (words: string[]) =>
    row.findIndex((c) => words.includes(normalizeHeader(c)))
  const brand = find(HEADER_WORDS.brand)
  const name = find(HEADER_WORDS.name)
  if (brand < 0 || name < 0 || brand === name) return null
  return { brand, name, unopened: find(HEADER_WORDS.unopened) }
}

function cleanCell(cell: string): string {
  return cell.replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
}

// 3列目（未開封列）の表記を parseBulkText が読める形にそろえる。
// 数字だけなら未開封の内容量gとして扱う。
function normalizeUnopenedCell(cell: string): string {
  const s = cleanCell(cell)
  if (!s) return ''
  if (/^\d+(?:\.\d+)?$/.test(s)) return `未開封${s}g`
  return s
}

export function rowsToBulkText(rows: string[][], fileName: string): BulkFileResult {
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ''))
  if (nonEmpty.length === 0) {
    throw new Error('ファイルに読み取れる行がありませんでした。1列目にブランド、2列目にフレーバー名を入れてください。')
  }
  const header = findHeaderColumns(nonEmpty[0])
  const dataRows = header ? nonEmpty.slice(1) : nonEmpty
  const lines: string[] = []
  for (const row of dataRows) {
    let brand: string
    let name: string
    let third: string
    if (header) {
      brand = cleanCell(row[header.brand] ?? '')
      name = cleanCell(row[header.name] ?? '')
      third = header.unopened >= 0 ? normalizeUnopenedCell(row[header.unopened] ?? '') : ''
    } else {
      brand = cleanCell(row[0] ?? '')
      name = cleanCell(row[1] ?? '')
      third = normalizeUnopenedCell(row[2] ?? '')
      // 4列目以降は「未開封50g×2」のような状態表記だけ拾い、メモ等は捨てる
      if (!third) {
        const extra = row.slice(3).map(cleanCell)
          .find((c) => /未開封|開封/.test(c))
        if (extra) third = normalizeUnopenedCell(extra)
      }
    }
    if (!brand && !name) continue
    lines.push([brand, name, third].filter((c) => c !== '').join('\t'))
  }
  if (lines.length === 0) {
    throw new Error('読み取れるフレーバーがありませんでした。1列目にブランド、2列目にフレーバー名が入っているか確認してください。')
  }
  return {
    text: lines.join('\n'),
    fileName,
    rowCount: lines.length,
    skippedHeader: Boolean(header),
  }
}

// ---- Excel（.xlsx）読み取り ----
// xlsxはzip+XMLなので、ライブラリなしで最初のシートだけ読む。
// 対応: 共有文字列 / インライン文字列 / 数値 / 数式の文字列結果 / 真偽値。

interface ZipEntry {
  name: string
  method: number
  compressedSize: number
  localHeaderOffset: number
  encrypted: boolean
}

function readZipDirectory(buffer: ArrayBuffer): Map<string, ZipEntry> {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  // End of Central Directory を末尾から探す
  let eocd = -1
  const minPos = Math.max(0, bytes.length - 22 - 65536)
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Excelファイルとして読み取れませんでした。ファイルが壊れていないか確認してください。')
  const entryCount = view.getUint16(eocd + 10, true)
  let pos = view.getUint32(eocd + 16, true)
  const entries = new Map<string, ZipEntry>()
  const decoder = new TextDecoder('utf-8')
  for (let n = 0; n < entryCount && pos + 46 <= bytes.length; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break
    const flags = view.getUint16(pos + 8, true)
    const method = view.getUint16(pos + 10, true)
    let compressedSize = view.getUint32(pos + 20, true)
    const nameLen = view.getUint16(pos + 28, true)
    const extraLen = view.getUint16(pos + 30, true)
    const commentLen = view.getUint16(pos + 32, true)
    let localHeaderOffset = view.getUint32(pos + 42, true)
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen))
    // zip64: サイズやオフセットが 0xFFFFFFFF のときは拡張フィールドから読む
    if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      let extraPos = pos + 46 + nameLen
      const extraEnd = extraPos + extraLen
      while (extraPos + 4 <= extraEnd) {
        const tag = view.getUint16(extraPos, true)
        const size = view.getUint16(extraPos + 2, true)
        if (tag === 0x0001) {
          let p = extraPos + 4
          const read64 = () => {
            const v = Number(view.getBigUint64(p, true)); p += 8; return v
          }
          if (view.getUint32(pos + 24, true) === 0xffffffff) read64() // uncompressed
          if (compressedSize === 0xffffffff) compressedSize = read64()
          if (localHeaderOffset === 0xffffffff) localHeaderOffset = read64()
          break
        }
        extraPos += 4 + size
      }
    }
    entries.set(name, {
      name, method, compressedSize, localHeaderOffset,
      encrypted: (flags & 1) !== 0,
    })
    pos += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function extractZipEntry(buffer: ArrayBuffer, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.encrypted) {
    throw new Error('パスワード付きのExcelファイルは読み取れません。パスワードを外して保存し直してください。')
  }
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const pos = entry.localHeaderOffset
  if (pos + 30 > bytes.length || view.getUint32(pos, true) !== 0x04034b50) {
    throw new Error('Excelファイルとして読み取れませんでした。ファイルが壊れていないか確認してください。')
  }
  const nameLen = view.getUint16(pos + 26, true)
  const extraLen = view.getUint16(pos + 28, true)
  const dataStart = pos + 30 + nameLen + extraLen
  const compressed = bytes.subarray(dataStart, dataStart + entry.compressedSize)
  if (entry.method === 0) return compressed.slice()
  if (entry.method !== 8) {
    throw new Error('このExcelファイルの圧縮形式に対応していません。CSVで保存し直してください。')
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('このブラウザではExcelファイルを直接読めません。CSVで保存し直して取り込んでください。')
  }
  try {
    const stream = new Blob([compressed as BlobPart]).stream()
      .pipeThrough(new DecompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    throw new Error('Excelファイルの展開に失敗しました。ファイルが壊れていないか確認してください。')
  }
}

function decodeXml(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes)
}

function unescapeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

// <si> や <is> の中から表示テキストだけを取り出す（ふりがな rPh は除く）
function richText(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '')
  const parts: string[] = []
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(withoutPhonetic)) !== null) parts.push(unescapeXml(m[1]))
  return parts.join('')
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = []
  const re = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) out.push(richText(m[1]))
  return out
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`))
  return m ? unescapeXml(m[1]) : null
}

// workbook.xml の最初のシート（表示されているもの優先）のパスを解決する
function firstSheetPath(workbookXml: string, relsXml: string | null): string {
  const sheets: { rid: string | null; hidden: boolean }[] = []
  const re = /<sheet\b[^>]*>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(workbookXml)) !== null) {
    sheets.push({
      rid: attr(m[0], 'r:id') ?? attr(m[0], 'id'),
      hidden: /state="(?:hidden|veryHidden)"/.test(m[0]),
    })
  }
  const target = sheets.find((s) => !s.hidden) ?? sheets[0]
  if (target?.rid && relsXml) {
    const relRe = /<Relationship\b[^>]*>/g
    while ((m = relRe.exec(relsXml)) !== null) {
      if (attr(m[0], 'Id') === target.rid) {
        const t = (attr(m[0], 'Target') ?? '').replace(/^\//, '')
        return t.startsWith('xl/') ? t : `xl/${t.replace(/^\.\//, '')}`
      }
    }
  }
  return 'xl/worksheets/sheet1.xml'
}

function columnIndex(cellRef: string): number {
  const letters = cellRef.match(/^[A-Z]+/i)?.[0] ?? ''
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function formatNumber(raw: string): string {
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  if (Number.isInteger(n)) return String(n)
  // 50.0 のような表記や浮動小数点の誤差を整える
  return String(Math.round(n * 1000) / 1000)
}

function parseSheetRows(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = []
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const inner = rowMatch[1] ?? ''
    const cells: string[] = []
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
    let cellMatch: RegExpExecArray | null
    let nextCol = 0
    while ((cellMatch = cellRe.exec(inner)) !== null) {
      const attrs = cellMatch[1]
      const body = cellMatch[2] ?? ''
      const ref = attr(attrs, 'r')
      const col = ref ? columnIndex(ref) : nextCol
      nextCol = col + 1
      const type = attr(attrs, 't')
      let value = ''
      if (type === 'inlineStr') {
        value = richText(body)
      } else {
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
        if (v !== undefined) {
          const raw = unescapeXml(v)
          if (type === 's') value = sharedStrings[Number(raw)] ?? ''
          else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE'
          else if (type === 'e') value = ''
          else if (type === 'str') value = raw
          else value = formatNumber(raw)
        }
      }
      while (cells.length < col) cells.push('')
      cells[col] = value
    }
    rows.push(cells)
  }
  return rows
}

export async function readXlsxRows(buffer: ArrayBuffer): Promise<string[][]> {
  const entries = readZipDirectory(buffer)
  const workbook = entries.get('xl/workbook.xml')
  if (!workbook) {
    throw new Error('Excelファイルとして読み取れませんでした。.xlsx形式で保存し直してください。')
  }
  const workbookXml = decodeXml(await extractZipEntry(buffer, workbook))
  const rels = entries.get('xl/_rels/workbook.xml.rels')
  const relsXml = rels ? decodeXml(await extractZipEntry(buffer, rels)) : null
  const sheetPath = firstSheetPath(workbookXml, relsXml)
  const sheet = entries.get(sheetPath) ?? entries.get('xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error('Excelファイルのシートが見つかりませんでした。')
  const shared = entries.get('xl/sharedStrings.xml')
  const sharedStrings = shared
    ? parseSharedStrings(decodeXml(await extractZipEntry(buffer, shared)))
    : []
  const rows = parseSheetRows(decodeXml(await extractZipEntry(buffer, sheet)), sharedStrings)
  if (rows.every((r) => r.every((c) => c.trim() === ''))) {
    throw new Error('最初のシートに読み取れる行がありませんでした。1枚目のシートにフレーバー一覧を入れてください。')
  }
  return rows
}
