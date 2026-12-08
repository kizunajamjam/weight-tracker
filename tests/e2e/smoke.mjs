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
// 下のタブ（ホーム・体重・練習・計画・食事）と、右上の⚙（settings）
const nav = async (name) => {
  await page.click(`[data-page="${name}"]`);
  // 設定はグループが閉じていることがあるので、テストでは全部開く
  if (name === 'settings') await page.evaluate(() => document.querySelectorAll('#page-settings details.set-group').forEach((d) => { d.open = true; }));
};
// 練習タブは最後に開いた区分を覚えているので、ランの区分を明示的に開く
const runsTab = async () => { await nav('runs'); await page.click('#ct-runs [data-seg="ttab"] button[data-v="run"]'); };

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
// 週の最初にアプリを開いたので、先週のレポートが自動で出る（1回だけ）
await page.waitForSelector('.sheet >> text=先週のレポート');
await shot('00-weekly-report');
await page.click('.sheet button[data-close]:has-text("OK")');
await page.waitForSelector('.sheet', { state: 'detached' });
assert.ok(await page.isVisible('#page-home'), '起動時はホーム');
await page.waitForSelector('#ct-home .card.hero >> text=ジョグ＋流し'); // 1週目は慣らし
assert.equal(await ls('weight_records'), JSON.stringify(RECORDS), '起動しただけでは既存の体重記録を変更しない');
assert.ok((await cond()).planSessions.length > 30, '練習計画が生成される');
await shot('01-home');
// アイコン（SVG）が文字としてそのまま表示されていない（エスケープのしすぎ）
const leaked = await page.evaluate(() => [...document.querySelectorAll('body *')].some((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /<svg|<path/.test(n.textContent))));
assert.equal(leaked, false, 'SVG の文字が画面に出ていない');
// 用語の「？」で説明が出る
await page.click('#ct-home .term-q');
await page.waitForSelector('.term-overlay >> text=流し');
await page.click('.term-overlay [data-term-close]');
await page.waitForSelector('.term-overlay', { state: 'detached' });
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#ct-home button')).touchAction), 'manipulation', 'ダブルタップでズームしない');
const smallInputs = await page.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')]
  .filter((el) => el.offsetParent && parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.name || el.id || el.type));
assert.deepEqual(smallInputs, [], '入力欄は16px以上（iPhone でタップしたときにズームしない）');

// 筋トレの音声ガイド（開始 → テンポ表示 → 最後までスキップ → 記録せずに閉じる）
await page.click('#ct-home [data-act="strength-guide"]');
await page.waitForSelector('.wplayer [data-wp="start"]');
await page.click('.wplayer [data-wp-opt="less"]');
await page.waitForSelector('.wplayer >> text=今日は2セット');
await page.click('.wplayer [data-wp="start"]');
await page.waitForSelector('.wplayer [data-wp-title]:has-text("スプリットスクワット")');
await page.click('.wplayer [data-wp="skip"]'); // 準備を飛ばして1セット目へ
await page.waitForSelector('.wplayer [data-wp-big]:has-text("/8回")');
await page.waitForSelector('.wplayer svg.sf .sf-head', { state: 'attached' }); // 棒人間
await page.waitForTimeout(400);
await shot('01c-strength-guide');
for (let i = 0; i < 80 && !(await page.$('.wplayer [data-wp="record"]')); i++) await page.click('.wplayer [data-wp="skip"]');
await page.waitForSelector('.wplayer >> text=お疲れさまでした');
await page.click('.wplayer .btn[data-wp="close"]');
await page.waitForSelector('.wplayer', { state: 'detached' });

