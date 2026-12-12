/*
 * sw.js — Service Worker
 *
 * 方針:
 *  - ページ本体(HTML)は常にネットワークから取得（キャッシュで古い版に固定されるのを防ぐ）。
 *  - その他の静的ファイルは network-first（取れたら更新、オフライン時のみキャッシュ）。
 *  - 新SWは即座に有効化し、全クライアントを引き継ぐ。
 * 注意: Service Worker はバックグラウンドで好きな時刻に音を鳴らすことはできない。
 *   鳴動はページが前面にある間だけ動作する。
 */
const CACHE = 'math-alarm-v4';
const ASSETS = [
  './styles.css?v=4',
  './math.js?v=4',
  './app.js?v=4',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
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

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin) return; // CDN等はそのまま

  // ページ遷移(HTML)は常にネットワーク優先。古いHTMLに固定されるのを防ぐ。
  const isNavigation =
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');

  if (isNavigation) {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('./index.html').then((c) => c || caches.match('./'))
      )
    );
    return;
  }

  // 静的ファイルは network-first
  event.respondWith(
    fetch(request)
      .then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return resp;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
