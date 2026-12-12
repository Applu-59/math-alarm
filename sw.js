/*
 * sw.js — Service Worker
 *
 * 役割: オフラインでもアプリを開けるようにする。
 * 方針: network-first（まずネットから取得し、取れたら更新。オフライン時のみキャッシュ）。
 *   → cache-first だと更新が反映されない問題があったため変更。
 * 注意: Service Worker はバックグラウンドで「好きな時刻に音を鳴らす」ことはできない。
 *   アラームの鳴動はページが前面にある間だけ動作する。
 */
const CACHE = 'math-alarm-v3';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './math.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(ASSETS.map((a) => cache.add(a)))
    ).then(() => self.skipWaiting()) // 新SWを即座に有効化
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim()) // すぐ全タブ／PWAを引き継ぐ
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // 同一オリジンは network-first。外部(CDN等)はそのまま通す。
  const sameOrigin = new URL(request.url).origin === self.location.origin;
  if (!sameOrigin) return;

  event.respondWith(
    fetch(request)
      .then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return resp;
      })
      .catch(() => caches.match(request)) // オフライン時だけキャッシュから
  );
});

// ページから更新を促されたら即座に新SWへ切り替える
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