// 筋トレのインターバル形式（40秒運動・20秒休憩）
await page.click('#ct-home [data-act="strength-guide"]');
await page.click('.wplayer [data-wp-mode="40-20"]');
await page.waitForSelector('.wplayer [data-wp-mode="40-20"].on');
await page.click('.wplayer [data-wp="start"]');
await page.click('.wplayer [data-wp="skip"]'); // 準備を飛ばす
// 回数の種目はインターバルでもテンポ（下ろす・上げる）と残り秒数を出す
await page.waitForSelector('.wplayer [data-wp-phase]:has-text("下ろす"), .wplayer [data-wp-phase]:has-text("上げる")');
await page.waitForSelector('.wplayer [data-wp-big]:has-text("残り")');
assert.ok(await page.$('.wplayer [data-ball]'), 'テンポのボール');
await page.waitForTimeout(300);
await shot('01e-strength-interval');
await page.click('.wplayer [data-wp="skip"]');
await page.waitForSelector('.wplayer [data-wp-title]:has-text("休憩")');
for (let i = 0; i < 80 && !(await page.$('.wplayer [data-wp="record"]')); i++) await page.click('.wplayer [data-wp="skip"]');
await page.click('.wplayer .btn[data-wp="close"]');
await page.waitForSelector('.wplayer', { state: 'detached' });

// 途中で閉じて、続きから再開
await page.click('#ct-home [data-act="strength-guide"]');
await page.click('.wplayer [data-wp-mode=""]');
await page.click('.wplayer [data-wp="start"]');
for (let i = 0; i < 5; i++) await page.click('.wplayer [data-wp="skip"]'); // 準備・右・準備・左・休憩 → 2セット目の準備
await page.click('.wplayer [data-wp="skip"]'); // 2セット目・右脚の運動へ
await page.waitForSelector('.wplayer [data-wp-sub]:has-text("2/3セット")');
await page.click('.wplayer [data-wp="close"]');
await page.waitForSelector('.wplayer', { state: 'detached' });
await page.click('#ct-home [data-act="strength-guide"]');
await page.waitForSelector('.wplayer >> text=前回の続きがあります');
await page.click('.wplayer [data-wp="resume"]');
await page.waitForSelector('.wplayer [data-wp-phase]:has-text("準備")');
await page.waitForSelector('.wplayer [data-wp-sub]:has-text("2/3セット・右脚")');
for (let i = 0; i < 80 && !(await page.$('.wplayer [data-wp="record"]')); i++) await page.click('.wplayer [data-wp="skip"]');
await page.click('.wplayer .btn[data-wp="close"]');
await page.waitForSelector('.wplayer', { state: 'detached' });
await page.click('#ct-home [data-act="strength-guide"]');
assert.equal(await page.$('.wplayer [data-wp="resume"]'), null, '最後までやったら続きは消える');
await page.click('.wplayer [data-wp="close"]');
await page.waitForSelector('.wplayer', { state: 'detached' });

// 種目ごとにセットを数える（○で +1 → 3セットで完了「1/5種目 完了」→ − で戻す → 0 で記録も消える）
const setBtn = (d) => `#ct-home [data-act="strength-set"][data-ex="hipbridge"][data-d="${d}"]`;
const hip = async () => (await cond()).strength[0]?.items.find((i) => i.exerciseId === 'hipbridge');
await page.click(setBtn(1));
await page.waitForSelector('#ct-home .chk-of:has-text("1/3")');
assert.deepEqual(await hip(), { ...(await hip()), sets: 1, partial: true }, '1セットだけ（途中）');
assert.equal((await cond()).strength[0].menuKey, 'baseA');
await page.click(setBtn(1));
await page.waitForSelector('#ct-home .chk-of:has-text("2/3")');
await page.click(setBtn(1));
await page.waitForSelector('#ct-home >> text=1/5種目 完了');
assert.equal((await hip()).sets, 3);
assert.equal((await hip()).partial, undefined, '予定のセット数で完了');
await page.waitForTimeout(200);
await shot('01f-strength-check');
await page.click(setBtn(-1));
await page.waitForSelector('#ct-home .chk-of:has-text("2/3")');
assert.equal((await hip()).partial, true, '戻すと途中に');
await shot('01g-strength-partial');
await page.click(setBtn(-1));
await page.click(setBtn(-1));
await page.waitForFunction(() => !document.querySelector('#ct-home [data-act="strength-set"][data-d="-1"]'));
assert.equal((await cond()).strength.length, 0);

