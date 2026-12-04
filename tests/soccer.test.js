import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSoccerSchedule, arrangeAroundSoccer, describeChanges } from '../js/core/soccer.js';
import { generatePlan, mergeRegeneratedPlan, weekPlanSummary, sessionStatus } from '../js/core/plan.js';
import { DEFAULT_SETTINGS, RUN_TYPES } from '../js/core/config.js';
import { addDays } from '../js/core/date.js';
import { Repo } from '../js/data/repo.js';
import { dayTypeFor } from '../js/core/nutrition.js';
import { validatePlanSession } from '../js/core/validation.js';

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }

// チームの予定表の形式（対戦相手・場所はテスト用の仮の文字）
const PASTE = `12/13(日) 9時半KO 練習試合 vs チームA　審判：なし 場所:グラウンドA
1/16(土) 9-13時 練習試合 vs 未定　審判：なし 場所:グラウンドB 集合:8時半
1/24(日) 13時30分KO PO1節 vs チームC　審判：なし 場所:グラウンドC
見出しなど関係ない行`;

test('予定表の貼り付けを解析（年またぎ・余計な行・過去の予定）', () => {
  const ev = parseSoccerSchedule(PASTE, '2026-12-01');
  assert.deepEqual(ev.map((e) => e.date), ['2026-12-13', '2027-01-16', '2027-01-24']);
  assert.equal(ev[0].title, '9時半KO 練習試合 vs チームA');
  assert.match(ev[1].detail, /場所:グラウンドB/);
  assert.equal(parseSoccerSchedule('11/20(金) 練習', '2026-12-01').length, 0, '過去の予定は除く');
  assert.equal(parseSoccerSchedule('2027/2/7(日) 10時KO 公式戦', '2026-12-01')[0].date, '2027-02-07');
});

function planWithMatches() {
  const plan = generatePlan({ startDate: '2026-11-30', raceDate: '2027-01-31', racePaceSec: 5400 / 21.0975, weekdays: DEFAULT_SETTINGS.training.weekdays });
  const matches = parseSoccerSchedule(PASTE, '2026-12-01').map((e, i) => ({ id: `m${i}`, ...e, type: 'soccer', distanceKm: 0, status: null, generated: false, edited: true }));
  return arrangeAroundSoccer([...plan, ...matches], '2026-12-01');
}

test('試合に合わせた組み替え: 試合の日は走らず、前日のロング走は前倒し', () => {
  const { sessions, changes } = planWithMatches();
  const on = (d) => sessions.filter((s) => s.date === d).map((s) => s.type);
  // 12/13(日) 試合: 任意のリカバリーは外れ、前日 12/12(土) のロング走は 12/10(木) へ
  assert.deepEqual(on('2026-12-13'), ['soccer']);
  assert.deepEqual(on('2026-12-12'), []);
  assert.deepEqual(on('2026-12-10'), ['long']);
  assert.equal(sessions.find((s) => s.date === '2026-12-10').moved.from, '2026-12-12');
  // 1/16(土) 試合: 当日のロング走（特異期の 18km）は 1/14(木) へ
  assert.deepEqual(on('2027-01-16'), ['soccer']);
  assert.deepEqual(on('2027-01-14'), ['long']);
  // 1/24(日) 試合: 前日 1/23(土) のロング走は 1/21(木) へ
  assert.deepEqual(on('2027-01-24'), ['soccer']);
  assert.deepEqual(on('2027-01-21'), ['long']);
  assert.ok(describeChanges(changes).some((t) => t.includes('12/12 のロング走 → 12/10 に移動')));
});

test('組み替え後もハードな練習（ポイント・ロング・試合）が連日にならない', () => {
  const { sessions } = planWithMatches();
  const hard = new Set(sessions.filter((s) => RUN_TYPES[s.type]?.hard && s.type !== 'race' || s.type === 'soccer').map((s) => s.date));
  for (const d of hard) assert.ok(!hard.has(addDays(d, 1)), `${d} と翌日がどちらもハード`);
});

test('同じ組み替えを2回しても変わらない／再生成しても移動元に予定が戻らない', () => {
  const { sessions } = planWithMatches();
  const again = arrangeAroundSoccer(sessions, '2026-12-01');
  assert.equal(again.changes.length, 0);
  const regen = generatePlan({ startDate: '2026-11-30', raceDate: '2027-01-31', racePaceSec: 5400 / 21.0975, weekdays: DEFAULT_SETTINGS.training.weekdays });
  const merged = arrangeAroundSoccer(mergeRegeneratedPlan(sessions, regen, '2026-12-01'), '2026-12-01').sessions;
  assert.equal(merged.filter((s) => s.date === '2026-12-12').length, 0, '移動元（土）にロング走が復活しない');
  assert.equal(merged.filter((s) => s.date === '2026-12-10').length, 1);
});

test('移せる日がなければ軽いジョグに変える', () => {
  const s = (date, type, km = 8, extra = {}) => ({ id: date + type, date, type, distanceKm: km, title: type, status: null, ...extra });
  // 月〜土まですべて予定あり、日曜に試合 → 土曜のロング走は移せない
  const week = [s('2026-12-07', 'easy'), s('2026-12-08', 'interval'), s('2026-12-09', 'easy'), s('2026-12-10', 'easy'), s('2026-12-11', 'easy'), s('2026-12-12', 'long', 16), { ...s('2026-12-13', 'soccer', 0), title: '試合' }];
  const { sessions, changes } = arrangeAroundSoccer(week, '2026-12-01');
  const sat = sessions.find((x) => x.date === '2026-12-12');
  assert.equal(sat.type, 'easy');
  assert.equal(sat.distanceKm, 10);
  assert.equal(changes[0].type, 'eased');
});

