import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toSeries, windowAverage, movingAverage, currentTrend, classifyLossRate, forecast,
  planWeightAt, buildDesiredPlan, evaluatePlan, suggestSafePlan, periodSummaries, bmi,
} from '../js/core/weight.js';
import { addDays } from '../js/core/date.js';

const mk = (start, values) => Object.fromEntries(values.map((w, i) => [addDays(start, i), { weight: w }]));

test('toSeries は null・不正値を除外し日付順に並べる', () => {
  const s = toSeries({ '2026-06-02': { weight: 70 }, '2026-06-01': { weight: 71 }, '2026-06-03': { weight: null, tasks: {} } });
  assert.deepEqual(s.map((p) => p.date), ['2026-06-01', '2026-06-02']);
});

test('windowAverage は暦日7日間の平均（欠測日は無視）', () => {
  const s = toSeries({ '2026-12-01': { weight: 70 }, '2026-12-05': { weight: 69 }, '2026-11-20': { weight: 80 } });
  const w = windowAverage(s, '2026-12-07');
  assert.equal(w.avg, 69.5);
  assert.equal(w.n, 2);
  assert.equal(windowAverage(s, '2026-12-30'), null);
});

test('movingAverage は記録日ごとに直近7日平均', () => {
  const s = toSeries(mk('2026-12-01', [70, 70.4, 69.6, 70, 69.8, 69.6, 69.4, 69.2]));
  const ma = movingAverage(s);
  assert.equal(ma.length, 8);
  assert.equal(ma[0].avg, 70);
  assert.equal(ma[7].n, 7);
});

test('currentTrend: 毎日0.1kg減 → 週0.7kg減', () => {
  const vals = Array.from({ length: 14 }, (_, i) => 70 - 0.1 * i);
  const s = toSeries(mk('2026-12-01', vals));
  const t = currentTrend(s, '2026-12-14');
  assert.equal(t.kgPerWeek, -0.7);
  assert.ok(t.pctPerWeek > 0.9 && t.pctPerWeek < 1.1);
});

test('currentTrend: データ不足なら null', () => {
  const s = toSeries(mk('2026-12-01', [70, 69.9, 69.8]));
  assert.equal(currentTrend(s, '2026-12-03'), null);
});

test('classifyLossRate の境界', () => {
  assert.equal(classifyLossRate(-0.5), 'gain');
  assert.equal(classifyLossRate(0.1), 'stall');
  assert.equal(classifyLossRate(0.4), 'slow');
  assert.equal(classifyLossRate(0.7), 'good');
  assert.equal(classifyLossRate(0.9), 'fast');
  assert.equal(classifyLossRate(1.5), 'too_fast');
});

test('forecast: 到達予測日と大会日の予測体重', () => {
  const f = forecast({ trend: { kgPerWeek: -0.7 }, baseWeight: 70, baseDate: '2026-12-01', targetWeight: 65, raceDate: '2027-01-31' });
  assert.equal(f.reachDate, '2027-01-20'); // 5kg / 0.1kg/日 = 50日
  assert.equal(f.weightAtRace, 63.9); // 61日 × 0.1kg
  const g = forecast({ trend: { kgPerWeek: 0.2 }, baseWeight: 70, baseDate: '2026-12-01', targetWeight: 65, raceDate: '2027-01-31' });
  assert.equal(g.reachDate, null);
});

test('buildDesiredPlan: 1か月 -4.5kg → 1か月 -1.0kg', () => {
  const ms = buildDesiredPlan('2026-11-30', 70, [{ months: 1, lossKg: 4.5 }, { months: 1, lossKg: 1 }]);
  assert.deepEqual(ms, [
    { date: '2026-11-30', weight: 70 },
    { date: '2026-12-30', weight: 65.5 },
    { date: '2027-01-30', weight: 64.5 },
  ]);
  assert.equal(planWeightAt(ms, '2026-12-15'), 67.75);
  assert.equal(planWeightAt(ms, '2026-11-01'), 70);
  assert.equal(planWeightAt(ms, '2027-03-01'), 64.5);
});

test('evaluatePlan: 希望計画の1か月目は速すぎとして警告', () => {
  const ms = buildDesiredPlan('2026-11-30', 70, [{ months: 1, lossKg: 4.5 }, { months: 1, lossKg: 1 }]);
  const ev = evaluatePlan(ms, { targetWeight: 65 });
  assert.equal(ev.segments[0].level, 'too_fast');
  assert.equal(ev.segments[1].level, 'slow');
  assert.equal(ev.level, 'too_fast');
  assert.ok(ev.warnings.some((w) => w.tone === 'danger'));
  assert.ok(ev.warnings.some((w) => w.tone === 'info')); // 64.5 < 65
});

test('suggestSafePlan: 上限 %/週 を超えない', () => {
  const r = suggestSafePlan({ startDate: '2026-11-30', startWeight: 70, targetWeight: 65, raceDate: '2027-01-31', maxPctPerWeek: 0.8 });
  const ev = evaluatePlan(r.milestones);
  for (const s of ev.segments) assert.ok(s.pctPerWeek <= 0.81, `${s.pctPerWeek}`);
  assert.equal(r.milestones.at(-1).date, '2027-01-31');
  assert.ok(r.weightAtRace > 65 && r.weightAtRace < 66.5);
  assert.equal(r.reachesTarget, false);
});

test('suggestSafePlan: 余裕があれば目標に線形で到達', () => {
  const r = suggestSafePlan({ startDate: '2026-11-30', startWeight: 67, targetWeight: 65, raceDate: '2027-01-31' });
  assert.equal(r.reachesTarget, true);
  assert.equal(r.weightAtRace, 65);
});

test('periodSummaries: 週平均と前週比', () => {
  const s = toSeries(mk('2026-11-30', [70, 70, 70, 70, 70, 70, 70, 69, 69, 69]));
  const w = periodSummaries(s, 'week');
  assert.equal(w.length, 2);
  assert.equal(w[1].change, -1);
  const m = periodSummaries(s, 'month');
  assert.equal(m.length, 2);
  assert.equal(m[1].change, -0.33); // 11月 70.0 → 12月 69.67
  const gap = periodSummaries(toSeries({ '2026-06-15': { weight: 66 }, '2026-11-23': { weight: 70 } }), 'week');
  assert.equal(gap[1].change, null, '離れた週とは比較しない');
});

test('bmi', () => {
  assert.equal(bmi(65, 169), 22.8);
});
