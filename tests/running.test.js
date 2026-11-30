import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  paceSecPerKm, fmtPace, fmtDuration, parseDuration, summarizeWeek, weeklyTotals, monthlyTotals,
  typeBreakdown, distanceBucket, personalBests, predictHalf, consecutiveRunDays, acuteChronicRatio, riegel, paceSeries,
} from '../js/core/running.js';

const run = (date, km, sec, extra = {}) => ({ id: date + km, date, distanceKm: km, durationSec: sec, type: 'easy', ...extra });

test('ペース計算と表示', () => {
  assert.equal(fmtPace(paceSecPerKm(21.0975, 5400)), '4:16');
  assert.equal(fmtPace(299.6), '5:00');
  assert.equal(fmtDuration(5399), '1:29:59');
  assert.equal(fmtDuration(2730), '45:30');
  assert.equal(paceSecPerKm(0, 100), null);
});

test('parseDuration', () => {
  assert.equal(parseDuration('45:30'), 2730);
  assert.equal(parseDuration('1:32:10'), 5530);
  assert.equal(parseDuration('45'), 2700);
  assert.equal(parseDuration('45:70'), null);
  assert.equal(parseDuration('abc'), null);
  assert.equal(parseDuration(''), null);
});

test('週間・月間集計', () => {
  const runs = [run('2026-11-30', 8, 2800), run('2026-12-02', 6, 2100), run('2026-12-06', 14, 4500), run('2026-12-07', 5, 1700)];
  const w = summarizeWeek(runs, '2026-12-03');
  assert.equal(w.count, 3);
  assert.equal(w.distanceKm, 28);
  const wt = weeklyTotals(runs, '2026-12-08', 2);
  assert.deepEqual(wt.map((x) => x.distanceKm), [28, 5]);
  const mt = monthlyTotals(runs);
  assert.deepEqual(mt.map((x) => [x.month, x.distanceKm]), [['2026-11', 8], ['2026-12', 25]]);
});

test('練習内容の割合と距離帯', () => {
  const runs = [run('2026-12-01', 6, 2000), run('2026-12-02', 10, 2500, { type: 'threshold' }), run('2026-12-03', 4, 1300)];
  const tb = typeBreakdown(runs);
  assert.equal(tb[0].type, 'easy');
  assert.equal(tb[0].pct, 50);
  assert.equal(distanceBucket(4.9), 'short');
  assert.equal(distanceBucket(10), 'long');
  assert.equal(distanceBucket(21), 'xlong');
  assert.equal(paceSeries(runs, { type: 'easy' }).length, 2);
});

test('距離帯別ベストと最長', () => {
  const runs = [run('2026-12-01', 5, 1250), run('2026-12-02', 10, 2600), run('2026-12-03', 16, 4800)];
  const { bests, longest } = personalBests(runs);
  assert.equal(bests.find((b) => b.id === '5k').pace, 250);
  assert.equal(bests.find((b) => b.id === '10k').pace, 260);
  assert.equal(bests.find((b) => b.id === 'half').run, null);
  assert.equal(longest.distanceKm, 16);
});

test('ハーフ予測は RPE7以上 or レースのみ', () => {
  const runs = [run('2026-12-01', 10, 2400, { rpe: 5 }), run('2026-12-02', 10, 2500, { rpe: 8, type: 'threshold' })];
  const p = predictHalf(runs, '2026-12-10');
  assert.equal(p.basedOn.date, '2026-12-02');
  assert.equal(Math.round(p.timeSec), Math.round(riegel(10, 2500, 21.0975)));
});

test('連続ラン日数', () => {
  const runs = [run('2026-12-01', 5, 1500), run('2026-12-02', 5, 1500), run('2026-12-03', 5, 1500)];
  assert.equal(consecutiveRunDays(runs, '2026-12-03'), 3);
  assert.equal(consecutiveRunDays(runs, '2026-12-04'), 3);
  assert.equal(consecutiveRunDays(runs, '2026-12-05'), 0);
});

test('ACWR: 履歴が3週未満は null、急増で >1.5', () => {
  assert.equal(acuteChronicRatio([run('2026-12-01', 5, 1800)], '2026-12-05'), null);
  const runs = [];
  for (let i = 0; i < 21; i += 3) runs.push(run(`2026-11-${String(1 + i).padStart(2, '0')}`, 5, 1800));
  for (let d = 24; d <= 30; d++) runs.push(run(`2026-11-${d}`, 10, 3600, { rpe: 6 }));
  assert.ok(acuteChronicRatio(runs, '2026-11-30') > 1.5);
});
