import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlan, mergeRegeneratedPlan, sessionStatus, weekPlanSummary, weeksBeforeRace, phaseFor, paceZones } from '../js/core/plan.js';
import { DEFAULT_SETTINGS, RUN_TYPES } from '../js/core/config.js';
import { addDays, weekStart } from '../js/core/date.js';

const RACE = '2027-01-31';
const PACE = 5400 / 21.0975;
const gen = (start = '2026-11-30') => generatePlan({ startDate: start, raceDate: RACE, racePaceSec: PACE, weekdays: DEFAULT_SETTINGS.training.weekdays });

test('週ごとに主練習4回＋任意1回以内、大会日にレース', () => {
  const plan = gen();
  assert.equal(plan.at(-1).date, RACE);
  assert.equal(plan.at(-1).type, 'race');
  for (let ws = '2026-11-30'; ws < '2027-01-25'; ws = addDays(ws, 7)) {
    const week = plan.filter((s) => s.date >= ws && s.date <= addDays(ws, 6));
    assert.equal(week.filter((s) => !s.optional).length, 4, ws);
    assert.ok(week.filter((s) => s.optional).length <= 1);
  }
});

test('ハードな練習（ポイント・ロング）が連日にならない', () => {
  const plan = gen();
  const hardDates = new Set(plan.filter((s) => RUN_TYPES[s.type]?.hard).map((s) => s.date));
  for (const d of hardDates) assert.ok(!hardDates.has(addDays(d, 1)), `${d} の翌日もハード`);
});

test('大会週はボリュームが少なく、前日は軽い調整', () => {
  const plan = gen();
  const raceWeek = plan.filter((s) => s.date >= '2027-01-25' && s.date < RACE);
  const km = raceWeek.reduce((a, s) => a + s.distanceKm, 0);
  assert.ok(km <= 20, `${km}`);
  assert.equal(plan.find((s) => s.date === '2027-01-30').type, 'recovery');
});

test('weeksBeforeRace / phaseFor', () => {
  assert.equal(weeksBeforeRace('2026-11-30', RACE), 8);
  assert.equal(weeksBeforeRace('2027-01-27', RACE), 0);
  assert.equal(phaseFor('2026-12-22', RACE), '回復週');
  assert.equal(phaseFor('2027-02-01', RACE), '大会後');
});

test('paceZones: 閾値は大会ペースより速く、ジョグは遅い', () => {
  const z = paceZones(PACE);
  assert.ok(z.threshold[1] < PACE);
  assert.ok(z.easy[0] > PACE + 30);
});

test('mergeRegeneratedPlan: 過去・記録済み・編集済みは保持', () => {
  const old = gen();
  const today = '2026-12-10';
  const done = old.find((s) => s.date >= today);
  done.status = 'done';
  const edited = old.filter((s) => s.date >= today)[2];
  edited.edited = true;
  const merged = mergeRegeneratedPlan(old, gen(weekStart(today)), today);
  assert.ok(merged.some((s) => s.id === done.id));
  assert.ok(merged.some((s) => s.id === edited.id));
  assert.ok(merged.some((s) => s.id === old[0].id)); // 過去
  const dates = merged.map((s) => s.date);
  assert.equal(new Set(dates.filter((d) => d >= today)).size, dates.filter((d) => d >= today).length, '同日に重複しない');
});

test('sessionStatus: 実績から推定', () => {
  const s = { date: '2026-12-01', type: 'easy', distanceKm: 6, status: null };
  assert.equal(sessionStatus(s, [{ distanceKm: 6 }], '2026-12-02'), 'done');
  assert.equal(sessionStatus(s, [{ distanceKm: 3 }], '2026-12-02'), 'partial');
  assert.equal(sessionStatus(s, [], '2026-12-02'), 'missed');
  assert.equal(sessionStatus(s, [], '2026-12-01'), 'planned');
  assert.equal(sessionStatus({ ...s, status: 'skipped' }, [], '2026-12-02'), 'skipped');
  assert.equal(sessionStatus({ ...s, optional: true }, [], '2026-12-02'), 'rest');
  const adj = { ...s, adjustment: { applied: true, to: { type: 'rest', distanceKm: 0 } } };
  assert.equal(sessionStatus(adj, [], '2026-12-01'), 'rest');
});

test('weekPlanSummary: 目標距離（任意除く）と達成率', () => {
  const plan = gen();
  const runs = [{ date: '2026-12-01', distanceKm: 8 }, { date: '2026-12-02', distanceKm: 6 }];
  const w = weekPlanSummary(plan, runs, '2026-12-02', '2026-12-03');
  assert.equal(w.targetKm, 31); // 1週目は慣らし（ジョグ＋流し 6km）
  assert.equal(w.actualKm, 14);
  assert.equal(w.pct, 45);
  assert.equal(w.plannedRuns, 4);
});

import { weeklyVolumeCap, fitWeekToCap, PLAN_TEMPLATE_VERSION } from '../js/core/plan.js';
import { Repo } from '../js/data/repo.js';

class MemStorage2 { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }
const r = (date, km) => ({ date, distanceKm: km, durationSec: km * 330, type: 'easy' });

