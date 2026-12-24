import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// Service Worker の更新確認を起動時とアプリ復帰時に行い、
// 新しい版があれば自動で切り替える（ホーム画面アプリが
// 古い版のまま残らないように）。
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller)
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 初回インストール時は再読み込みしない。更新で切り替わったときだけ、
    // ループ防止に30秒以内の再読み込みは1回まで。
    if (!hadController || reloading) return
    try {
      const last = Number(sessionStorage.getItem('flavor-log-sw-reload') ?? 0)
      if (Date.now() - last < 30_000) return
      sessionStorage.setItem('flavor-log-sw-reload', String(Date.now()))
    } catch { /* sessionStorageが使えなくても再読み込みはする */ }
    reloading = true
    location.reload()
  })

  navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      let lastCheck = 0
      const checkForUpdate = async (): Promise<boolean> => {
        lastCheck = Date.now()
        await registration.update()
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' })
          return true
        }
        return Boolean(registration.installing)
      }
      // 設定画面の「更新を確認」ボタンから呼べるようにする
      ;(window as unknown as {
        __flavorLogCheckUpdate?: () => Promise<boolean>
      }).__flavorLogCheckUpdate = checkForUpdate

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing
        if (!worker) return
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            worker.postMessage({ type: 'SKIP_WAITING' })
          }
        })
      })

      // 起動直後に確認し、アプリに戻ってきたとき（iOSのホーム画面アプリは
      // 再開時にページを再読み込みしない）にも確認する
      void checkForUpdate().catch(() => {})
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastCheck > 60_000) {
          void checkForUpdate().catch(() => {})
        }
      })
    })
    .catch(() => {})
}