// ランの音声ガイド（今日のジョグ＋流し: ジョグ → 流し5本）
await page.click('#ct-home [data-act="run-guide"]');
await page.click('.wplayer [data-rg="start"]');
await page.waitForSelector('.wplayer [data-rg-title]:has-text("ジョグ")');
await page.click('.wplayer [data-rg="skip"]');
await page.waitForSelector('.wplayer [data-rg-sub]:has-text("1/5本目")');
await page.click('.wplayer [data-rg="lock"]');
await page.waitForSelector('.wplayer [data-rg="skip"]', { state: 'hidden' }); // ロック中はボタンが消える
await page.click('.wplayer [data-rg="unlock"]', { delay: 1000 }); // 長押しで解除
await page.waitForSelector('.wplayer [data-rg="skip"]:visible');
await page.waitForSelector('.wplayer [data-rg="unlock"]', { state: 'hidden' });
await page.waitForTimeout(300);
await shot('01d-run-guide');
for (let i = 0; i < 20 && !(await page.$('.wplayer [data-rg="record"]')); i++) await page.click('.wplayer [data-rg="skip"]');
await page.waitForSelector('.wplayer >> text=お疲れさまでした');
await page.click('.wplayer .btn[data-rg="close"]');
await page.waitForSelector('.wplayer', { state: 'detached' });

// 2) 朝のチェックイン（体重 + 体調）→ 体重は既存の records と「入力」タブの一覧に反映
await page.fill('[data-form="quick-weight"] [name="weight"]', '999');
await page.click('[data-form="quick-weight"] button[type="submit"]');
await page.waitForSelector('#ct-home >> text=20〜300kg');
await page.fill('[data-form="quick-weight"] [name="weight"]', '69.7');
await page.click('[data-form="quick-weight"] button[type="submit"]');
await page.waitForSelector('#ct-home >> text=今朝 69.7kg');
await page.click('#ct-home [data-act="edit-checkin"]');
await page.click('[data-form="checkin"] [data-seg="fatigue"] button[data-v="2"]');
await page.click('[data-form="checkin"] [data-seg="painLevel"] button[data-v="0"]');
await shot('01b-checkin');
await page.click('[data-form="checkin"] button[type="submit"]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.waitForSelector('#ct-home >> text=疲労 2/5');
assert.equal(await page.locator('[data-seg="sleepQuality"]').count(), 0, '体調の記録は疲労感と痛みだけ');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('weight_records')).some((r) => r.date === '2026-12-01' && r.weight === 69.7));
assert.equal((await cond()).recovery['2026-12-01'].fatigue, 2);
await nav('graph');
await page.waitForSelector('#record-list >> text=69.7 kg');

// 3) 既存の入力フォームで記録 → ホームに反映（新旧の連携）
await page.fill('#input-date', '2026-11-29');
await page.fill('#input-weight', '70.0');
await page.click('#page-graph button:has-text("記録する")');
await nav('home');
await page.waitForSelector('#ct-home >> text=今日のまとめ');
assert.equal((await page.evaluate(() => window.__conditionRepo.state.weights['2026-11-29']?.weight)), 70);

// 4) 今日の予定を完了として記録
await page.click('text=✓ 完了を記録');
await page.fill('.sheet [name="distanceKm"]', '8');
await page.fill('.sheet [name="dm"]', '42');
await page.fill('.sheet [name="ds"]', '30');
assert.equal(await page.textContent('.sheet [data-pace]'), '5:19'); // 8km 42:30
await page.click('.sheet [data-seg="rpe"] button[data-v="8"]');
await shot('02-run-form');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.waitForSelector('#ct-home >> .chip.tone-good:has-text("完了")');
assert.equal((await cond()).runs.length, 1);

