const CACHE = 'weight-tracker-v82';
// オフラインでも起動できるよう、初回にアプリ本体を保存しておく（js/ のファイルはすべて入れる。テストで確認）
const LOCAL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './icon.svg',
  './css/condition.css',
  './js/core/config.js',
  './js/core/dailyReview.js',
  './js/core/date.js',
  './js/core/exerciseGuide.js',
  './js/core/fitness.js',
  './js/core/garmin.js',
  './js/core/glossary.js',
  './js/core/health.js',
  './js/core/heartRate.js',
  './js/core/intensity.js',
  './js/core/mealImport.js',
  './js/core/meals.js',
  './js/core/nutrition.js',
  './js/core/plan.js',
  './js/core/progression.js',
  './js/core/readiness.js',
  './js/core/review.js',
  './js/core/running.js',
  './js/core/soccer.js',
  './js/core/strength.js',
  './js/core/strengthPlan.js',
  './js/core/stretch.js',
  './js/core/stretchSession.js',
  './js/core/summary.js',
  './js/core/validation.js',
  './js/core/weight.js',
  './js/core/workout.js',
  './js/core/workoutSession.js',
  './js/data/repo.js',
  './js/data/storage.js',
  './js/main.js',
  './js/ui/careForms.js',
  './js/ui/charts.js',
  './js/ui/dailyReviewCard.js',
  './js/ui/dashboard.js',
  './js/ui/dom.js',
  './js/ui/exerciseGuide.js',
  './js/ui/figureMotion.js',
  './js/ui/forms.js',
  './js/ui/icons.js',
  './js/ui/meals.js',
  './js/ui/plan.js',
  './js/ui/planExtras.js',
  './js/ui/review.js',
  './js/ui/runGuide.js',
  './js/ui/running.js',
  './js/ui/settings.js',
  './js/ui/stickFigure.js',
  './js/ui/stretch.js',
  './js/ui/training.js',
  './js/ui/weight.js',
  './js/ui/workoutPlayer.js',
];

self.addEventListener('install', e => {
  // 最初の保存もブラウザの HTTP キャッシュを通さない（古いファイルを保存しないように）
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(LOCAL.map(u => new Request(u, { cache: 'reload' })))));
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
// ブラウザの HTTP キャッシュ（GitHub Pages は10分）は使わず、毎回サーバーに新しいか確かめる（変わっていなければ 304 で軽い）。
// そうしないと、更新直後に新しいファイルと古いファイルが混ざって、古いメニューが出ることがある
function networkFirst(request, cacheKey = request) {
  // ページの読み込み（navigate）の Request には設定を足せないので、URL から作り直す
  const fresh = request.mode === 'navigate' ? new Request(request.url, { cache: 'no-cache' }) : new Request(request, { cache: 'no-cache' });
  return fetch(fresh)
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
