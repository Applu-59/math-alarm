/*
 * sw.js — Service Worker
 *
 * 役割はオフラインキャッシュのみ（アプリ本体を圏外でも開けるように）。
 * 注意: Service Worker はバックグラウンドで「好きな時刻に音を鳴らす」ことは
 * できない。アラームの鳴動はページが前面にある間だけ動作する。
 */
const CACHE = 'math-alarm-v1';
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
      // 個別にadd（1つ失敗しても全体を壊さない）
      Promise.allSettled(ASSETS.map((a) => cache.add(a)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((resp) => {
          // 同一オリジンの成功レスポンスだけキャッシュ
          if (resp.ok && new URL(request.url).origin === self.location.origin) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return resp;
        })
        .catch(() => cached);
    })
  );
});