// 4b) 食事: ホームのソイプロテイン（朝）→ 食事タブでメニューから追加・手入力（バリデーション）
await page.click('#ct-home [data-act="soy"][data-slot="breakfast"]');
await page.waitForSelector('#ct-home >> text=✓朝');
await nav('meals');
await page.waitForSelector('#ct-meals >> text=栄養の目標と実績');
await page.click('#ct-meals [data-act="add"][data-slot="lunch"]');
await page.click('.sheet [data-seg="factor"] button[data-v="1.5"]');
await page.click('.sheet [data-preset] >> text=ごはん');
await page.click('.sheet [data-preset] >> text=鶏むね肉（皮なし）');
await page.click('.sheet [data-act="manual"]');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('.sheet >> text=食品名を入力してください');
await page.fill('.sheet [name="name"]', 'ブロッコリー');
await page.fill('.sheet [name="amount"]', '100g');
await page.fill('.sheet [name="kcal"]', '37');
await page.fill('.sheet [name="protein"]', '5.4');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.waitForSelector('#ct-meals >> text=ブロッコリー');
let st = await cond();
assert.equal(st.meals.length, 4);
assert.equal(st.meals.find((m) => m.name === 'ごはん').kcal, 351, '×1.5');
await shot('07-meals');

// 作り置きの弁当: 明日の昼に入れて、あさっては「前日と同じ」でコピー
await page.click('#ct-meals [data-act="next"]');
await page.waitForSelector('#ct-meals >> text=先に入れておく食事です');
await page.click('#ct-meals [data-act="add"][data-slot="lunch"]');
await page.click('.sheet [data-act="manual"]');
await page.fill('.sheet [name="name"]', '手作り弁当');
await page.fill('.sheet [name="kcal"]', '600');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.click('#ct-meals [data-act="next"]');
await page.click('#ct-meals [data-act="add"][data-slot="lunch"]');
await page.click('.sheet [data-act="copy"]');
await page.waitForSelector('#ct-meals >> text=手作り弁当');
await shot('07b-meals-ahead');
st = await cond();
assert.equal(st.meals.filter((m) => m.name === '手作り弁当').length, 2, '明日とあさって');
await page.click('#ct-meals [data-act="today"]');

// AI で記録（文章 → AI の答えを貼り付け → 読み込み → 記録）
const mealsBefore = (await cond()).meals.length;
await page.click('#ct-meals [data-ai-box] summary');
await page.fill('#ct-meals [data-ai="text"]', '夜 豚の生姜焼き定食');
await page.fill('#ct-meals [data-ai="reply"]', 'こちらです\n```json\n{"date":"2026-12-01","meals":[{"slot":"dinner","name":"豚の生姜焼き","amount":"1人前","kcal":320,"protein":20.5,"fat":20,"carbs":12,"salt":2.1},{"slot":"夕食","name":"ごはん","amount":"150g","kcal":250,"protein":4,"fat":0.5,"carbs":56,"salt":0},{"slot":"dinner","name":"味噌汁","amount":"1杯","kcal":40,"protein":2.5,"fat":1.2,"carbs":4,"salt":1.5}]}\n```');
await page.click('#ct-meals [data-act="ai-parse"]');
await page.waitForSelector('#ct-meals >> text=に 3品');
await page.waitForTimeout(200);
await shot('07b-meals-ai');
await page.click('#ct-meals [data-act="ai-import"]');
await page.waitForFunction((n) => JSON.parse(localStorage.getItem('wt-condition')).meals.length === n + 3, mealsBefore);
const aiMeals = (await cond()).meals.slice(-3);
assert.equal(aiMeals.find((m) => m.name === 'ごはん').kcal, 234, '登録メニューの値');
assert.ok(aiMeals.every((m) => m.slot === 'dinner'));

