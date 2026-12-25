import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// ビルドごとに変わるバージョン文字列。設定画面の表示と、
// Service Worker のキャッシュ名・更新検知に使う。
const BUILD_TIME = new Date().toISOString()
const BUILD_ID = BUILD_TIME.replace(/[^0-9]/g, '').slice(0, 14)

// sw.js は public/ の静的ファイルだと毎回同じ内容になり、
// ブラウザが更新を検知できない。ビルドIDを埋め込んで生成する。
//
// キャッシュ方針（読み込みを軽くするため）:
// - ハッシュ付きアセット（/assets/）は不変なので、バージョンをまたいで
//   残る専用キャッシュに入れる。以前はデプロイのたびに全キャッシュを
//   消していたため、更新のたびにJS全部を再ダウンロードしていた。
//   vendorチャンク（React/Supabase）は依存が変わらない限り同じハッシュ
//   なので、アプリ本体の更新だけなら小さなチャンクだけ取り直せばよい。
// - catalog.json・アイコン等はキャッシュを即返しつつ裏で更新（SWR）。
// - 画面（index）はネットワーク優先だが、1.2秒待って返らなければ
//   キャッシュを先に表示する（遅い回線で真っ白にならないように）。
function serviceWorkerPlugin(): Plugin {
  const source = `
const CACHE = 'flavor-log-${BUILD_ID}'
const ASSETS = 'flavor-log-assets'
self.addEventListener('install', (e) => {
  e.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE && k !== ASSETS).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  )
})
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting()
})
// アセットキャッシュが際限なく増えないよう、古いものから間引く
async function putAsset(req, res) {
  const cache = await caches.open(ASSETS)
  await cache.delete(req)
  await cache.put(req, res)
  const keys = await cache.keys()
  if (keys.length > 24) {
    await Promise.all(keys.slice(0, keys.length - 24).map((k) => cache.delete(k)))
  }
}
self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // Supabase等の外部API応答はキャッシュしない
  if (url.origin !== self.location.origin) return
  // ハッシュ付きアセットは不変なのでキャッシュ優先（バージョンをまたいで保持）
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.open(ASSETS)
        .then((cache) => cache.match(req))
        .then((hit) => hit || fetch(req).then((res) => {
          if (res.ok) putAsset(req, res.clone()).catch(() => {})
          return res
        }))
    )
    return
  }
  // カタログ・アイコン等はキャッシュを即返し、裏で最新に更新する
  if (/\\/(catalog\\.json|icon[^/]*|apple-touch-icon\\.png|manifest\\.webmanifest)$/.test(url.pathname)) {
    e.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req)
        const network = fetch(req).then((res) => {
          if (res.ok) putAsset(req, res.clone()).catch(() => {})
          return res
        })
        if (hit) {
          network.catch(() => {})
          return hit
        }
        return network
      })
    )
    return
  }
  // 画面はネットワーク優先（最新版をすぐ反映）。ただし遅いときは
  // キャッシュを先に表示し、ネットワーク応答でキャッシュだけ更新する
  e.respondWith((async () => {
    const cache = await caches.open(CACHE)
    const network = fetch(req).then((res) => {
      if (res.ok) cache.put(req, res.clone()).catch(() => {})
      return res
    })
    const hit = await cache.match(req) || await caches.match('/')
    if (!hit) return network
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 1200))
    const winner = await Promise.race([network.catch(() => null), timeout])
    if (winner) return winner
    network.catch(() => {})
    return hit
  })())
})
`
  return {
    name: 'flavor-log-service-worker',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

// public/ のアイコン元データ（.b64、GitHub経由のデプロイ用）と
// 生成メタデータは配信物に不要なので dist から除く
function pruneDistPlugin(): Plugin {
  return {
    name: 'flavor-log-prune-dist',
    apply: 'build',
    async closeBundle() {
      try {
        // @types/node が無いため動的importで型チェックを避ける
        // @ts-ignore
        const { readdir, rm } = await import('node:fs/promises')
        const dist = new URL('./dist/', import.meta.url).pathname
        for (const name of await readdir(dist)) {
          if (name.endsWith('.b64') || name.startsWith('media-generation-')) {
            await rm(`${dist}${name}`, { force: true })
          }
        }
      } catch { /* dist が無ければ何もしない */ }
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorkerPlugin(), pruneDistPlugin()],
  define: {
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
  },
  build: {
    rollupOptions: {
      output: {
        // 依存ライブラリを別チャンクに分け、アプリ本体の更新時に
        // 大きなvendorを再ダウンロードしなくて済むようにする
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@supabase')) return 'vendor-supabase'
          if (id.includes('react')) return 'vendor-react'
          return 'vendor'
        },
      },
    },
  },
})
