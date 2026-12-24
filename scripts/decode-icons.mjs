import { readFileSync, writeFileSync, existsSync } from 'node:fs'
for (const name of ['icon-512', 'icon-192', 'apple-touch-icon']) {
  const src = `public/${name}.png.b64`
  if (existsSync(src)) writeFileSync(`public/${name}.png`, Buffer.from(readFileSync(src, 'utf8'), 'base64'))
}