// 4b') AI の1日の振り返り（ホームから送るだけ）
await nav('home');
await page.evaluate(() => { const d = document.querySelector('#ct-home details[data-dr-card]'); if (d) d.open = true; });
assert.equal(await page.locator('#ct-home [data-dr="open"][data-kind="review"]').count(), 2, 'ChatGPT・Claude に送るボタン');
assert.equal(await page.locator('#ct-home [data-dr="open"][data-kind="now"]').count(), 2, '今からどうする？のボタン');
// まだ点数を出していない日（記録のある前の日）も、まとめて送る
assert.ok(await page.locator('#ct-home [data-dr-card] >> text=まとめて一緒に送ります').count(), 'まとめて送る日の案内');
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
// 今からどうする？: 時刻つきのプランを聞く文（送信済みにはしない）
await page.click('#ct-home [data-dr="copy"][data-kind="now"]');
await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('からのプラン'));
assert.equal(Object.keys(JSON.parse(await page.evaluate(() => localStorage.getItem('wt-condition'))).reviewLog ?? {}).length, 0, '今からのプランは送信済みにしない');
await page.click('#ct-home [data-dr="copy"][data-kind="review"]');
await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('wt-condition')).reviewLog ?? {}).length >= 2);
const copied = await page.evaluate(() => navigator.clipboard.readText());
assert.match(copied, /まだ評価していなかった日/);
await page.waitForSelector('#ct-home [data-dr-card] >> text=送信済み');
await page.locator('#ct-home [data-dr-card]').scrollIntoViewIfNeeded();
await shot('07c-daily-review');

