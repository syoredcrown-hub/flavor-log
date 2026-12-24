// ハガル（ボウル）のメーカー・モデル候補。
// 出典: ボウル一覧.txt（2026-12-24作成）に、海外シーシャ専門店
// （thehookahlab.com / iconhookah.com / shisha-dome.de 等）のボウルカテゴリで
// 確認したモデル名を追加（2026-12-24拡充）。さらに国内専門店
// （fru-tas.com のボウルカテゴリ129商品、shisha-marukiya.com のボウルカテゴリ）
// で流通を確認したメーカー・モデルを追加（2026-12-24国内流通分）。
// 色違い・釉薬違いはモデルとして数えない。
// モデルが分からないブランドは models を空にし、メーカー名だけで選べる。
export interface BowlMaker {
  name: string
  models: string[]
}

export const BOWL_MAKERS: BowlMaker[] = [
  {
    name: 'Oblako',
    models: [
      'Phunnel S', 'Phunnel M', 'Phunnel L', 'Mono Phunnel', 'Flow Phunnel',
      'Trio Phunnel', 'Solo Phunnel', 'Solo Classic', 'Killer', 'Stone',
      'Stone Phunnel', 'Stone Classic', 'Turkish', 'Classic', 'Tradi M',
      'Fake', '×Doosha', '×Doosha Killer', '×Hooligan', '×Bonche',
      'Egypt', 'Turk', 'Solo Killer',
    ],
  },
  {
    name: 'Alpaca',
    models: [
      'Rook', 'Rook Thick', 'Mini Rook', 'LeRook', 'Apache', 'Medium Apache',
      'LiPache', 'Predator', 'Symphony', 'Suri', 'Suri Wide', 'EGY',
      'Medium EGY', 'Bambino', 'Kilo', 'Mini Mini', 'Square', 'Syrook',
      'Huacaya',
    ],
  },
  {
    name: 'HookahJohn',
    models: [
      '80feet', '80feet ESPANA', 'RAZ', 'Trimony', 'Alien', 'Alien FlashBack',
      'Harmony', 'Retro Harmony', 'Wide Gauge Harmony', 'Ferris', 'Ferris 24',
      'Flying Saucer',
    ],
  },
  {
    name: 'Solaris',
    models: [
      'Solaris Bowl', 'Solaris Phunnel', 'Classic', 'Vortex', 'Traditional',
      'Killer', 'Adam', 'Eva', 'Isida', 'Charon', 'Jupiter', 'Mars',
      'Mercury', 'Mira', 'Phobos', 'Pluto', 'Titan', 'Vega', 'Saturn',
      'Lich', 'Moon', 'Dark Matter', 'Astro', 'Deimos', 'Prometheus',
      'Styx', 'Triton', 'Atlas', 'AEON × Solaris Nova', 'AEON × Solaris Cephei',
    ],
  },
  {
    name: 'UPG',
    models: [
      'Classic', 'Classic Mini', 'Classic Big', 'Phunnel', 'New Phunnel',
      'Glazed Small', 'Glazed Big', 'Iron Glaze', 'Terra Glaze', 'Turtle Glaze',
    ],
  },
  {
    name: 'Werkbund',
    models: [
      'Zeus', 'Evo', 'Evo Deep', 'Medieval', 'Spot Glaze', 'Egypt Gestalt',
      'Egypt Gestalt Ampir', 'Egypt Gestalt Acara', 'WT Black', 'Turkish Glaze WT',
    ],
  },
  { name: 'Voskurimsya', models: ['Mumiya', 'Ubiwashka', 'Turka', 'S-Line'] },
  {
    name: 'Telamon',
    models: [
      'Killer', 'Killer Evil', 'Funnel', 'Alien', 'Evil Screw', 'Harmony',
      'Classic', 'Classic Turkish', 'Titan', 'Screw Bolt',
    ],
  },
  {
    name: 'Alpha',
    models: [
      'Race Classic', 'Race Phunnel', 'Race Phunnel PRO', 'Turk Design',
      'Turk Design Pro', 'Wave Phunnel', 'Wave Killer', 'Killer', 'Strike',
      'Strike Killer', 'Doll', 'Rock', 'Leaf', 'Expert',
    ],
  },
  {
    name: 'Kong',
    models: [
      'Phunnel', 'Turkish', 'Turkish Boy', 'Turkish Duet', 'Godzilla',
      'Godzilla Light', 'KilZilla', 'King-Kong', 'Panda', 'Venom Edition',
      'Sub-Zero', 'Rampage', 'Reptile', 'Karnage Edition', 'Scorpion',
      'Ice', 'Bubble', 'Mummy', 'Crazy Space Phunnel', 'Razor', 'Gorilla',
      'Nuahule',
    ],
  },
  {
    name: 'Cosmo',
    models: [
      'Turkish A-Shot', 'Turkish Mummy', 'Turkish Classic', 'Turkish Combo',
      'Turkish Groot', 'Turkish Dragon', 'Turkish Predator', 'Turkish Meteora',
      'Turkish Bell', 'Turkish Bolt', 'Turkish Asia', 'Turkish Saturn',
      'Combo Phunnel', 'Phunnel Classic', 'Phunnel Groot', 'Phunnel Mummy',
      'Mixology Phunnel', 'HoReCa Killer', 'HoReCa Phunnel', 'HoReCa Dead',
      'Dead Predator', 'Dead Dragon', 'Dead Mummy', 'Future Dragon',
      'Future Predator', 'Shot', 'Shot Predator', 'Shot Mummy', 'Shot Dragon',
      'Russian', 'Russian FF', 'Arabia', 'Killer Dragon', 'Killer Mummy',
      'Killer Uroboros', 'Turkish Vintage',
    ],
  },
  {
    name: 'Japona',
    models: [
      'Turkish', 'Killer', 'Ego', 'Ego 2.0', 'JS', 'Mummy', 'Samurai',
      'Japonka', 'Butterfly', 'Amur',
    ],
  },
  {
    name: 'Kolos',
    models: [
      'Turkkilainen', 'Turkkilainen Horeca', 'Mita', 'Mita Horeca', 'Lyomista',
      'Rikule', 'Romerica', 'Romerica Horeca', 'Grown', 'Grown+',
      'Grown Horeca', 'Harunta', 'Celeste', 'X Classic', 'X Phunnel',
    ],
  },
  {
    name: 'Moon',
    models: [
      'Phunnel', 'Phunnel 2.0', 'Grand Phunnel', 'Grand', 'Grand Cap',
      'Killer', 'Killer 2.0', 'Turkish', 'Turkish 2.0', 'Kitti',
      'Kitti Killer', 'Tresha',
    ],
  },
  {
    name: 'Smokelab',
    models: [
      'Phunnel One', 'Phunnel Moon', 'Phunnel Mini', 'Evil Moon', 'Evil',
      'Evil Black', 'Evil Black Mini', 'Turkish 2.0', 'Taiga', 'Mummy',
      'Rocks', 'Martini', 'Classic v3.0', 'Alien',
    ],
  },
  {
    name: 'ST',
    models: [
      'Mommy Phunnel', 'Mommy Classic', 'Mommy Form', 'Big Boss Classic',
      'Big Boss', 'Classic', 'Classic Form', 'Killer', 'Killer Form',
      'Killer Classic', 'Killer Phunnel', 'Phunnel', 'Mummy', 'Red Phoenix',
      'Red Phoenix Big Boss', 'Red Phoenix Junior',
    ],
  },
  {
    name: 'Don',
    models: [
      'Evil', 'Cat', 'Turkish', 'Classic', 'Universal', 'Solo', 'Angry',
      'Destiny', 'Navy', 'Panda', 'Skull', 'Pirate', 'Buffalo', 'Totem',
      'Pikachu', 'Pikachu Aurum',
    ],
  },
  { name: 'Geometry', models: ['Phunnel', 'Ronin Killer', 'Dragon'] },
  {
    name: 'Mason Shishaware',
    models: [
      'Stynger', 'Stynger WASP', 'Helyx 2', 'Gravyl', 'Gravyl Plus', 'Onyx',
      'Spheryx', 'Beatyr', 'ClassyQ', 'Heatyr',
    ],
  },
  { name: 'Quasar', models: ['Raas 2', 'Petit Raas 2', 'Raas 2 Black Hole'] },
  {
    name: 'Kaloud',
    models: [
      'Samsaris Vitria', 'Samsaris Vitria II', 'Samsaris Vitria III',
      'Samsaris Kore', 'Samsaris Kore Short', 'Samsaris Kore Tall', 'Samsaris II',
    ],
  },
  // その他のブランド（モデル確認済み）
  { name: 'Bakkali', models: ['Atlantis Phunnel', 'Cornetto 4.0 Tradi'] },
  {
    name: 'Cyril',
    models: [
      'Sniper', 'Sniper 2.0', 'Thor', 'Thor XL', 'Slayer', 'Argos',
      'X Series Arya', 'X Series Hispania', 'X Series Nogrod',
      'X Series Anthoshka', 'X Series Cornetto 4.0 Phunnel',
      'X Series Cornetto 4.0 Tradi', 'X Series Atlantis Phunnel',
      'Silicone Phunnel', 'Silicone Classic Medium',
    ],
  },
  { name: 'Darkside', models: ['D-Classic', 'D-Shot', 'SHOT'] },
  { name: 'Dschinni', models: ['Phunnel Mini', 'Fireclay Brick Phunnel'] },
  {
    name: 'Fox',
    models: [
      'Turkish', 'Turk', 'Turk Mini', 'Phunnel', 'Phunnel Large', 'Killer',
      'Mummy', 'Syrian', 'Tail', 'Tail Mini', 'Barrel', 'Classic',
      'Harmony', 'Big Alien', 'Baby', 'Damasks',
    ],
  },
  { name: 'GKU', models: ['01/02', '01/04', '01/05', '01/T'] },
  {
    name: 'Harvik',
    models: ['Mummy', 'Turk', 'Tiki', 'Blast'],
  },
  {
    name: 'Hookain',
    models: [
      'Lit Lip', 'Lit Lip Large', 'Lesh Lip', 'Lil Lip', 'Luv Lip', 'Low Lip',
      'Low Load', 'The Plug', 'Popo', 'Twister', 'Arcturus', 'Magic Mushroom',
      'Shroom', 'Copa', 'Chess Tradi', 'Baba Bowl Pro',
    ],
  },
  { name: 'Hype', models: ['Barrel', 'Turkish', '×HookahPlace Turkish Dark'] },
  {
    name: 'KS Appo',
    models: ['Silko', 'Player', 'Patron', 'Tornado', 'Bro Fortuna'],
  },
  { name: "Let's Smoke", models: ['Phunnel'] },
  { name: 'Ocean', models: ['Sixty8 Phunnel'] },
  {
    name: 'Olla',
    models: [
      'Aigleucos', 'Anfora', 'Caracalla', 'Cibele', 'Crono', 'Dolce Vita',
      'Fortuna', 'Opi O', 'Opi Y', 'Pompei', 'Rania Y', 'Rania Psi',
      'Rania XXL', 'Rhea O', 'Rhea Y', 'Venere', 'Victoria',
    ],
  },
  { name: 'Sacramento', models: ['Oblivion Phunnel'] },
  {
    name: 'Tortuga',
    models: [
      'Aurora', 'Barbossa', 'Bella', 'Black Bill', 'Black Jack', 'Black Label',
      'Bomba', 'Bonni', 'Corsair', 'Davy Jones', 'Havana', 'Jolie',
      'Prihlop', 'Triana',
    ],
  },
  {
    name: 'Vintage',
    models: ['Dark Turkish', 'Dark Syria', 'Glaze Harmony', 'Clay & Glass Shot'],
  },
  { name: 'Wookah', models: ['Funnel Flow'] },
  { name: 'YKAP', models: ['Phunnel', 'Turkish', 'Classic'] },
  { name: 'Conceptic Design', models: ['3D-15', '3D-17'] },
  { name: 'Big Maks', models: ['King', 'Wave Phunnel'] },
  // 国内専門店（FRU+TAS / マルキヤ）で流通確認したブランド
  { name: 'Amotion', models: ['Dot'] },
  { name: 'ONMO', models: ['Primis'] },
  { name: 'Gusto', models: ['Turkish', 'Rook', 'Killer'] },
  {
    name: 'Kyria Bowl',
    models: [
      'Japan Limited Serial Killer Angular', 'Japan Limited Serial Killer Basic',
      'Japan Limited Mezcla', 'Japan Limited Confluo',
      'Japan Limited Phunnel 2.0', 'Japan Limited Basic 2.0',
    ],
  },
  {
    name: 'THICC Bowl',
    models: [
      'Skala Killer', 'Stena+ Phunnel', 'Stena+ Killer', 'Thicc+ Phunnel',
      'Thicc+ Killer', 'Thicc+ Scala', 'Elegance',
    ],
  },
  { name: 'DEUS', models: ['Bowl'] },
  { name: 'MAXX', models: ['Phunnel'] },
  { name: 'Mexanika Smoke', models: ['MS Killer', 'Phunnel'] },
  {
    name: 'Mit Luxury Bowl',
    models: ['Umay', 'DarkStar V2', 'SupPrime', 'Antik', 'Phunnel', 'Mitovation V2'],
  },
  {
    name: 'Forma',
    models: ['Turkish', 'Killer M', 'Antique', 'Vulcan', 'Phunnel'],
  },
  { name: 'Everest Bowl', models: [] },
  { name: '守ボウル', models: [] },
  // モデル未登録のブランド（メーカー名だけで選べる）
  { name: 'Acte', models: [] },
  { name: 'Alchimik', models: [] },
  { name: 'Amfora', models: ['Design', 'Shot', 'Scarab'] },
  { name: 'GrynBowl', models: ['Turka Mummy'] },
  { name: 'Moonrave', models: [] },
  { name: 'Panda', models: [] },
  { name: 'RS Bowls', models: [] },
  { name: 'Serp Bowl', models: ['V1', 'V2', 'V3', 'Compact', 'Edge', 'Edge Compact'] },
  { name: 'ShiCarver', models: ['Grand Theft Auto Vice City'] },
  { name: 'SkyHookah', models: [] },
  { name: 'Target', models: [] },
  { name: 'Temple of Shisha', models: [] },
  { name: "Trofimoff's", models: [] },
  { name: 'Vandenberg', models: ['V1 Phunnel', 'V3', 'V3C'] },
  {
    name: 'Vega',
    models: ['Sigma', 'Helios Turkish', 'Omicron Turkish', '×Satyr Leaf', '×Satyr Mayaki Sakhalin'],
  },
  { name: 'X Bowl', models: [] },
  // 日本系
  { name: 'Tokyo Shisha', models: ['Double Apple Bowl'] },
  { name: 'おべ工房（Kitosun）', models: [] },
  { name: 'DOZAJ', models: [] },
  { name: 'ODUMAN', models: ['Retro Hexa Phunnel'] },
]

// ハガル欄に入る表示名。モデル名にメーカー名が含まれる場合は重ねない
// （例: Solaris + Solaris Bowl → "Solaris Bowl"）
export function bowlLabel(maker: string, model?: string): string {
  if (!model) return maker
  return model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`
}
