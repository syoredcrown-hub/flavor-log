// フレーバー検索の日本語対応。
// 英語名のまま表示し、検索だけカタカナ・ひらがな・通称でも当たるようにする。
// 辞書引きのみで判定するので、カタログ全件（約3,300件）でも速度は落ちない。

// 検索用の正規化: 全角/半角（NFKC）、ひらがな→カタカナ、小書き→大書き、
// 長音・記号・空白の除去、小文字化。
const SMALL_KANA: Record<string, string> = {
ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ',
ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ッ: 'ツ', ヮ: 'ワ',
ヵ: 'カ', ヶ: 'ケ', ヰ: 'イ', ヱ: 'エ', ヂ: 'ジ', ヅ: 'ズ',
}

export function normalizeSearch(s: string): string {
return s
.normalize('NFKC')
.toLowerCase()
.replace(/[ぁ-ん]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
.replace(/[ァィゥェォャュョッヮヵヶヰヱヂヅ]/g, (c) => SMALL_KANA[c]?? c)
.replace(/[\s\-_・･.。!！?？'’"“”()（）[\]+＋/／&＆:：;；,、~〜ー―‐-]/g, '')
}

// ---- ブランドのカタカナ読み・通称辞書 ----
// キーは英語ブランド名の正規化形。カタログ75ブランド＋在庫にありそうな別表記。
// 読みは部分一致で判定するので「ファーヘル」でも「アルファーヘル」に当たる。
const BRAND_READINGS: Record<string, string[]> = {
abukhaliq: ['アブハリク', 'アブカリク'],
adalya: ['アダリヤ', 'アダリア'],
afzal: ['アフザル'],
alamasi: ['アルアマシ', 'アラマシ', 'アマシ'],
alfakher: ['アルファーヘル', 'ファーヘル', 'アルファヘル', 'ファヘル'],
alsafwa: ['アルサフワ', 'サフワ'],
alwaha: ['アルワーハ', 'ワーハ', 'アルワハ', 'ワハ'],
alfakhamah: ['アルファカマ', 'ファカマ', 'アルファハマ'],
alrayan: ['アルラヤン', 'ラヤン'],
alwazir: ['アルワジール', 'ワジール'],
azure: ['アジュール', 'アズール'],
balli: ['バリ', 'バッリ'],
bangbang: ['バンバン'],
blackburn: ['ブラックバーン'],
bonche: ['ボンチェ', 'ボンシェ'],
bsシーシャ: ['ビーエスシーシャ'],
buta: ['ブータ', 'ブタ'],
crescents: ['クレッセンツ', 'クレスセンツ', 'クレセント'],
daim: ['ダイム'],
dani: ['ダニ'],
darkside: ['ダークサイド'],
debaj: ['デバジ', 'デバージ'],
decloud: ['デクラウド', 'ディクラウド'],
deus: ['デウス'],
dogma: ['ドグマ'],
doobacco: ['ドゥバッコ', 'ドバコ', 'ドゥバコ', 'ドゥーバッコ'],
dozaj: ['ドザジ', 'ドザージ'],
element: ['エレメント'],
eternalsmoke: ['エターナルスモーク'],
frutas: ['フルタス'],
fumari: ['フマリ'],
gixom: ['ギクソム', 'ジクソム'],
goldenlayalina: ['ゴールデンラヤリーナ', 'ラヤリーナ', 'ゴールデンラヤライン', 'ラヤライン', 'ラヤリーナヤライール', 'ヤライール'],
goldenlayaline: ['ゴールデンラヤリーナ', 'ラヤリーナ', 'ゴールデンラヤライン', 'ラヤライン'],
hookafina: ['フーカフィナ', 'フカフィーナ'],
jent: ['ジェント'],
jibiar: ['ジビアール', 'ジビアル'],
khaleej: ['ハリージ', 'カリージュ', 'カレージ'],
kismet: ['キスメット', 'キズメット'],
kraken: ['クラーケン', 'クラケン'],
layalinayalayl: ['ラヤリーナヤライール', 'ラヤリーナ', 'ヤライール', 'ゴールデンラヤリーナ', 'ゴールデンラヤライン', 'ラヤライン'],
lirra: ['リラ'],
malaki: ['マラキ'],
mazaya: ['マザヤ', 'マザーヤ'],
mezza: ['メッザ', 'メザ'],
mixto: ['ミクスト'],
motto: ['モット'],
musthave: ['マストハブ', 'マストハヴ', 'マスハブ'],
nakhla: ['ナフラ', 'ナハラ'],
nash: ['ナッシュ'],
nirvana: ['ニルヴァーナ', 'ニルバーナ'],
overdozz: ['オーバードーズ', 'オーバードッズ'],
panorama: ['パノラマ'],
puretobacco: ['ピュアタバコ'],
revoshi: ['レボシ', 'レヴォシ'],
romman: ['ロマン', 'ロンマン'],
royal: ['ロイヤル'],
royalsmokin: ['ロイヤルスモーキン', 'ロイヤル'],
samurai: ['サムライ'],
sebero: ['セベロ'],
serbetli: ['セルベトリ', 'シェルベトリ', 'シェルベットリ'],
shishakartel: ['シーシャカルテル', 'カルテル'],
smyrna: ['スミルナ', 'イズミル'],
socialsmoke: ['ソーシャルスモーク'],
starsmokers: ['スタースモーカーズ'],
starbuzz: ['スターバズ'],
starbuzzvintage: ['スターバズヴィンテージ', 'ヴィンテージ'],
starline: ['スターライン'],
tangiers: ['タンジールス', 'タンジール'],
ticktock: ['チックタック', 'ティックトック'],
tokyoshisha: ['トウキョウシーシャ', 'トウキョウ'],
tombacco: ['トンバッコ', 'トンバコ'],
tombaccoblackline: ['トンバッコブラックライン', 'ブラックライン'],
trifecta: ['トライフェクタ', 'トリフェクタ'],
troy: ['トロイ'],
tumbaki: ['トゥンバキ', 'トゥンバク'],
zumerret: ['ズメレット', 'ズメレト'],
zomo: ['ゾモ'],
オリエントシーシャ: ['オリエント'],
旬shun: ['シュン'],
shun: ['シュン'],
}

// ブランドの別表記。カタログの正式表記（canonical）と、
// shishadex等の旧表記・通称（aliases）を相互に検索・照合できるようにする。
const BRAND_ALIAS_GROUPS: { canonical: string; aliases: string[] }[] = [
{ canonical: 'Golden Layalina', aliases: ['Layalina Ya Layl', 'Golden Layaline'] },
]

// ブランド名から、同じブランドの別表記（正規化済み）を返す。
// 正式表記なら旧表記を、旧表記なら正式表記と他の別表記を返す。
export function relatedBrandNames(brand: string): string[] {
const key = normalizeSearch(brand)
for (const group of BRAND_ALIAS_GROUPS) {
const names = [group.canonical, ...group.aliases]
if (names.some((n) => normalizeSearch(n) === key)) {
return names.filter((n) => normalizeSearch(n) !== key).map(normalizeSearch)
}
}
return []
}

// 旧表記・通称のブランド名を正式表記に直す。正式表記そのものや
// 別表記でない場合は null。
export function canonicalBrandForAlias(brand: string): string | null {
const key = normalizeSearch(brand)
for (const group of BRAND_ALIAS_GROUPS) {
if (group.aliases.some((a) => normalizeSearch(a) === key)) return group.canonical
}
return null
}

// ---- フレーバー単語の英日対応辞書 ----
// 英語の単語（小文字）→ 日本語の読み・通称。果物・スイーツ・飲み物・スパイス等。
const WORD_READINGS: Record<string, string[]> = {
// 果物
apple: ['アップル', 'リンゴ'], apples: ['アップル', 'リンゴ'], apricot: ['アプリコット', 'アンズ'],
banana: ['バナナ'], berry: ['ベリー'], blackberry: ['ブラックベリー'],
blueberry: ['ブルーベリー'], cantaloupe: ['カンタロープ', 'メロン'],
cherry: ['チェリー', 'サクランボ'], citrus: ['シトラス', 'カンキツ'],
coconut: ['ココナッツ'], cranberry: ['クランベリー'],
cucumber: ['キュウリ', 'キューカンバー'], fig: ['イチジク', 'フィグ'],
fruit: ['フルーツ', 'クダモノ'], fruits: ['フルーツ'],
grape: ['グレープ', 'ブドウ'], grapefruit: ['グレープフルーツ'],
guava: ['グァバ', 'グアバ'], kiwi: ['キウイ'], lemon: ['レモン'],
lime: ['ライム'], lychee: ['ライチ'], mango: ['マンゴー'],
melon: ['メロン'], orange: ['オレンジ', 'ミカン'], papaya: ['パパイヤ'],
passion: ['パッション'], peach: ['ピーチ', 'モモ'],
pear: ['ペアー', 'ナシ'], pineapple: ['パイナップル'],
plum: ['プラム', 'スモモ'], pomegranate: ['ザクロ', 'ポメグラネート'],
raspberry: ['ラズベリー'], strawberry: ['ストロベリー', 'イチゴ'],
tangerine: ['タンジェリン', 'ミカン'], watermelon: ['スイカ', 'ウォーターメロン'],
yuzu: ['ユズ'], melonpan: ['メロンパン'],
// ハーブ・花・スパイス
anise: ['アニス'], basil: ['バジル'], cardamom: ['カルダモン'],
cinnamon: ['シナモン'], clove: ['クローブ'], coriander: ['コリアンダー'],
fennel: ['フェンネル'], ginger: ['ジンジャー', 'ショウガ'],
jasmine: ['ジャスミン'], lavender: ['ラベンダー'],
lemongrass: ['レモングラス'], licorice: ['リコリス', 'カンゾウ'],
mint: ['ミント'], peppermint: ['ペパーミント'],
rosemary: ['ローズマリー'], rose: ['ローズ', 'バラ'],
saffron: ['サフラン'], sakura: ['サクラ'], spearmint: ['スペアミント'],
thyme: ['タイム'], vanilla: ['バニラ'], violet: ['バイオレット', 'スミレ'],
osmanthus: ['キンモクセイ', 'オスマンサス'], hibiscus: ['ハイビスカス'],
// スイーツ・乳製品・ナッツ
almond: ['アーモンド'], azuki: ['アズキ'], biscuit: ['ビスケット'],
brownie: ['ブラウニー'], butter: ['バター'], cacao: ['カカオ'],
cake: ['ケーキ'], candy: ['キャンディ', 'アメ'], caramel: ['キャラメル'],
cheese: ['チーズ'], cheesecake: ['チーズケーキ'],
chocolate: ['チョコレート', 'チョコ'], cookie: ['クッキー'],
cream: ['クリーム'], custard: ['カスタード'], donut: ['ドーナツ'],
gum: ['ガム'], hazelnut: ['ヘーゼルナッツ'], honey: ['ハニー', 'ハチミツ'],
jelly: ['ゼリー'], kinako: ['キナコ'], maple: ['メープル'],
marshmallow: ['マシュマロ'], marron: ['マロン', 'クリ'],
milk: ['ミルク', 'ギュウニュウ'], muffin: ['マフィン'],
pancake: ['パンケーキ'], peanut: ['ピーナッツ'],
pie: ['パイ'], pistachio: ['ピスタチオ'], popcorn: ['ポップコーン'],
pudding: ['プリン'], sesame: ['ゴマ', 'セサミ'], sugar: ['シュガー', 'サトウ'],
tart: ['タルト'], tiramisu: ['ティラミス'], waffle: ['ワッフル'],
walnut: ['クルミ', 'ウォルナット'], yogurt: ['ヨーグルト'],
yoghurt: ['ヨーグルト'], chestnut: ['クリ', 'チェスナット'],
// 飲み物・お茶
beer: ['ビール'], champagne: ['シャンパン'], chai: ['チャイ'],
coffee: ['コーヒー'], cola: ['コーラ'], energy: ['エナジー'],
earl: ['アール'], grey: ['グレイ', 'グレ'], gray: ['グレイ', 'グレ'],
hojicha: ['ホウジチャ'], latte: ['ラテ'], lemonade: ['レモネード'],
matcha: ['マッチャ'], mojito: ['モヒート'], soda: ['ソーダ'],
tea: ['ティー', 'チャ', 'コウチャ'], wine: ['ワイン'],
// その他よくある語
beach: ['ビーチ', 'ウミ'], black: ['ブラック', 'クロ'],
blue: ['ブルー', 'アオ'], cedar: ['シダー', 'スギ'],
chili: ['チリ', 'トウガラシ'], cool: ['クール'], curry: ['カレー'],
double: ['ダブル'], dream: ['ドリーム', 'ユメ'], fire: ['ファイア', 'ヒ'],
forest: ['フォレスト', 'モリ'], fresh: ['フレッシュ'],
golden: ['ゴールデン', 'キン'], green: ['グリーン', 'ミドリ'],
ice: ['アイス', 'コオリ'], king: ['キング'], love: ['ラブ', 'アイ'],
masala: ['マサラ'], night: ['ナイト', 'ヨル'], pan: ['パン'],
pepper: ['ペッパー', 'コショウ'], pine: ['パイン', 'マツ'],
pink: ['ピンク'], queen: ['クイーン'], red: ['レッド', 'アカ'],
royal: ['ロイヤル'], salt: ['ソルト', 'シオ'], salty: ['ソルティ'],
silver: ['シルバー', 'ギン'], smoke: ['スモーク', 'ケムリ'],
snow: ['スノー', 'ユキ'], sour: ['サワー', 'スッパイ'],
summer: ['サマー', 'ナツ'], sweet: ['スイート', 'アマイ'],
tobacco: ['タバコ'], tropical: ['トロピカル'], two: ['ツー', 'ダブル'],
white: ['ホワイト', 'シロ'], winter: ['ウィンター', 'フユ'],
wood: ['ウッド', 'キ'], cactus: ['カクタス', 'サボテン'],
pumpkin: ['パンプキン', 'カボチャ'], tomato: ['トマト'],
carrot: ['ニンジン', 'キャロット'], rice: ['ライス', 'コメ'],
bread: ['ブレッド', 'パン'], corn: ['コーン', 'トウモロコシ'],
potato: ['ポテト', 'イモ'], kashmir: ['カシミール'],
ambrosia: ['アンブロシア'], supernova: ['スーパーノヴァ'],
grenadine: ['グレナデン', 'グレナダ'], granada: ['グラナダ'],
casis: ['カシス'], cassis: ['カシス'], bergamot: ['ベルガモット'],
juniper: ['ジュニパー'], shake: ['シェイク'], cane: ['ケイン'],
bomb: ['ボム'], shell: ['シェル'], frozen: ['フローズン'],
cider: ['サイダー'], musk: ['ムスク'], whitepeach: ['シロモモ'],
}

// フレーズの通称・略称。正規化した名前にキーが含まれれば読みを追加する。
// 例: Two Apples は「ダブルアップル」「ダブアポ」でも探せる。
const PHRASE_ALIASES: [string, string[]][] = [
['twoapple', ['ダブルアップル', 'ダブアポ', 'ツーアップル']],
['doubleapple', ['ダブルアップル', 'ダブアポ', 'ツーアップル']],
['canemint', ['ケインミント', 'ケイン']],
['peppermintshake', ['ペパーミントシェイク']],
['gummint', ['ガムミント']],
['icemint', ['アイスミント']],
['lemonmint', ['レモンミント']],
['whitepeach', ['シロモモ', 'ホワイトピーチ']],
['honeymilk', ['ハニーミルク', 'ハチミツミルク']],
]

// 日本語の読み → 英語単語 の逆引き（複合クエリの分割用）
const READING_TO_WORDS = new Map<string, string[]>()
for (const [word, readings] of Object.entries(WORD_READINGS)) {
for (const r of readings) {
const key = normalizeSearch(r)
const list = READING_TO_WORDS.get(key)?? []
list.push(word)
READING_TO_WORDS.set(key, list)
}
}
const READINGS_BY_LENGTH = [...READING_TO_WORDS.keys()].sort((a, b) => b.length - a.length)

const BRAND_READINGS_NORM = new Map(Object.entries(BRAND_READINGS).map(([k, v]) => [normalizeSearch(k), v.map(normalizeSearch)]))
const brandReadingsCache = new Map<string, string[]>()
export function brandReadings(brand: string): string[] {
const key = normalizeSearch(brand)
let hit = brandReadingsCache.get(key)
if (!hit) {
hit = BRAND_READINGS_NORM.get(key) ?? []
brandReadingsCache.set(key, hit)
}
return hit
}

// フレーバー名を単語ごとに日本語読みへ置き換えたキー群を作る。
// 例: "Lemon Mint" → ["レモンミント", "レモン", "ミント"]
function nameReadingKeys(name: string): string[] {
const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
// 数字だけの単語（Love 66 の 66 等）はそのまま読みとして扱う
const perWord = words.map((w) =>
/^\d+$/.test(w) ? [w] : (WORD_READINGS[w]?? []).map(normalizeSearch))
const keys = new Set<string>()
for (const list of perWord) for (const r of list) keys.add(r)
// 全単語に読みがある場合は連結形も（レモンミント のような複合入力用）
if (words.length > 1 && perWord.every((l) => l.length > 0)) {
let combos = ['']
for (const list of perWord) {
combos = combos.flatMap((c) => list.map((r) => c + r)).slice(0, 16)
}
for (const c of combos) keys.add(c)
}
return [...keys]
}

interface SearchKeys { english: string[]; japanese: string[]}
const keysCache = new Map<string, SearchKeys>()

function searchKeys(brand: string, name: string): SearchKeys {
const cacheKey = `${brand}\n${name}`
let hit = keysCache.get(cacheKey)
if (hit) return hit
const english = [normalizeSearch(name), normalizeSearch(`${brand} ${name}`), normalizeSearch(brand)]
// ブランドの別表記（Layalina Ya Layl ⇔ Golden Layalina）でも当たるようにする
for (const alias of relatedBrandNames(brand)) {
english.push(alias, alias + normalizeSearch(name))
}
const japanese = new Set<string>()
for (const r of brandReadings(brand)) {
japanese.add(r)
for (const nk of nameReadingKeys(name)) japanese.add(r + nk)
}
for (const nk of nameReadingKeys(name)) japanese.add(nk)
const normName = normalizeSearch(name)
for (const [phrase, readings] of PHRASE_ALIASES) {
if (!normName.includes(phrase)) continue
for (const r of readings) {
japanese.add(normalizeSearch(r))
for (const br of brandReadings(brand)) japanese.add(br + normalizeSearch(r))
}
}
// 日本語名そのもの（旬 SHUN 等）もキーにする
japanese.add(normalizeSearch(name))
japanese.add(normalizeSearch(brand))
hit = { english, japanese: [...japanese].filter(Boolean)}
keysCache.set(cacheKey, hit)
return hit
}

// 複合クエリ（例: ミントレモン）を辞書の読みで分割できたら、各要素が
// 対象の単語読みに含まれるかで判定する。末尾は部分入力でもよい。
const segmentCache = new Map<string, string[] | null>()
function compoundMatch(q: string, brand: string, name: string): boolean {
const cached = segmentCache.get(q)
if (cached !== undefined) {
if (!cached) return false
return compoundSegmentsMatch(cached, brand, name)
}
const segments: string[] = []
let rest = q
while (rest.length > 0) {
const found = READINGS_BY_LENGTH.find((r) => rest.startsWith(r))
if (found) {
segments.push(found)
rest = rest.slice(found.length)
continue
}
// 末尾の部分入力（例: レモンミン の「ミン」）
const partial = READINGS_BY_LENGTH.find((r) => r.startsWith(rest) && rest.length >= 2)
if (partial && segments.length > 0) {
segments.push(partial)
rest = ''
continue
}
segmentCache.set(q, null)
return false
}
if (segments.length < 2) { segmentCache.set(q, null); return false }
segmentCache.set(q, segments)
return compoundSegmentsMatch(segments, brand, name)
}

function compoundSegmentsMatch(segments: string[], brand: string, name: string): boolean {
const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const wordReadings = words.flatMap((w) => (WORD_READINGS[w]?? []).map(normalizeSearch))
const brandKeys = brandReadings(brand)
return segments.every((seg) =>
wordReadings.some((r) => r.includes(seg) || seg.includes(r)) ||
brandKeys.some((r) => r.includes(seg)))
}

// 一致の強さ。小さいほど上位。Infinity は不一致。
// 英語の前方一致 > 英語の部分一致 > 日本語の前方一致 > 日本語の部分一致 > 複合一致
export function flavorSearchRank(query: string, brand: string, name: string): number {
const q = normalizeSearch(query)
if (!q) return 0
const { english, japanese} = searchKeys(brand, name)
if (english.some((k) => k.startsWith(q))) return 0
if (english.some((k) => k.includes(q))) return 1
if (japanese.some((k) => k.startsWith(q))) return 2
if (japanese.some((k) => k.includes(q))) return 3
if (compoundMatch(q, brand, name)) return 4
return Infinity
}

export function matchesFlavorQuery(query: string, brand: string, name: string): boolean {
return flavorSearchRank(query, brand, name)!== Infinity
}

// ブランド単体の一致（登録フォームのブランド候補用）
export function brandSearchRank(query: string, brand: string): number {
const q = normalizeSearch(query)
if (!q) return 0
const english = normalizeSearch(brand)
const aliases = relatedBrandNames(brand)
if (english.startsWith(q) || aliases.some((a) => a === q)) return 0
if (english.includes(q) || aliases.some((a) => a.startsWith(q) || a.includes(q))) return 1
const readings = brandReadings(brand)
if (readings.some((r) => r.startsWith(q))) return 2
if (readings.some((r) => r.includes(q))) return 3
return Infinity
}

export const SEARCH_DICT_STATS = {
brands: Object.keys(BRAND_READINGS).length,
words: Object.keys(WORD_READINGS).length,
}