// 4c) 筋トレ（テンプレート）と回復の記録
await nav('runs');
await page.click('#ct-runs [data-seg="ttab"] button[data-v="strength"]');
await page.click('#ct-runs [data-act="add"]');
await page.click('.sheet [data-tpl="hip"]');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.waitForSelector('#ct-runs .title:has-text("片脚ヒップリフト")');
assert.equal((await cond()).strength[0].items.length, 4);
await shot('08-strength');
// 種目のやり方
await page.click('#ct-runs summary:has-text("種目のやり方")');
// 道具がいる種目は「必要なもの」を出す（メニューには入れない）
await page.click('#ct-runs .chip-btn[data-act="exercise-how"][data-ex="nordic"]');
await page.waitForSelector('.sheet >> text=必要なもの');
await page.click('.sheet [data-close]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.click('#ct-runs .chip-btn[data-act="exercise-how"][data-ex="splitsquat"]');
await page.waitForSelector('.sheet >> text=足を前後に大きく開いて立つ');
assert.match(await page.getAttribute('.sheet a:has-text("動画で見る")', 'href'), /^https:\/\/www\.youtube\.com\/results\?search_query=/);
await page.waitForTimeout(400); // シートのアニメーションを待つ
await shot('08b-exercise-guide');
await page.click('.sheet [data-close]');
await page.waitForSelector('.sheet', { state: 'detached' });
await page.click('#ct-runs [data-seg="ttab"] button[data-v="recovery"]');
await page.waitForSelector('#ct-recovery-chart');
await shot('09-recovery');
await page.click('#ct-runs [data-seg="ttab"] button[data-v="run"]');

// 5) グラフ（既存グラフ + 減量の分析）、ストーリーズ
await nav('graph');
await page.waitForSelector('#weight-chart');
await page.waitForSelector('#ct-weight >> text=減量ペース');
await page.click('#ct-weight summary'); // くわしく（グラフ・計画・週ごと）を開く
await page.waitForSelector('#ct-weight-chart');
await page.waitForSelector('#ct-weight >> text=この計画に切り替える'); // 希望計画（1か月 -4.5kg）への警告と安全な計画
await shot('03-graph');
assert.equal(await page.isVisible('text=ストーリーズ用に表示'), false, '使わない表示（ストーリーズ・達成率）は隠す');
assert.equal(await page.isVisible('#achievement-card'), false);
// 今の体重から減量計画を作り直す（今日スタート・希望の計画）
await page.click('#ct-weight [data-act="rebase-plan"]');
await page.waitForFunction(() => window.__conditionRepo.state.settings.weightPlan.milestones[0].date === '2026-12-01');
const ms0 = await page.evaluate(() => window.__conditionRepo.state.settings.weightPlan.milestones);
assert.equal(ms0[1].weight, Math.round((ms0[0].weight - 5) * 10) / 10, '1か月で -5kg');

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
// 今週は今日がいちばん上。過ぎた日は下にたたんである
assert.ok(await page.$eval('#ct-plan .day-row', (el) => el.classList.contains('today')), '今日がいちばん上');
assert.equal(await page.$eval('#ct-plan [data-past-days]', (el) => el.open), false, '過ぎた日はたたむ');
await page.click('#ct-plan [data-past-days] > summary');
await page.locator('#ct-plan [data-act="skip"]').first().click();
await page.click('.sheet [data-seg="reason"] button[data-v="fatigue"]');
await page.click('.sheet button[type="submit"]');
await page.waitForSelector('#ct-plan >> text=理由: 疲労');
await page.click('#ct-plan [data-seg="view"] button[data-v="month"]');
await page.waitForSelector('#ct-plan .cal-grid');
await nav('settings');
await page.waitForSelector('#page-settings >> text=大会・目標');

// 6b) 翌朝のチェックインで膝の痛み → 休養推奨と調整案
await page.goto(url('2026-12-04'));
await page.click('#ct-home [data-act="edit-checkin"]');
await page.click('[data-form="checkin"] [data-seg="painLevel"] button[data-v="2"]');
await page.selectOption('[data-form="checkin"] [name="painLocation"]', 'knee');
await page.click('[data-form="checkin"] button[type="submit"]');
await page.waitForSelector('#ct-home >> text=休養推奨');
await page.waitForSelector('#ct-home .card.hero >> text=膝');  // 練習カードに一番重い理由
await shot('10-home-pain');
// 回復タブには理由がすべて出る
await nav('runs');
await page.click('#ct-runs [data-seg="ttab"] button[data-v="recovery"]');
await page.waitForSelector('#ct-runs >> text=膝に痛み');

// 7) Googleログイン → 体重（既存）とラン・計画（新規）が同じドキュメントに保存される
await nav('settings');
await page.click('#google-signin-btn');
await page.waitForSelector('#account-signed-in', { state: 'visible' });
await page.waitForFunction(() => window.__fake.doc?.records && window.__fake.doc?.condition);
let doc = await page.evaluate(() => window.__fake.doc);
assert.equal(JSON.parse(doc.condition).runs.length, 1);
assert.equal(JSON.parse(doc.condition).meals.length, 9, '食事も同期（手入力4品＋先の日の弁当2品＋AI で3品）');
assert.equal(JSON.parse(doc.condition).strength.length, 1, '筋トレも同期');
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
await runsTab();
await page.waitForSelector('#ct-runs >> text=PCから');

// 8b) Garmin（GitHub Actions が書き込む garminData）が届く → ランを取り込み、睡眠・HRV を表示
await page.evaluate(() => {
  const data = { version: 1, activities: [
    { id: '555', date: '2026-12-03', startTimeLocal: '2026-12-03 06:05:00', typeKey: 'running', name: '朝ラン', distanceKm: 7.02, durationSec: 2350, movingSec: 2340, avgHr: 148, maxHr: 165, aerobicTE: 2.8 },
    { id: '556', date: '2026-12-03', startTimeLocal: '2026-12-03 18:00:00', typeKey: 'cycling', name: 'サイクリング', distanceKm: 20, durationSec: 3600 },
    { id: '557', date: '2026-11-29', startTimeLocal: '2026-11-29 09:30:00', typeKey: 'soccer', name: 'サッカー', durationSec: 5400, avgHr: 150, maxHr: 186 },
  ], daily: { '2026-12-01': { restingHr: 49 }, '2026-12-02': { restingHr: 48 }, '2026-12-03': { sleepHours: 6.8, sleepScore: 78, hrv: 61, restingHr: 47, bodyBatteryHigh: 82 } } };
  window.__fakeEmitRemote({ garminData: JSON.stringify(data), garminSyncedAt: '2026-12-03T00:30:00.000Z', garminError: null });
});
await page.waitForFunction(() => window.__conditionRepo.state.runs.some((r) => r.externalId === 'garmin:555'));
assert.equal(await page.evaluate(() => window.__conditionRepo.state.runs.filter((r) => r.externalId?.startsWith('garmin:')).length), 1, 'ランだけ取り込む');
await runsTab();
await page.waitForSelector('#ct-runs .garmin-mark');
await nav('settings');
await page.waitForSelector('#page-settings >> text=Garmin 連携');
await page.waitForSelector('#page-settings >> text=同期中');
// 全力の記録がない間は、心拍の基準は「まだ決まっていない」（判定や時計の設定には使わない）
await page.waitForSelector('#page-settings >> text=心拍の基準はまだ決まっていません');
assert.equal(await page.$('#page-settings th:has-text("心拍")'), null);
// タイムトライアル（レース・心拍つき）が届くと、乳酸閾値の心拍を基準にゾーンが決まる
await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('wt-garmin') || 'null')?.data ?? window.__conditionRepo.garmin.data;
  const data = { ...d, activities: [...d.activities, { id: '558', date: '2026-12-02', startTimeLocal: '2026-12-02 06:30:00', typeKey: 'running', eventType: 'race', name: '5km TT', distanceKm: 5.0, durationSec: 1320, movingSec: 1320, avgHr: 176, maxHr: 186 }] };
  window.__fakeEmitRemote({ garminData: JSON.stringify(data), garminSyncedAt: '2026-12-03T00:40:00.000Z', garminError: null });
});
await page.waitForSelector('#page-settings >> text=乳酸閾値の心拍（LTHR）167拍');
await page.waitForSelector('#page-settings th:has-text("心拍")');
// 時計の設定がまだなら最初から開いている
await page.waitForSelector('#page-settings >> text=Z1 125・Z2 142・Z3 150・Z4 159・Z5 167');
await page.waitForSelector('#page-settings [data-uid]');
assert.equal(await page.inputValue('#page-settings [data-uid]'), 'u1');
await page.locator('#page-settings >> text=Garmin 連携').scrollIntoViewIfNeeded();
await shot('11-garmin-settings');

