const CACHE = 'weight-tracker-v70';
// オフラインでも起動できるよう、初回にアプリ本体を保存しておく
const LOCAL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './icon.svg',
  './css/condition.css',
  './js/main.js',
  './js/core/config.js',
  './js/core/meals.js',
  './js/core/strength.js',
  './js/core/date.js',
  './js/core/garmin.js',
  './js/core/health.js',
  './js/core/review.js',
  './js/core/stretch.js',
  './js/core/soccer.js',
  './js/core/intensity.js',
  './js/core/fitness.js',
  './js/core/nutrition.js',
  './js/core/plan.js',
  './js/core/readiness.js',
  './js/core/running.js',
  './js/core/summary.js',
  './js/core/validation.js',
  './js/core/weight.js',
  './js/data/repo.js',
  './js/data/storage.js',
  './js/ui/careForms.js',
  './js/ui/charts.js',
  './js/ui/dashboard.js',
  './js/ui/dom.js',
  './js/ui/forms.js',
  './js/ui/meals.js',
  './js/ui/plan.js',
  './js/ui/running.js',
  './js/ui/settings.js',
  './js/ui/review.js',
  './js/ui/stretch.js',
  './js/ui/training.js',
  './js/ui/weight.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(LOCAL)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ネットワーク優先、オフライン時のみキャッシュを使う
function networkFirst(request, cacheKey = request) {
  return fetch(request)
    .then(res => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(cacheKey, clone));
      }
      return res;
    })
    .catch(() => caches.match(cacheKey));
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // index.html（ナビゲーション）
  if (e.request.mode === 'navigate') {
    e.respondWith(networkFirst(e.request, './index.html'));
    return;
  }

  // CDN（Chart.js）
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(networkFirst(e.request));
    return;
  }

  // 同じサイトのファイル（JS・CSS など）— 更新がすぐ反映されるようネットワーク優先
  if (url.origin === self.location.origin) {
    e.respondWith(networkFirst(e.request));
  }
});
