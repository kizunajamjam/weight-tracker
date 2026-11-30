// ブラウザでの動作確認（Playwright）。Firebase は tests/e2e/fake-firebase.js に差し替える。
// 使い方: CHART_JS=/path/to/chart.umd.js node tests/e2e/smoke.mjs [screenshotDir]
//   CHART_JS を指定すると CDN の代わりにローカルの Chart.js を使う（オフライン環境用）。
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SHOTS = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = p.endsWith('/') ? path.join(p, 'index.html') : p;
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push(m.text()); });
page.on('dialog', (d) => d.accept());

// 外部リソースはテスト用に差し替え（SRI ハッシュが変わるので integrity を外した HTML を返す）
await page.route('https://www.gstatic.com/firebasejs/**', (r) => r.fulfill({
  contentType: 'text/javascript',
  body: r.request().url().includes('firebase-app-compat') ? fs.readFileSync(path.join(ROOT, 'tests/e2e/fake-firebase.js'), 'utf8') : '',
}));
await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
await page.route('https://cdn.jsdelivr.net/**', (r) => (process.env.CHART_JS ? r.fulfill({ path: process.env.CHART_JS, contentType: 'text/javascript' }) : r.continue()));
await page.route(`${base}/index.html*`, (r) => r.fulfill({
  contentType: 'text/html',
  body: fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\s+integrity="[^"]+"/g, ''),
}));

const RECORDS = [
  { date: '2026-11-24', weight: 70.6 }, { date: '2026-11-26', weight: 70.3 },
  { date: '2026-11-28', weight: 70.2 }, { date: '2026-11-30', weight: 69.9 },
];
const url = (today = '2026-12-01') => `${base}/index.html?today=${today}`;
const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const ls = (k) => page.evaluate((key) => localStorage.getItem(key), k);
const cond = async () => JSON.parse(await ls('wt-condition'));
const nav = (name) => page.click(`nav button[data-page="${name}"]`);

// 1) 既存アプリのデータが入った状態で起動
await page.goto(url());
await page.evaluate((recs) => {
  localStorage.clear();
  localStorage.setItem('weight_records', JSON.stringify(recs));
  localStorage.setItem('weight_goal', '65');
  localStorage.setItem('weight_height', '169');
}, RECORDS);
await page.reload();
await page.waitForSelector('#ct-home >> text=今日のトレーニング');
assert.ok(await page.isVisible('#page-home'), '起動時はホーム');
await page.waitForSelector('#ct-home .card.hero >> text=閾値走');
assert.equal(await ls('weight_records'), JSON.stringify(RECORDS), '起動しただけでは既存の体重記録を変更しない');
assert.ok((await cond()).planSessions.length > 30, '練習計画が生成される');
await shot('01-home');

// 2) ホームで今日の体重 → 既存の records と「入力」タブの一覧に反映
await page.fill('[data-form="quick-weight"] input', '69.7');
await page.click('[data-form="quick-weight"] button');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('weight_records')).some((r) => r.date === '2026-12-01' && r.weight === 69.7));
await nav('input');
await page.waitForSelector('#record-list >> text=69.7 kg');

// 3) 既存の入力フォームで記録 → ホームに反映（新旧の連携）
await page.fill('#input-date', '2026-11-29');
await page.fill('#input-weight', '70.0');
await page.click('text=記録する');
await nav('home');
await page.waitForSelector('#ct-home >> text=直近7日平均');
assert.equal((await page.evaluate(() => window.__conditionRepo.state.weights['2026-11-29']?.weight)), 70);

// 4) 今日の予定を完了として記録
await page.click('text=✓ 完了を記録');
await page.fill('.sheet [name="dm"]', '42');
await page.fill('.sheet [name="ds"]', '30');
assert.equal(await page.textContent('.sheet [data-pace]'), '5:19');
await page.click('.sheet [data-seg="rpe"] button[data-v="8"]');
await shot('02-run-form');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.waitForSelector('#ct-home >> text=✅ 完了');
assert.equal((await cond()).runs.length, 1);

// 5) グラフ（既存グラフ + 減量の分析）、ストーリーズ
await nav('graph');
await page.waitForSelector('#weight-chart');
await page.waitForSelector('#ct-weight >> text=減量の分析');
await page.waitForSelector('#ct-weight >> text=速すぎ'); // 希望計画（1か月 -4.5kg）への警告
await shot('03-graph');
await page.click('text=ストーリーズ用に表示');
await page.click('.story-close-btn');

// 6) ラン・計画（週 / カレンダー / 中止理由 / 設定）
await nav('runs');
await page.waitForSelector('#ct-runs >> text=週間走行距離');
await shot('04-runs');
await nav('plan');
await page.waitForSelector('#ct-plan .day-row');
await shot('05-plan');
await page.locator('#ct-plan [data-act="skip"]').first().click().catch(() => {});
await page.goto(url('2026-12-03'));
await nav('plan');
await page.locator('#ct-plan [data-act="skip"]').first().click();
await page.click('.sheet [data-seg="reason"] button[data-v="fatigue"]');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('#ct-plan >> text=理由: 疲労');
await page.click('#ct-plan [data-seg="view"] button[data-v="month"]');
await page.waitForSelector('#ct-plan .cal-grid');
await page.waitForSelector('#ct-settings >> text=大会・目標');

// 7) Googleログイン → 体重（既存）とラン・計画（新規）が同じドキュメントに保存される
await nav('input');
await page.click('#google-signin-btn');
await page.waitForSelector('#account-signed-in', { state: 'visible' });
await page.waitForFunction(() => window.__fake.doc?.records && window.__fake.doc?.condition);
let doc = await page.evaluate(() => window.__fake.doc);
assert.equal(JSON.parse(doc.condition).runs.length, 1);
assert.ok(doc.records.length >= 6);
assert.ok(await page.evaluate(() => window.__fake.writes.every((w) => w.opts?.merge)), 'すべて merge で書き込む');

// 8) 別の端末での変更が届く → 反映される
await page.evaluate(() => {
  const c = JSON.parse(window.__fake.doc.condition);
  c.runs.push({ id: 'other-device', date: '2026-12-02', type: 'easy', distanceKm: 6, durationSec: 2100, painLevel: 0, note: 'PCから', source: 'manual' });
  const at = new Date(Date.now() + 60000).toISOString();
  c.meta.updatedAt = at;
  window.__fakeEmitRemote({ condition: JSON.stringify(c), conditionUpdatedAt: at });
});
await page.waitForFunction(() => window.__conditionRepo.state.runs.length === 2);
await nav('runs');
await page.waitForSelector('#ct-runs >> text=PCから');

// 9) 既存の体重同期をしても condition は消えない
await nav('input');
await page.fill('#input-date', '2026-12-02');
await page.fill('#input-weight', '69.6');
await page.click('text=記録する');
await page.waitForFunction(() => window.__fake.doc.records.some((r) => r.date === '2026-12-02'));
doc = await page.evaluate(() => window.__fake.doc);
assert.equal(JSON.parse(doc.condition).runs.length, 2, '体重を保存しても condition が残る');

// 10) ダークテーマでも表示できる
await page.evaluate(() => setTheme('dark'));
await nav('home');
await page.waitForSelector('#ct-home >> text=今日のトレーニング');
await shot('06-home-dark');
await page.evaluate(() => setTheme('light'));

await browser.close();
server.close();
if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exit(1); }
console.log('e2e smoke: OK');