// 9) 既存の体重同期をしても condition は消えない
await nav('graph');
await page.fill('#input-date', '2026-12-02');
await page.fill('#input-weight', '69.6');
await page.click('#page-graph button:has-text("記録する")');
await page.waitForFunction(() => window.__fake.doc.records.some((r) => r.date === '2026-12-02'));
doc = await page.evaluate(() => window.__fake.doc);
assert.equal(JSON.parse(doc.condition).runs.length, 4, '体重を保存しても condition が残る（手入力2件＋Garmin 2件）');

// 9a) iPhone ヘルスケアの歩数（ショートカット → GitHub Actions が書き込む healthData）
await page.evaluate(() => window.__fakeEmitRemote({ healthData: JSON.stringify({ version: 1, steps: { '2026-12-02': 9876, '2026-12-01': 8000 } }), healthSyncedAt: '2026-12-02T14:30:00.000Z' }));
await page.waitForFunction(() => window.__conditionRepo.state.health?.data?.steps?.['2026-12-02'] === 9876);
await nav('settings');
await page.waitForSelector('#page-settings >> text=受信中');

// 9b) 再読み込み（未ログイン）でも、Garmin のデータは端末のキャッシュから表示され、睡眠時間が自動入力される
await page.goto(url('2026-12-03'));
await page.waitForSelector('#ct-home >> text=Garmin: 睡眠 6.8h（スコア78）');
await page.waitForSelector('#ct-home >> text=昨日 9,876');  // ヘルスケアの歩数（Garmin より優先）
await shot('12-home-garmin');
// 回復タブに歩数のグラフ（14日）
await nav('runs');
await page.click('#ct-runs [data-seg="ttab"] button[data-v="recovery"]');
await page.waitForSelector('#ct-steps-chart');
await shot('12b-steps-chart');