test('サッカーは週の目標距離・回数に含めず、栄養はポイント練習並み', () => {
  const { sessions } = planWithMatches();
  const w = weekPlanSummary(sessions, [], '2026-12-13', '2026-12-01');
  assert.equal(w.plannedRuns, 4, '主練習4回（試合は含めない）');
  assert.equal(sessionStatus(sessions.find((x) => x.type === 'soccer'), [], '2026-12-14'), 'done');
  assert.equal(dayTypeFor({ type: 'soccer' }), 'quality');
  assert.ok(validatePlanSession({ date: '2026-12-13', type: 'soccer', title: '試合' }).ok, '距離なしで登録できる');
});

test('Repo: 貼り付けで取り込み、同じ日の試合は重複しない', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  const r1 = repo.importSoccer(PASTE);
  assert.equal(r1.added, 3);
  assert.ok(r1.changes.length >= 3);
  const r2 = repo.importSoccer(PASTE);
  assert.equal(r2.added, 0);
  assert.equal(r2.skipped, 3);
  repo.regeneratePlan();
  assert.equal(repo.state.planSessions.filter((s) => s.type === 'soccer').length, 3, '再生成しても試合は残る');
  assert.equal(repo.state.planSessions.filter((s) => s.date === '2026-12-12').length, 0);
});

test('試合の翌日の任意ランは外す', () => {
  const { sessions } = planWithMatches();
  assert.equal(sessions.filter((s) => s.date === '2027-01-17').length, 0, '1/16(土) 試合の翌日');
});

test('ロング走を毎週20km（土日だけ）にしたとき、土日にサッカーがある週はロング走を平日に移さず、試合を代わりにする', () => {
  const plan = generatePlan({ startDate: '2026-11-30', raceDate: '2027-01-31', racePaceSec: 256, weekdays: DEFAULT_SETTINGS.training.weekdays, longKm: 20 });
  assert.equal(plan.find((s) => s.date === '2026-12-12').distanceKm, 20, '土曜は20km');
  plan.push({ id: 'm', date: '2026-12-13', type: 'soccer', distanceKm: 0, title: '試合', generated: false, edited: true, status: null });
  const { sessions, changes } = arrangeAroundSoccer(plan, '2026-12-03');
  const wk = sessions.filter((s) => s.date >= '2026-12-07' && s.date <= '2026-12-13');
  assert.ok(!wk.some((s) => s.type === 'long'), 'ロング走なし');
  assert.ok(wk.every((s) => !s.moved), '平日に移さない');
  assert.match(describeChanges(changes).join(), /12\/12 のロング走 → 試合がロング走の代わり/);
  // 計画どおり（距離を決めていない）なら、これまでどおり平日に移す
  const plain = generatePlan({ startDate: '2026-11-30', raceDate: '2027-01-31', racePaceSec: 256, weekdays: DEFAULT_SETTINGS.training.weekdays });
  plain.push({ id: 'm', date: '2026-12-13', type: 'soccer', distanceKm: 0, title: '試合', generated: false, edited: true, status: null });
  assert.equal(arrangeAroundSoccer(plain, '2026-12-03').sessions.find((s) => s.moved?.from === '2026-12-12').date, '2026-12-10');
});

test('Repo: サッカーを取り込んだあとにロング走を毎週20kmにすると、移していたロング走も組み替え直す', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-03');
  repo.setLongKm(null);
  repo.importSoccer('12/13(日) 練習試合');
  assert.equal(repo.state.planSessions.find((s) => s.moved?.from === '2026-12-12')?.date, '2026-12-10', '最初は木曜へ移す');
  repo.setLongKm(20);
  const wk = repo.state.planSessions.filter((s) => s.date >= '2026-12-07' && s.date <= '2026-12-13');
  assert.ok(!wk.some((s) => s.type === 'long'), '平日のロング走はなくなる');
  repo.setLongKm(null);
  assert.equal(repo.state.planSessions.find((s) => s.moved?.from === '2026-12-12')?.date, '2026-12-10', '戻すと平日へ');
});

test('平日に走れる距離を決めると、平日の予定（サッカーで移した予定も）はその距離まで', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-03');
  repo.setLongKm(null);
  repo.setWeekdayMaxKm(null);
  assert.equal(repo.state.planSessions.find((s) => s.date === '2027-01-05').distanceKm, 11);
  repo.importSoccer('12/13(日) 練習試合\n1/16(土) 試合');
  repo.setWeekdayMaxKm(10);
  const ps = repo.state.planSessions.filter((s) => s.date >= '2026-12-03');
  const weekday = (d) => { const w = new Date(d).getUTCDay(); return w >= 1 && w <= 5; };
  assert.ok(ps.filter((s) => weekday(s.date)).every((s) => s.distanceKm <= 10), '平日は10kmまで');
  assert.equal(ps.find((s) => s.date === '2027-01-05').distanceKm, 10, '閾値走 11km → 10km');
  assert.equal(ps.find((s) => s.moved?.from === '2026-12-12').distanceKm, 10, 'サッカーで平日に移したロング走も10km');
  assert.equal(ps.find((s) => s.date === '2026-12-19').distanceKm, 16, '土曜はそのまま');
  repo.setWeekdayMaxKm(null);
  assert.equal(repo.state.planSessions.find((s) => s.date === '2027-01-05').distanceKm, 11, '戻せる');
});