test('1週目は慣らし（ジョグ＋流し）、2週目に 5km タイムトライアル', () => {
  const plan = gen();
  const w1 = plan.find((s) => s.date === '2026-12-01');
  assert.equal(w1.type, 'easy');
  assert.equal(w1.title, 'ジョグ＋流し');
  const tt = plan.find((s) => s.date === '2026-12-08');
  assert.equal(tt.type, 'race');
  assert.equal(tt.distanceKm, 9, 'アップ2km＋5km＋ダウン2km');
  assert.equal(tt.tt, true);
  assert.equal(tt.title, '5kmタイムトライアル');
});

test('週の上限: 前週と直近3週平均の大きいほう × 1.2（走り始めは 18km）', () => {
  assert.equal(weeklyVolumeCap([], '2026-11-30').cap, 18);
  assert.equal(weeklyVolumeCap([r('2026-11-25', 5.3)], '2026-11-30').cap, 18);
  assert.equal(weeklyVolumeCap([r('2026-12-01', 10), r('2026-12-03', 8), r('2026-12-05', 12)], '2026-12-07').cap, 36);
  // 前週を休んでも、直近3週の平均を基準にする
  const runs = [r('2026-11-16', 30), r('2026-11-23', 30)];
  assert.equal(weeklyVolumeCap(runs, '2026-12-07').cap, 24);
});

test('上限に合わせて縮める（下限を守り、TT・サッカー・記録済みは変えない、任意は外す）', () => {
  const plan = gen();
  const { sessions, changed } = fitWeekToCap(plan, '2026-11-30', 18);
  const wk = sessions.filter((s) => s.date >= '2026-11-30' && s.date <= '2026-12-06');
  const core = wk.filter((s) => !s.optional).reduce((a, s) => a + s.distanceKm, 0);
  assert.ok(core <= 19, `${core}`);
  assert.ok(changed > 0);
  assert.ok(wk.every((s) => !s.optional), '任意のランを外す');
  assert.ok(wk.find((s) => s.type === 'long').distanceKm >= 6);
  assert.equal(wk.find((s) => s.date === '2026-12-01').scaledFrom, 6);
  // 上限より少なければ変えない
  assert.equal(fitWeekToCap(plan, '2026-11-30', 40).changed, 0);
  const tt = fitWeekToCap(plan, '2026-12-07', 10).sessions.find((s) => s.date === '2026-12-08');
  assert.equal(tt.distanceKm, 9, 'タイムトライアルは縮めない');
});

test('Repo: 週の距離の調整は週に1回・自動の調整では updatedAt を進めない', () => {
  const st = new MemStorage2();
  const repo = new Repo(st, () => '2026-12-01');
  assert.equal(repo.state.meta.volumeWeek, '2026-11-30');
  assert.equal(repo.state.meta.volumeCap.cap, 18);
  assert.equal(repo.state.meta.updatedAt, '', 'クラウドのデータを上書きしないように');
  const before = JSON.stringify(repo.state.planSessions);
  assert.equal(repo.applyWeeklyVolume(), 0, '同じ週は2回目は何もしない');
  assert.equal(JSON.stringify(repo.state.planSessions), before);
});

test('Repo: ひな形が古い計画は、未着手の分だけ作り直す（サッカー・記録済みは残す）', () => {
  const st = new MemStorage2();
  const repo = new Repo(st, () => '2026-12-01');
  repo.importSoccer('12/13(日) 試合');
  repo.state.planSessions.find((s) => s.date === '2026-12-02').status = 'done';
  repo.state.meta.planTemplateVersion = 1;
  repo.state.planSessions.find((s) => s.date === '2026-12-08').type = 'interval'; // 古いひな形の内容
  repo.persist();
  const repo2 = new Repo(st, () => '2026-12-01');
  assert.equal(repo2.state.meta.planTemplateVersion, PLAN_TEMPLATE_VERSION);
  assert.equal(repo2.state.planSessions.find((s) => s.date === '2026-12-08').type, 'race');
  assert.ok(repo2.state.planSessions.some((s) => s.type === 'soccer' && s.date === '2026-12-13'));
  assert.equal(repo2.state.planSessions.find((s) => s.date === '2026-12-02').status, 'done');
});

test('回復週・調整期は前週の実績の8割まで／サッカーで移したロング走も縮める', () => {
  const runs = [r('2026-12-15', 10), r('2026-12-16', 10), r('2026-12-19', 10)];
  assert.equal(weeklyVolumeCap(runs, '2026-12-21', { lighter: true }).cap, 24);
  assert.equal(weeklyVolumeCap(runs, '2026-12-21').cap, 36);
  const plan = gen().map((s) => (s.date === '2026-12-12' ? { ...s, date: '2026-12-10', edited: true, moved: { from: '2026-12-12', reason: 'サッカー' } } : s));
  const { sessions } = fitWeekToCap(plan, '2026-12-07', 22);
  assert.ok(sessions.find((s) => s.date === '2026-12-10').distanceKm < 14, '移動したロング走も縮める');
});

