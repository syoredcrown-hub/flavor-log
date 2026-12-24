import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// ビルドごとに変わるバージョン文字列。設定画面の表示と、
// Service Worker のキャッシュ名・更新検知に使う。
const BUILD_TIME = new Date().toISOString()
const BUILD_ID = BUILD_TIME.replace(/[^0-9]/g, '').slice(0, 14)

// sw.js は public/ の静的ファイルだと毎回同じ内容になり、
// ブラウザが更新を検知できない。ビルドIDを埋め込んで生成する。
function serviceWorkerPlugin(): Plugin {
  const source = `
const CACHE = 'flavor-log-${BUILD_ID}'
self.addEventListener('install', (e) => {
  e.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting()
})
self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // Supabase等の外部API応答はキャッシュしない
  if (url.origin !== self.location.origin) return
  // ハッシュ付きアセットは不変なのでキャッシュ優先
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone()
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
        return res
      }))
    )
    return
  }
  // 画面・カタログ等はネットワーク優先（最新版をすぐ反映し、オフライン時だけキャッシュ）
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('/')))
  )
})
`
  return {
    name: 'flavor-log-service-worker',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorkerPlugin()],
  define: {
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
  },
})
