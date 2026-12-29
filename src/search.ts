// フレーバー検索の日本語対応。
// 英語名のまま表示し、検索だけカタカナ・ひらがな・通称でも当たるようにする。
// 辞書引きのみで判定するので、カタログ全件（約3,900件）でも速度は落ちない。

// 検索用の正規化: 全角/半角（NFKC）、ひらがな→カタカナ、小書き→大書き、
// 長音・記号・空白の除去、小文字化。
const SMALL_KANA: Record<string, string> = {
ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ',
ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ッ: 'ツ', ヮ: 'ワ',
ヵ: 'カ', ヶ: 'ケ', ヰ: 'イ', ヱ: 'エ', ヂ: 'ジ', ヅ: 'ズ',
}

// カタログ検索では同じ検索語・ブランド名・フレーバー名を何千回も
// 正規化するため、短い文字列だけ結果を覚えておく。
const normalizeSearchCache = new Map<string, string>()

export function normalizeSearch(s: string): string {
const cacheable = s.length <= 64
if (cacheable) {
const cached = normalizeSearchCache.get(s)
if (cached !== undefined) return cached
}
const normalized = s
.normalize('NFKC')
.toLowerCase()
.replace(/[ぁ-ん]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
.replace(/[ァィゥェォャュョッヮヵヶヰヱヂヅ]/g, (c) => SMALL_KANA[c]?? c)
.replace(/[\s\-_・･.。!！?？'’"“”()（）[\]+＋/／&＆:：;；,、~〜ー―‐-]/g, '')
if (cacheable) {
if (normalizeSearchCache.size >= 8192) normalizeSearchCache.clear()
normalizeSearchCache.set(s, normalized)
}
return normalized
}

// ---- ブランドのカタカナ読み・通称辞書 ----
// キーは英語ブランド名の正規化形。カタログ88ブランド＋在庫にありそうな別表記。
// 読みは部分一致で判定するので「ファーヘル」でも「アルファーヘル」に当たる。
const BRAND_READINGS: Record<string, string[]> = {
abukhaliq: ['アブハリク', 'アブカリク'],
adalya: ['アダリヤ', 'アダリア'],
ahirushisha: ['アヒルシーシャ', 'アヒル'],
afzal: ['アフザル'],
alamasi: ['アルアマシ', 'アラマシ', 'アマシ'],
alfakher: ['アルファーヘル', 'ファーヘル', 'アルファヘル', 'ファヘル'],
alsafwa: ['アルサフワ', 'サフワ'],
alwaha: ['アルワーハ', 'ワーハ', 'アルワハ', 'ワハ'],
alfakhamah: ['アルファカマ', 'ファカマ', 'アルファハマ'],
alrayan: ['アルラヤン', 'ラヤン'],
alwazir: ['アルワジール', 'ワジール'],
azure: ['アジュール', 'アズール'],
baza: ['バザ', 'バーザ'],
balli: ['バリ', 'バッリ'],
bangbang: ['バンバン'],
blackburn: ['ブラックバーン'],
bonche: ['ボンチェ', 'ボンシェ'],
bsシーシャ: ['ビーエスシーシャ'],
buta: ['ブータ', 'ブタ'],
chaba: ['チャバ'],
chabacco: ['チャバッコ', 'チャバ'],
chillcloud: ['チルクラウド'],
cova: ['コバ'],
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
fantasiaherbal: ['ファンタジアハーバル', 'ファンタジア', 'ハーバル'],
fantasia: ['ファンタジア'],
fumari: ['フマリ'],
gixom: ['ギクソム', 'ジクソム'],
goldenlayalina: ['ゴールデンラヤリーナ', 'ラヤリーナ', 'ゴールデンラヤライン', 'ラヤライン', 'ラヤリーナヤライール', 'ヤライール'],
goldenlayaline: ['ゴールデンラヤリーナ', 'ラヤリーナ', 'ゴールデンラヤライン', 'ラヤライン'],
hookafina: ['フーカフィナ', 'フカフィーナ'],
hydroherbal: ['ハイドロハーバル', 'ハイドロ', 'ハーバル'],
hydro: ['ハイドロ'],
jent: ['ジェント'],
jibiar: ['ジビアール', 'ジビアル'],
khaleej: ['ハリージ', 'カリージュ', 'カレージ'],
kismet: ['キスメット', 'キズメット'],
korodo: ['コロド'],
kraken: ['クラーケン', 'クラケン'],
layalinayalayl: ['ラヤリーナヤライール', 'ラヤリーナ', 'ヤライール', 'ゴールデンラヤリーナ', 'ゴールデンラヤライン', 'ラヤライン'],
lirra: ['リラ'],
malaki: ['マラキ'],
mazaya: ['マザヤ', 'マザーヤ'],
mezza: ['メッザ', 'メザ'],
mixto: ['ミクスト'],
mohala: ['モハラ'],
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
sapphirecrown: ['サファイアクラウン', 'サファイヤクラウン'],
sebero: ['セベロ'],
serbetli: ['セルベトリ', 'シェルベトリ', 'シェルベットリ'],
shishakartel: ['シーシャカルテル', 'カルテル'],
smyrna: ['スミルナ', 'イズミル'],
socialsmoke: ['ソーシャルスモーク'],
soex: ['ソエックス', 'ソエクス'],
spacesmokepaste: ['スペーススモークペースト', 'スペーススモーク'],
spacesmoke: ['スペーススモーク'],
starsmokers: ['スタースモーカーズ'],
starbuzz: ['スターバズ'],
starbuzzvintage: ['スターバズヴィンテージ', 'ヴィンテージ'],
starline: ['スターライン'],
tangiers: ['タンジールス', 'タンジール'],
ticktock: ['チックタック', 'ティックトック'],
tokyoshisha: ['トウキョウシーシャ', 'トウキョウ'],
tombacco: ['トンバッコ', 'トンバコ', 'トムバッコ', 'トムバコ'],
tombaccoherbal: ['トムバッコハーバル', 'トンバッコハーバル', 'トムバッコ', 'トンバッコ', 'ハーバル'],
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
{ canonical: 'SPACE SMOKE Paste', aliases: ['SPACE SMOKE'] },
{ canonical: 'Fantasia Herbal', aliases: ['Fantasia'] },
{ canonical: 'Hydro Herbal', aliases: ['Hydro'] },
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
// Lirra等の認可銘柄でよく出る語
acai: ['アサイー', 'アカイ'], bahrain: ['バーレーン', 'バーレン'],
bubble: ['バブル'], cappuccino: ['カプチーノ'],
horchata: ['オルチャータ', 'オルチャタ'], lemoncello: ['レモンチェッロ', 'リモンチェッロ'],
maracuja: ['マラクジャ', 'パッションフルーツ'], mimosa: ['ミモザ'],
ballon: ['バロン'], crimson: ['クリムゾン'], lotus: ['ロータス', 'ハス'],
breeze: ['ブリーズ'], yellow: ['イエロー', 'キイロ'], star: ['スター', 'ホシ'],
crazy: ['クレイジー'], shot: ['ショット'], pain: ['ペイン'],
killer: ['キラー'], sours: ['サワーズ', 'サワー'], wild: ['ワイルド'],
prime: ['プライム'], chill: ['チル'], tutti: ['トゥッティ'],
frutti: ['フルッティ'], alpha: ['アルファ'], amore: ['アモーレ'],
amsterdam: ['アムステルダム'], athena: ['アテナ'], bella: ['ベッラ', 'ベラ'],
ciao: ['チャオ'], punch: ['パンチ'], big: ['ビッグ'], bang: ['バン'],
panda: ['パンダ'], mist: ['ミスト'], cappadocia: ['カッパドキア'],
crush: ['クラッシュ'], dark: ['ダーク'], escobar: ['エスコバル'],
esquire: ['エスクァイア', 'エスクワイア'], exotic: ['エキゾチック'],
time: ['タイム'], fakhfakhina: ['ファクファキーナ', 'ファフファヒーナ'],
focus: ['フォーカス'], juicy: ['ジューシー'], jungle: ['ジャングル'],
keep: ['キープ'], calm: ['カーム'], lolita: ['ロリータ'],
loop: ['ループ'], lost: ['ロスト'], lady: ['レディー', 'レディ'],
gummy: ['グミ'], bear: ['ベア', 'クマ'], romantic: ['ロマンティック'],
flower: ['フラワー', 'ハナ'], ruby: ['ルビー'], crash: ['クラッシュ'],
secret: ['シークレット'], sex: ['セックス'], sunset: ['サンセット', 'ユウヒ'],
super: ['スーパー'], troya: ['トロヤ', 'トロイ'], rabbit: ['ラビット', 'ウサギ'],
coco: ['ココ'], grapefruits: ['グレープフルーツ'],
// 直近認可銘柄でよく出る語
haskap: ['ハスカップ'], dandelion: ['ダンデライオン', 'タンポポ'],
feijoa: ['フェイジョア'], peonies: ['ピオニー', 'シャクヤク'],
peony: ['ピオニー', 'シャクヤク'], suede: ['スエード'],
tarragon: ['タラゴン'], aroma: ['アロマ'], earlgrey: ['アールグレイ'],
kola: ['コーラ'], muscat: ['マスカット'], needles: ['ニードルズ', 'マツ'],
wafer: ['ウエハース', 'ウェファー'], sambuca: ['サンブーカ'],
panther: ['パンサー'], sunkist: ['サンキスト'], dulce: ['ドルセ'],
leche: ['レチェ'], menthol: ['メンソール'], fusion: ['フュージョン'],
bilberry: ['ビルベリー'], herbal: ['ハーバル'], currant: ['カラント', 'スグリ'],
absinthe: ['アブサン'], aperol: ['アペロール'], spritz: ['スプリッツ'],
oolong: ['ウーロン'], kahlua: ['カルーア'], elderberry: ['エルダーベリー'],
lilac: ['ライラック'], wintergreen: ['ウィンターグリーン'],
blast: ['ブラスト'], cardamon: ['カルダモン'], bacon: ['ベーコン'],
smokey: ['スモーキー'], painapple: ['パイナップル'],
yoghourt: ['ヨーグルト'], broadleaf: ['ブロードリーフ'],
spring: ['スプリング', 'ハル'], lucid: ['ルシッド'], with: ['ウィズ'],
bitter: ['ビター'], crownberry: ['クラウンベリー'], eden: ['エデン'],
ekzo: ['エクゾ'], cocos: ['ココス', 'ココナッツ'], mejumi: ['メジュミ'],
mors: ['モルス'], funta: ['ファンタ'], ripe: ['ライプ'],
skittlez: ['スキットルズ'], sunny: ['サニー'], tropic: ['トロピック'],
mamba: ['マンバ'], mineral: ['ミネラル'], powder: ['パウダー'],
nuts: ['ナッツ'], brownies: ['ブラウニー'], fine: ['ファイン'],
france: ['フランス'], eighteen: ['エイティーン'], split: ['スプリット'],
cocktail: ['カクテル'], potage: ['ポタージュ'], maghai: ['マガイ'],
paan: ['パーン'], sheik: ['シェイク'], sheikh: ['シェイク'],
max: ['マックス'], pipe: ['パイプ'], guavi: ['グァビ', 'グアビ'],
mxn: ['エムエックスエヌ'], whiteline: ['ホワイトライン'],
blackline: ['ブラックライン'], water: ['ウォーター', 'ミズ'],
waffles: ['ワッフル'],
// ノンニコチン銘柄でよく出る語
satsuma: ['サツマ', 'ミカン'], pickled: ['ピクルド', 'ウメボシ'],
potate: ['ポテト', 'サツマイモ'], noble: ['ノーブル'], bar: ['バー'],
hotcake: ['ホットケーキ'], fragrant: ['フレグラント', 'キンモクセイ'],
kosui: ['コウスイ', 'ナシ'], buntan: ['ブンタン'], kyoho: ['キョウホウ', 'ブドウ'],
edo: ['エド'], sarasa: ['サラサ'], bouquet: ['ブーケ'], kaeru: ['カエル'],
tonic: ['トニック'], sayama: ['サヤマ'], hinoki: ['ヒノキ'],
sypress: ['サイプレス', 'ヒノキ'], conpota: ['コンポタ'],
isrand: ['アイランド', 'シマ'], hiyashi: ['ヒヤシ'], ocean: ['オーシャン', 'ウミ'],
chinese: ['チャイニーズ'], cranberries: ['クランベリー'],
powdered: ['パウダー'], frosty: ['フロスティ'], melissa: ['メリッサ', 'レモンバーム'],
northern: ['ノーザン', 'キタ'], poppy: ['ポピー', 'ケシ'],
clementine: ['クレメンタイン', 'ミカン'], bonbon: ['ボンボン'],
chamomile: ['カモミール'], booster: ['ブースター'], icy: ['アイシー'],
arctic: ['アークティック'], aurora: ['オーロラ'], viper: ['バイパー'],
twist: ['ツイスト'], hurricane: ['ハリケーン'],
hydroponics: ['ハイドロポニックス'], hydropurple: ['ハイドロパープル'],
jolly: ['ジョリー'], molly: ['モリー'], deux: ['ドゥ'], qing: ['チン'],
rubus: ['ルブス'], razmataz: ['ラズマタズ'], lightning: ['ライトニング'],
avalanche: ['アバランチ'], java: ['ジャバ', 'ジャワ'], kali: ['カリ'],
drizzle: ['ドリズル'], venom: ['ベノム'], feen: ['フィーン'],
adios: ['アディオス'], dirty: ['ダーティー'], blonde: ['ブロンド'],
dragon: ['ドラゴン'], breath: ['ブレス'], incredible: ['インクレディブル'],
magic: ['マジック'], fuzzy: ['ファジー'], naval: ['ネーバル', 'オレンジ'],
purple: ['パープル', 'ムラサキ'], haze: ['ヘイズ'], surfer: ['サーファー'],
cuban: ['キューバン'], mary: ['メアリー'], jane: ['ジェーン'],
menage: ['メナージュ'], rainbow: ['レインボー', 'ニジ'], burst: ['バースト'],
screwdriver: ['スクリュードライバー'], milky: ['ミルキー'],
slurm: ['スラーム'], fuel: ['フューエル'], mangorich: ['マンゴーリッチ'],
marme: ['マルメ'], alien: ['エイリアン'], monkey: ['モンキー', 'サル'],
unicorn: ['ユニコーン'], play: ['プレイ'], after: ['アフター'],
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
// 複合クエリの分割で全読みを毎回走査しないよう、先頭文字で引けるようにする。
// 各グループ内は長い順のままなので、分割結果は従来と変わらない。
const READINGS_BY_FIRST_CHAR = new Map<string, string[]>()
for (const reading of READINGS_BY_LENGTH) {
const first = reading[0]
const list = READINGS_BY_FIRST_CHAR.get(first) ?? []
list.push(reading)
READINGS_BY_FIRST_CHAR.set(first, list)
}
const WORD_READINGS_NORM = new Map(
Object.entries(WORD_READINGS).map(([word, readings]) => [word, readings.map(normalizeSearch)]),
)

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

// ---- 英語名からのカタカナ読み自動生成 ----
// 辞書に無い在庫固有の名前（Casablanca、Istanbul Nights 等）でも
// 音声の聞き取りと照合できるよう、綴りから読みを推定する。
// 完全な発音再現ではなく、音声側のあいまい一致と組み合わせて使う前提。

const KANA_ROWS: Record<string, string[]> = {
  k: ['カ', 'キ', 'ク', 'ケ', 'コ'],
  g: ['ガ', 'ギ', 'グ', 'ゲ', 'ゴ'],
  s: ['サ', 'シ', 'ス', 'セ', 'ソ'],
  z: ['ザ', 'ジ', 'ズ', 'ゼ', 'ゾ'],
  t: ['タ', 'チ', 'ツ', 'テ', 'ト'],
  d: ['ダ', 'ヂ', 'ヅ', 'デ', 'ド'],
  n: ['ナ', 'ニ', 'ヌ', 'ネ', 'ノ'],
  h: ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'],
  b: ['バ', 'ビ', 'ブ', 'ベ', 'ボ'],
  p: ['パ', 'ピ', 'プ', 'ペ', 'ポ'],
  m: ['マ', 'ミ', 'ム', 'メ', 'モ'],
  r: ['ラ', 'リ', 'ル', 'レ', 'ロ'],
  l: ['ラ', 'リ', 'ル', 'レ', 'ロ'],
  f: ['ファ', 'フィ', 'フ', 'フェ', 'フォ'],
  v: ['ヴァ', 'ヴィ', 'ヴ', 'ヴェ', 'ヴォ'],
  j: ['ジャ', 'ジ', 'ジュ', 'ジェ', 'ジョ'],
  y: ['ヤ', 'イ', 'ユ', 'イェ', 'ヨ'],
  w: ['ワ', 'ウィ', 'ウ', 'ウェ', 'ウォ'],
  ch: ['チャ', 'チ', 'チュ', 'チェ', 'チョ'],
  sh: ['シャ', 'シ', 'シュ', 'シェ', 'ショ'],
  th: ['サ', 'シ', 'ス', 'セ', 'ソ'],
}
const VOWEL_INDEX: Record<string, number> = { a: 0, i: 1, u: 2, e: 3, o: 4 }
const VOWEL_KANA = ['ア', 'イ', 'ウ', 'エ', 'オ']
const LONG_VOWEL_KANA: Record<string, string> = {
  a: 'エイ', i: 'アイ', u: 'ユー', e: 'イー', o: 'オウ',
}
// 子音で終わる・子音が続くときの仮名
const CODA_KANA: Record<string, string> = {
  b: 'ブ', c: 'ク', d: 'ド', f: 'フ', g: 'グ', h: '', j: 'ジ',
  k: 'ク', l: 'ル', m: 'ム', n: 'ン', p: 'プ', q: 'ク', r: 'ル',
  s: 'ス', t: 'ト', v: 'ヴ', w: 'ウ', x: 'クス', y: 'イ', z: 'ズ',
  ch: 'チ', sh: 'シュ', th: 'ス', ng: 'ング',
}

function kanaFor(consonant: string, vowel: string, longVowel = false): string {
  const row = KANA_ROWS[consonant]
  if (!row) return ''
  if (longVowel) {
    // shake→シェイ、lime→ライ、home→ホウ のような長母音
    if (vowel === 'a') return row[3] + 'イ'
    if (vowel === 'i') return row[0] + 'イ'
    if (vowel === 'o') return row[4] + 'ウ'
    if (vowel === 'e') return row[1] + 'ー'
    return row[2] + 'ー'
  }
  return row[VOWEL_INDEX[vowel]]
}

function transliterateWord(rawWord: string): string {
  let word = rawWord.toLowerCase().replace(/'/g, '')
  if (!word) return ''
  if (word === 'the') return 'ザ'
  if (word === 'of') return 'オブ'
  if (word === 'and') return 'アンド'

  let suffix = ''
  // 語尾の定型を先に処理する
  const endings: [RegExp, string][] = [
    [/tion$/, 'ション'], [/sion$/, 'ジョン'], [/cian$/, 'シャン'],
    [/ture$/, 'チャー'], [/ous$/, 'アス'], [/eigh$/, 'エイ'],
    [/ough$/, 'オー'], [/augh$/, 'オー'],
  ]
  for (const [pattern, kana] of endings) {
    if (pattern.test(word)) {
      word = word.replace(pattern, '')
      suffix = kana
      break
    }
  }

  // apple / double のような子音＋le は「ル」で終わる
  let leEnding = false
  if (/[^aeiou]le$/.test(word) && word.length > 3) {
    word = word.slice(0, -2)
    leEnding = true
  }

  // 語尾の黙字 e（shake、name 等）。直前の母音は長めに読む
  let silentE = false
  if (!leEnding && /[^aeiou]e$/.test(word) && word.length > 3 &&
      !/(ee|ye|oe)$/.test(word)) {
    word = word.slice(0, -1)
    silentE = true
  }
  // pepper / cedar のような語尾 er・or・ar は「アー」
  let erEnding = false
  if (!suffix && /(er|or|ar)$/.test(word) && word.length > 3) {
    word = word.slice(0, -2)
    erEnding = true
  }

  word = word
    .replace(/^kn/, 'n')
    .replace(/^gn/, 'n')
    .replace(/^wr/, 'r')
    .replace(/sch/g, 'sh')
    .replace(/sc(?=[eiy])/g, 's')
    .replace(/tch/g, 'ch')
    .replace(/dge/g, 'j')
    .replace(/ck/g, 'k')
    .replace(/ph/g, 'f')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')

  let out = ''
  let i = 0
  const isVowel = (ch: string | undefined) => ch != null && ch in VOWEL_INDEX
  while (i < word.length) {
    const rest = word.slice(i)
    const ch = word[i]

    // 母音の組み合わせ
    const vowelCombos: [string, string][] = [
      ['eau', 'オー'], ['igh', 'アイ'], ['ai', 'アイ'], ['ay', 'アイ'],
      ['ei', 'エイ'], ['ey', 'エイ'], ['oi', 'オイ'], ['oy', 'オイ'],
      ['au', 'オー'], ['aw', 'オー'], ['ou', 'アウ'], ['ow', 'アウ'],
      ['oo', 'ウー'], ['ee', 'イー'], ['ea', 'イー'], ['oa', 'オー'],
      ['ue', 'ウー'], ['ui', 'ウー'], ['ia', 'イア'], ['io', 'イオ'],
      ['iu', 'イウ'], ['ua', 'ウア'],
    ]
    const combo = vowelCombos.find(([spelling]) => rest.startsWith(spelling))
    if (combo && isVowel(ch)) {
      out += combo[1]
      i += combo[0].length
      continue
    }
    if (isVowel(ch)) {
      const isLastVowel = silentE && !/[aeiou]/.test(word.slice(i + 1))
      out += isLastVowel ? LONG_VOWEL_KANA[ch] : VOWEL_KANA[VOWEL_INDEX[ch]]
      i += 1
      continue
    }

    // 語尾の ts / ds / mb はまとめて読む（nights→ナイツ、bomb→ボム）
    if ((rest.startsWith('ts') || rest.startsWith('ds')) && !isVowel(word[i + 2])) {
      out += rest.startsWith('ts') ? 'ツ' : 'ズ'
      i += 2
      continue
    }
    if (rest.startsWith('mb') && i + 2 === word.length) {
      out += 'ム'
      i += 2
      continue
    }

    // 子音の組み合わせ
    let consonant = ch
    let consumed = 1
    if (rest.startsWith('ch') || rest.startsWith('sh') || rest.startsWith('th')) {
      consonant = rest.slice(0, 2)
      consumed = 2
    } else if (rest.startsWith('wh')) {
      consonant = 'w'
      consumed = 2
    } else if (rest.startsWith('ng') && !isVowel(word[i + 2])) {
      out += CODA_KANA.ng
      i += 2
      continue
    }
    if (consonant === 'c') {
      consonant = isVowel(word[i + 1]) && 'eiy'.includes(word[i + 1]) ? 's' : 'k'
    }
    if (consonant === 'g' && isVowel(word[i + 1]) && 'ei'.includes(word[i + 1]) &&
        word.length > 4) {
      consonant = 'j'
    }

    const next = word[i + consumed]
    // night / light の igh は長母音として読む
    if (word.slice(i + consumed, i + consumed + 3) === 'igh') {
      out += kanaFor(consonant, 'i', true)
      i += consumed + 3
      continue
    }
    // 子音＋母音の組み合わせ（dreamy の rea、moon の moo 等）
    const consonantVowelCombos: Record<string, [string, string]> = {
      ai: ['a', 'イ'], ay: ['a', 'イ'], ei: ['e', 'イ'], ey: ['e', 'イ'],
      oi: ['o', 'イ'], oy: ['o', 'イ'], au: ['o', 'ー'], aw: ['o', 'ー'],
      ou: ['a', 'ウ'], ow: ['a', 'ウ'], oo: ['u', 'ー'], ee: ['i', 'ー'],
      ea: ['i', 'ー'], oa: ['o', 'ー'], ue: ['u', 'ー'], ui: ['u', 'ー'],
      ia: ['i', 'ア'], io: ['i', 'オ'], iu: ['i', 'ウ'], ua: ['u', 'ア'],
    }
    const nextTwo = word.slice(i + consumed, i + consumed + 2)
    const consonantCombo = nextTwo === 'ie'
      ? (i + consumed + 2 === word.length ? ['a', 'イ'] as [string, string] : ['i', 'ー'] as [string, string])
      : consonantVowelCombos[nextTwo]
    if (consonantCombo) {
      out += kanaFor(consonant, consonantCombo[0]) + consonantCombo[1]
      i += consumed + 2
      continue
    }
    // 同じ子音の重なり（apple の pp 等）は促音にする。ll は「ル」寄り
    if (consumed === 1 && next === ch && ch !== 'l' && ch !== 'n' && ch !== 'm') {
      out += 'ッ'
      i += 1
      continue
    }
    if (ch === 'l' && next === 'l') {
      if (isVowel(word[i + 2])) {
        out += kanaFor('l', word[i + 2])
        i += 3
      } else {
        out += 'ル'
        i += 2
      }
      continue
    }
    if (isVowel(next)) {
      const isLastVowel = silentE && !/[aeiou]/.test(word.slice(i + consumed + 1))
      out += kanaFor(consonant, next, isLastVowel)
      i += consumed + 1
      continue
    }
    // y が母音の役割をするとき（dreamy、city 等）
    if (next === 'y' && !isVowel(word[i + consumed + 1])) {
      out += kanaFor(consonant, 'i') + 'ー'
      i += consumed + 1
      continue
    }
    // pepper / cedar の語尾は、最後の子音＋アーとして読む
    if (erEnding && i + consumed === word.length) {
      out += kanaFor(consonant, 'a') + 'ー'
      erEnding = false
      i += consumed
      continue
    }
    // velvet / secret のような語尾は促音を入れる
    if (!silentE && i + consumed === word.length && word.length >= 4 &&
        (consonant === 't' || consonant === 'k' || consonant === 'p') &&
        isVowel(word[i - 1])) {
      out += 'ッ'
    }
    out += CODA_KANA[consonant] ?? ''
    i += consumed
  }

  if (leEnding) out += 'ル'
  if (erEnding) out += 'アー'
  return out + suffix
}

// 英語のブランド名・フレーバー名からカタカナ読みを推定する。
// 数字はそのまま残す（Love 66 → ラブ66）。
export function generatedKatakanaReading(text: string): string {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => (/^\d+$/.test(word) ? word : transliterateWord(word)))
    .join('')
}

const LETTER_READINGS: Record<string, string> = {
  a: 'エー', b: 'ビー', c: 'シー', d: 'ディー', e: 'イー', f: 'エフ',
  g: 'ジー', h: 'エイチ', i: 'アイ', j: 'ジェー', k: 'ケー', l: 'エル',
  m: 'エム', n: 'エヌ', o: 'オー', p: 'ピー', q: 'キュー', r: 'アール',
  s: 'エス', t: 'ティー', u: 'ユー', v: 'ブイ', w: 'ダブリュー',
  x: 'エックス', y: 'ワイ', z: 'ゼット',
}

// 略称キー。複数単語は頭文字（Al Fakher→AF／エーエフ）、
// 1単語のブランドは先頭＋末尾（Dozaj→DJ／ディージェー）も作る。
function abbreviationKeys(text: string, includeFirstLast = false): string[] {
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean)
  if (words.length === 0) return []
  let initials = words.map((w) => w[0]).join('')
  if (words.length === 1 && includeFirstLast && words[0].length >= 4) {
    initials = words[0][0] + words[0][words[0].length - 1]
  }
  if (initials.length < 2) return []
  return [
    initials,
    normalizeSearch([...initials].map((ch) => LETTER_READINGS[ch] ?? '').join('')),
  ].filter(Boolean)
}

// 音声照合用のブランド読み。既存辞書＋自動生成＋略称。
export function voiceBrandReadings(brand: string): string[] {
  const generated = generatedKatakanaReading(brand)
  const perWord = brand
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => normalizeSearch(generatedKatakanaReading(word)))
  return [...new Set([
    ...brandReadings(brand),
    normalizeSearch(generated),
    ...perWord,
    ...abbreviationKeys(brand, true),
  ])].filter((key) => key.length >= 2)
}

// フレーバー名を単語ごとに日本語読みへ置き換えたキー群を作る。
// 例: "Lemon Mint" → ["レモンミント", "レモン", "ミント"]
const nameReadingKeysCache = new Map<string, string[]>()

function nameReadingKeys(name: string): string[] {
const cached = nameReadingKeysCache.get(name)
if (cached) return cached
const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
// 数字だけの単語（Love 66 の 66 等）はそのまま読みとして扱う
const perWord = words.map((w) =>
/^\d+$/.test(w) ? [w] : (WORD_READINGS_NORM.get(w) ?? []))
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
const result = [...keys]
nameReadingKeysCache.set(name, result)
return result
}

interface SearchKeys { english: string[]; japanese: string[]}
const keysCache = new Map<string, SearchKeys>()

function searchKeys(brand: string, name: string): SearchKeys {
const cacheKey = `${brand}\n${name}`
let hit = keysCache.get(cacheKey)
if (hit) return hit
const normName = normalizeSearch(name)
const normBrand = normalizeSearch(brand)
const readings = brandReadings(brand)
const nameKeys = nameReadingKeys(name)
const english = [normName, normBrand + normName, normBrand]
// ブランドの別表記（Layalina Ya Layl ⇔ Golden Layalina）でも当たるようにする
for (const alias of relatedBrandNames(brand)) {
english.push(alias, alias + normName)
}
const japanese = new Set<string>()
for (const r of readings) {
japanese.add(r)
for (const nk of nameKeys) japanese.add(r + nk)
}
for (const nk of nameKeys) japanese.add(nk)
for (const [phrase, phraseReadings] of PHRASE_ALIASES) {
if (!normName.includes(phrase)) continue
for (const r of phraseReadings) {
const normalized = normalizeSearch(r)
japanese.add(normalized)
for (const br of readings) japanese.add(br + normalized)
}
}
// 日本語名そのもの（旬 SHUN 等）もキーにする
japanese.add(normName)
japanese.add(normBrand)
hit = { english, japanese: [...japanese].filter(Boolean)}
keysCache.set(cacheKey, hit)
return hit
}

// 在庫固有のフレーバー名の読みキー。既存辞書の読みに、
// 綴りからの自動生成読みを単語ごとに加える。
function generatedNameReadingKeys(name: string): string[] {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  if (words.length === 0) return [normalizeSearch(name)].filter(Boolean)
  const perWord = words.map((word) => {
    if (/^\d+$/.test(word)) return [word]
    return [...new Set([
      ...(WORD_READINGS[word] ?? []).map(normalizeSearch),
      normalizeSearch(generatedKatakanaReading(word)),
    ])].filter(Boolean).slice(0, 4)
  })
  const keys = new Set<string>()
  for (const list of perWord) for (const reading of list) keys.add(reading)
  if (words.length > 1 && perWord.every((list) => list.length > 0)) {
    let combos = ['']
    for (const list of perWord) {
      combos = combos.flatMap((combo) => list.map((reading) => combo + reading)).slice(0, 32)
    }
    for (const combo of combos) keys.add(combo)
  }
  const normName = normalizeSearch(name)
  for (const [phrase, readings] of PHRASE_ALIASES) {
    if (!normName.includes(phrase)) continue
    for (const reading of readings) keys.add(normalizeSearch(reading))
  }
  keys.add(normName)
  return [...keys].filter(Boolean)
}

export interface InventoryVoiceKeyParts {
  brandKeys: string[]
  nameKeys: string[]
}

const inventoryVoiceKeyPartsCache = new Map<string, InventoryVoiceKeyParts>()
const inventoryVoiceKeysCache = new Map<string, string[]>()

// 登録済み在庫1件分の音声照合辞書を、ブランド部分とフレーバー名部分に分けて返す。
// 聞き取りの一部だけが当たる場合（ブランドが崩れてフレーバー名だけ聞き取れた等）に、
// どちらが当たったかで候補の確からしさを変えるために使う。
export function inventoryVoiceKeyParts(brand: string, name: string): InventoryVoiceKeyParts {
  const cacheKey = `${brand}\n${name}`
  const cached = inventoryVoiceKeyPartsCache.get(cacheKey)
  if (cached) return cached

  const brandKeys = [...new Set([
    normalizeSearch(brand),
    ...relatedBrandNames(brand),
    ...voiceBrandReadings(brand),
  ])].filter((key) => key.length >= 2)
  const nameKeys = [...new Set([
    ...generatedNameReadingKeys(name),
    ...abbreviationKeys(name),
  ])].filter((key) => key.length >= 2)

  const result = { brandKeys, nameKeys }
  inventoryVoiceKeyPartsCache.set(cacheKey, result)
  return result
}

// 登録済み在庫1件分の音声照合辞書。
// ブランド読み・フレーバー読み・略称と、その組み合わせを返す。
// 音声入力は在庫にあるフレーバー専用なので、カタログ全体には使わない。
export function inventoryVoiceKeys(brand: string, name: string): string[] {
  const cacheKey = `${brand}\n${name}`
  const cached = inventoryVoiceKeysCache.get(cacheKey)
  if (cached) return cached

  const { brandKeys, nameKeys } = inventoryVoiceKeyParts(brand, name)
  const keys = new Set<string>([...nameKeys, ...brandKeys])
  for (const brandKey of brandKeys) {
    for (const nameKey of nameKeys) {
      keys.add(brandKey + nameKey)
      if (keys.size >= 192) break
    }
    if (keys.size >= 192) break
  }
  const result = [...keys]
  inventoryVoiceKeysCache.set(cacheKey, result)
  return result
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
const candidates = READINGS_BY_FIRST_CHAR.get(rest[0]) ?? []
const found = candidates.find((r) => rest.startsWith(r))
if (found) {
segments.push(found)
rest = rest.slice(found.length)
continue
}
// 末尾の部分入力（例: レモンミン の「ミン」）
const partial = candidates.find((r) => r.startsWith(rest) && rest.length >= 2)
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

const compoundTargetCache = new Map<string, { wordReadings: string[]; brandKeys: string[] }>()

function compoundSegmentsMatch(segments: string[], brand: string, name: string): boolean {
const cacheKey = `${brand}\n${name}`
let target = compoundTargetCache.get(cacheKey)
if (!target) {
const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
target = {
wordReadings: words.flatMap((w) => WORD_READINGS_NORM.get(w) ?? []),
brandKeys: brandReadings(brand),
}
compoundTargetCache.set(cacheKey, target)
}
return segments.every((seg) =>
target.wordReadings.some((r) => r.includes(seg) || seg.includes(r)) ||
target.brandKeys.some((r) => r.includes(seg)))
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
// 複合一致はカタカナ読み同士の分割で判定するので、それ以外では試さない
if (/^[ァ-ヶ]+$/.test(q) && compoundMatch(q, brand, name)) return 4
return Infinity
}

export function matchesFlavorQuery(query: string, brand: string, name: string): boolean {
return flavorSearchRank(query, brand, name)!== Infinity
}

// ブランド単体の一致（登録フォームのブランド候補用）
// 一括登録のカタログ照合では同じブランドを銘柄数ぶん繰り返し判定するため、
// 検索語×ブランドの結果を覚えておく。
const brandSearchRankCache = new Map<string, number>()

export function brandSearchRank(query: string, brand: string): number {
const q = normalizeSearch(query)
if (!q) return 0
const cacheKey = `${q}\n${brand}`
const cached = brandSearchRankCache.get(cacheKey)
if (cached !== undefined) return cached
const english = normalizeSearch(brand)
const aliases = relatedBrandNames(brand)
let rank = Infinity
if (english.startsWith(q) || aliases.some((a) => a === q)) rank = 0
else if (english.includes(q) || aliases.some((a) => a.startsWith(q) || a.includes(q))) rank = 1
else {
const readings = brandReadings(brand)
if (readings.some((r) => r.startsWith(q))) rank = 2
else if (readings.some((r) => r.includes(q))) rank = 3
}
if (brandSearchRankCache.size >= 4096) brandSearchRankCache.clear()
brandSearchRankCache.set(cacheKey, rank)
return rank
}

export const SEARCH_DICT_STATS = {
brands: Object.keys(BRAND_READINGS).length,
words: Object.keys(WORD_READINGS).length,
}