// 9c) サッカーの予定を貼り付けて取り込み → 練習が組み替わる
await nav('plan');
await page.click('#ct-plan [data-seg="view"] button[data-v="week"]');
// 描き直しでクリックが二重に反応しない（1回押して1週だけ進む）
await page.click('#ct-plan [data-act="next"]');
await page.click('#ct-plan [data-act="next"]');
await page.waitForSelector('#ct-plan >> text=12/14〜12/20');
await page.click('#ct-plan [data-act="this"]');
await page.waitForSelector('#ct-plan >> text=11/30〜12/6');
await page.fill('#ct-plan [data-soccer-paste]', '12/13(日) 9時半KO 練習試合 vs チームA　審判：なし 場所:グラウンドA\n1/16(土) 9-13時 練習試合 vs 未定');
await page.click('#ct-plan [data-act="import-soccer"]');
await page.waitForSelector('#ct-plan >> text=2件を取り込みました');
await page.waitForSelector('#ct-plan >> text=12/12 のロング走 → 試合がロング走の代わり');
await shot('13-soccer');
assert.equal(await page.evaluate(() => window.__conditionRepo.state.planSessions.filter((s) => s.type === 'soccer').length), 2);

// 9d) 先週のレポートは⚙からも見られる
await nav('settings');
await page.click('#page-settings [data-act="open-report"]');
await page.waitForSelector('.sheet >> text=今週の予定');
await page.click('.sheet button[data-close]:has-text("OK")');

// 9e) 練習ペースの基準（設定）
await page.waitForSelector('#page-settings >> text=練習ペースの基準');

// 9f) 今日のストレッチ（ホーム）→ 完了
await nav('home');
await page.click('#ct-home [data-act="open-stretch"]');
await page.waitForSelector('.sheet >> text=ラン前の動的ストレッチ');
await shot('15-stretch');
await page.locator('.sheet [data-act="toggle-stretch"]').first().click();
await page.waitForFunction(() => (window.__conditionRepo.state.stretchLog['2026-12-03'] ?? []).length === 1);
await page.click('.sheet [data-close]');
await nav('runs');
await page.click('#ct-runs [data-seg="ttab"] button[data-v="stretch"]');
await page.waitForSelector('#ct-runs >> text=すべてのメニュー');
// ストレッチの音声ガイド（寝る前）: 準備 → 呼吸の円 → 最後まで → 完了
await page.locator('#ct-runs details.st-routine:has-text("寝る前のストレッチ") summary').last().click();
await page.locator('#ct-runs [data-act="stretch-guide"][data-id="bedtime"]').last().click();
await page.click('.wplayer [data-wp="start"]');
await page.waitForSelector('.wplayer [data-wp-title]:has-text("腹式呼吸")');
await page.click('.wplayer [data-wp="skip"]');
await page.waitForSelector('.wplayer .breath-ball');
await page.waitForTimeout(500);
await shot('15b-stretch-guide');
for (let i = 0; i < 40 && !(await page.$('.wplayer [data-wp="record"]')); i++) await page.click('.wplayer [data-wp="skip"]');
await page.click('.wplayer [data-wp="record"]');
await page.waitForFunction(() => (window.__conditionRepo.state.stretchLog['2026-12-03'] ?? []).includes('bedtime'));
await page.click('#ct-runs [data-seg="ttab"] button[data-v="run"]');

// 9g) 足の痛みを記録した日は、筋トレを足をかばう形にする
await page.evaluate(() => { const r = window.__conditionRepo; const t = r.today(); r.state.recovery[t] = { ...(r.state.recovery[t] ?? {}), painLevel: 2, painLocation: 'foot' }; r.state.strength = r.state.strength.filter((x) => x.date !== t); r.persist(); });
await nav('home');
await page.waitForSelector('#ct-home >> text=（足をかばう）');
await page.waitForSelector('#ct-home >> text=プッシュアップ（膝つき）');
await shot('01h-foot-pain');
await page.evaluate(() => { const r = window.__conditionRepo; r.state.recovery[r.today()].painLevel = 0; r.persist(); });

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
