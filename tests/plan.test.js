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
  assert.equal(w.targetKm, 33);
  assert.equal(w.actualKm, 14);
  assert.equal(w.pct, 42);
  assert.equal(w.plannedRuns, 4);
});
