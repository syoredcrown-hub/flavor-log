// ハガル（ボウル）のメーカー・モデル候補。
// 出典: ボウル一覧.txt（2026-12-24作成）の「ブランド・モデル例」。
// モデルが分からないブランドは models を空にし、メーカー名だけで選べる。
export interface BowlMaker {
  name: string
  models: string[]
}

export const BOWL_MAKERS: BowlMaker[] = [
  { name: 'Oblako', models: ['Phunnel S', 'Phunnel M', 'Phunnel L', 'Mono Phunnel', 'Flow Phunnel', 'Killer', 'Stone', 'Turkish', '×Doosha', '×Hooligan'] },
  { name: 'Alpaca', models: ['Rook', 'Mini Rook', 'LeRook'] },
  { name: 'HookahJohn', models: ['80feet', '80feet ESPANA'] },
  { name: 'Solaris', models: ['Solaris Bowl', 'Solaris Phunnel'] },
  { name: 'UPG', models: ['Classic', 'Classic Big', 'Phunnel', 'Glazed Small', 'Glazed Big'] },
  { name: 'Werkbund', models: ['Zeus', 'Egypt Gestalt', 'WT Black'] },
  { name: 'Voskurimsya', models: ['Mumiya'] },
  { name: 'Telamon', models: ['Killer', 'Funnel', 'Alien', 'Evil Screw', 'Harmony'] },
  { name: 'Alpha', models: ['Race Classic', 'Race Phunnel', 'Turk Design', 'Turk Design Pro', 'Wave Phunnel', 'Killer'] },
  { name: 'Kong', models: ['Phunnel', 'Turkish', 'Turkish Boy', 'Godzilla', 'King-Kong', 'Panda'] },
  { name: 'Cosmo', models: ['Turkish A-Shot', 'Turkish Mummy', 'Dead Predator'] },
  { name: 'Japona', models: ['Turkish', 'Killer', 'Ego 2.0', 'JS'] },
  { name: 'Kolos', models: ['Turkkilainen', 'Mita'] },
  { name: 'Moon', models: ['Phunnel', 'Grand Phunnel', 'Killer'] },
  { name: 'Smokelab', models: ['Phunnel One', 'Phunnel Moon', 'Phunnel Mini', 'Evil Moon', 'Turkish 2.0'] },
  { name: 'ST', models: ['Mommy Phunnel', 'Big Boss Classic'] },
  { name: 'Don', models: ['Evil', 'Cat'] },
  { name: 'Geometry', models: ['Phunnel', 'Ronin Killer'] },
  { name: 'Mason Shishaware', models: ['Stynger', 'Helyx 2'] },
  { name: 'Quasar', models: ['Raas 2', 'Petit Raas 2'] },
  { name: 'Kaloud', models: ['Samsaris Vitria', 'Samsaris Kore'] },
  // モデル未登録のブランド（メーカー名だけで選べる）
  { name: 'Acte', models: [] },
  { name: 'Alchimik', models: [] },
  { name: 'Amfora', models: [] },
  { name: 'Bakkali', models: [] },
  { name: 'Cyril', models: [] },
  { name: 'Dschinni', models: [] },
  { name: 'Fox', models: [] },
  { name: 'GrynBowl', models: [] },
  { name: 'Harvik', models: [] },
  { name: 'Hookain', models: [] },
  { name: 'Hype', models: [] },
  { name: 'KS Appo', models: [] },
  { name: "Let's Smoke", models: [] },
  { name: 'Moonrave', models: [] },
  { name: 'Ocean', models: [] },
  { name: 'Olla', models: [] },
  { name: 'Panda', models: [] },
  { name: 'RS Bowls', models: [] },
  { name: 'Serp', models: [] },
  { name: 'ShiCarver', models: [] },
  { name: 'SkyHookah', models: [] },
  { name: 'Target', models: [] },
  { name: 'Temple of Shisha', models: [] },
  { name: 'Tortuga', models: [] },
  { name: "Trofimoff's", models: [] },
  { name: 'Vandenberg', models: [] },
  { name: 'Vega', models: [] },
  { name: 'Vintage', models: [] },
  { name: 'X Bowl', models: [] },
  { name: 'YKAP', models: [] },
  // 日本系
  { name: 'Tokyo Shisha', models: ['Double Apple Bowl'] },
  { name: 'おべ工房（Kitosun）', models: [] },
  { name: 'DOZAJ', models: [] },
  { name: 'ODUMAN', models: [] },
]

// ハガル欄に入る表示名。モデル名にメーカー名が含まれる場合は重ねない
// （例: Solaris + Solaris Bowl → "Solaris Bowl"）
export function bowlLabel(maker: string, model?: string): string {
  if (!model) return maker
  return model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`
}