test('週の途中で上限をかけても、今日より前の予定は変えない', () => {
  const plan = gen();
  const { sessions } = fitWeekToCap(plan, '2026-11-30', 18, '2026-12-03');
  const tue = sessions.find((s) => s.date === '2026-12-01');
  assert.equal(tue.distanceKm, plan.find((s) => s.date === '2026-12-01').distanceKm, '火曜（過去）はそのまま');
  assert.equal(tue.scaledFrom, undefined);
  const week = sessions.filter((s) => s.date >= '2026-11-30' && s.date <= '2026-12-06' && !s.optional);
  assert.ok(week.reduce((a, s) => a + s.distanceKm, 0) <= 18 + 3, '残りの日で上限に合わせる');
});

test('Repo: 実績に合わせて減らさない設定にすると、計画どおりの距離に戻る（オンで再び減らす）', () => {
  const repo = new Repo(new MemStorage2(), () => '2026-12-01');
  const wk = () => repo.state.planSessions.filter((s) => s.date >= '2026-12-01' && s.date <= '2026-12-06');
  assert.ok(wk().some((s) => s.scaledFrom), '最初は減らしている');
  repo.setFollowActual(false);
  assert.equal(repo.state.settings.training.followActual, false);
  assert.ok(wk().every((s) => !s.scaledFrom), '減らした予定がなくなる');
  assert.equal(wk().find((s) => s.date === '2026-12-01').distanceKm, 6, '元の距離');
  assert.ok(wk().some((s) => s.optional), '任意のランも戻る');
  assert.equal(repo.state.meta.volumeCap.mode, 'off');
  repo.setFollowActual(true);
  assert.ok(wk().some((s) => s.scaledFrom), 'オンに戻すと再び減らす');
  assert.notEqual(repo.state.meta.volumeCap.mode, 'off');
});

test('ロング走の距離を決めると、毎週その距離（回復週は8割・大会前は計画どおり）で、週の距離を減らすときも縮めない', () => {
  const repo = new Repo(new MemStorage2(), () => '2026-12-03');
  repo.setLongKm(20);
  const longs = repo.state.planSessions.filter((s) => s.type === 'long' && s.date >= '2026-12-03');
  const byDate = Object.fromEntries(longs.map((s) => [s.date, s.distanceKm]));
  assert.equal(byDate['2026-12-05'], 20, '今週も 20km（実績に合わせて減らす週でも）');
  assert.equal(byDate['2026-12-12'], 20);
  assert.equal(byDate['2026-12-26'], 16, '回復週は8割');
  assert.equal(byDate['2027-01-23'], 13, '大会前の調整期は計画どおり');
  const fri = repo.state.planSessions.find((s) => s.date === '2026-12-04');
  assert.ok(fri.distanceKm < 6, 'ほかのランを短くする');
  repo.setLongKm(null);
  assert.equal(repo.state.planSessions.find((s) => s.date === '2026-12-12').distanceKm, 14, '計画どおりに戻る');
});

test('既定: ロング走は土日に毎週20km・平日は10kmまで。前のデータ（未選択）にも入り、選んだ値は変えない', async () => {
  const { migrate } = await import('../js/data/storage.js');
  const repo = new Repo(new MemStorage2(), () => '2026-12-04');
  assert.equal(repo.state.settings.training.longKm, 20);
  assert.equal(repo.state.settings.training.weekdayMaxKm, 10);
  assert.equal(repo.state.planSessions.find((s) => s.date === '2026-12-12').distanceKm, 20);
  const old = JSON.parse(JSON.stringify(repo.state));
  old.settings.training.longKm = null; old.settings.training.weekdayMaxKm = null; delete old.settings.training.prefsVersion;
  const m = migrate(old, '2026-12-04').state.settings.training;
  assert.equal(m.longKm, 20, '未選択（null）には新しい既定値');
  assert.equal(m.weekdayMaxKm, 10);
  old.settings.training.longKm = 18; delete old.settings.training.prefsVersion;
  assert.equal(migrate(old, '2026-12-04').state.settings.training.longKm, 18, '選んだ値はそのまま');
  const chosen = migrate(old, '2026-12-04').state; chosen.settings.training.longKm = null;
  assert.equal(migrate(chosen, '2026-12-04').state.settings.training.longKm, null, '一度入れたあとに「計画どおり」を選んだら、そのまま');
});

test('足の痛みを記録した日は、ロング走を休みに替える案と、足をかばう筋トレを出す', async () => {
  const { buildDashboard } = await import('../js/core/summary.js');
  const repo = new Repo(new MemStorage2(), () => '2026-12-05');
  let vm = buildDashboard(repo.state, '2026-12-05');
  assert.equal(vm.training.effective.type, 'long');
  assert.equal(vm.strength.plan, null);
  repo.upsertRecovery('2026-12-05', { painLevel: '1', painLocation: 'foot' });
  vm = buildDashboard(repo.state, '2026-12-05');
  assert.equal(vm.adjustment.to.type, 'rest', '違和感でも、ジョグにせず休み');
  assert.equal(vm.strength.plan.key, 'baseBPlusFoot');
  assert.equal(vm.strength.footPain, true);
});
