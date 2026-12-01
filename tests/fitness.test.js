import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vdotFromRace, raceTimeFromVdot, isMaxEffort, estimateFitness, trainingZones, paceRangeFor } from '../js/core/fitness.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';
import { inferRunType } from '../js/core/garmin.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const run = (date, km, sec, extra = {}) => ({ date, distanceKm: km, durationSec: sec, type: 'easy', ...extra });
const GOAL = 5400 / 21.0975;

test('VDOT は Daniels の表と一致', () => {
  assert.equal(Math.round(vdotFromRace(21097.5, 5400)), 51);
  assert.ok(Math.abs(raceTimeFromVdot(50, 21097.5) - (91 * 60 + 35)) < 60); // 表: 1:31:35
  assert.ok(Math.abs(raceTimeFromVdot(50, 5000) - (19 * 60 + 57)) < 15);    // 表: 19:57
});

test('全力に近い記録だけを使う（レース・きつさ8以上、3km・12分以上）', () => {
  assert.ok(isMaxEffort(run('d', 5, 1500, { type: 'race' })));
  assert.ok(isMaxEffort(run('d', 5, 1500, { rpe: 8 })));
  assert.ok(!isMaxEffort(run('d', 5, 1500, { rpe: 7 })), '普段の練習は使わない');
  assert.ok(!isMaxEffort(run('d', 2, 500, { type: 'race' })), '短すぎる記録は使わない');
});

test('今の実力: 直近8週の全力の記録のうち一番よいものをハーフに換算', () => {
  const runs = [
    run('2026-11-01', 5, 1500, { type: 'race' }),              // 5km 25:00
    run('2026-11-20', 5, 1380, { rpe: 9 }),                    // 5km 23:00（これが最高）
    run('2026-11-25', 10, 3000),                               // ジョグ（使わない）
    run('2026-12-02', 5, 1200, { type: 'race' }),              // asOf より後（使わない）
    run('2026-09-01', 5, 1100, { type: 'race' }),              // 8週より前（使わない）
  ];
  const f = estimateFitness({ runs, asOf: '2026-11-29' });
  assert.equal(f.basedOn.date, '2026-11-20');
  assert.equal(f.count, 2);
  assert.ok(Math.abs(f.halfTimeSec - raceTimeFromVdot(vdotFromRace(5000, 1380), 21097.5)) <= 1);
  assert.ok(f.halfTimeSec > 105 * 60 && f.halfTimeSec < 112 * 60, `${f.halfTimeSec / 60}`); // 5km 23:00 ≒ ハーフ 1:47 前後
  assert.equal(estimateFitness({ runs: [run('2026-11-25', 10, 3000)], asOf: '2026-11-29' }), null, '全力の記録がなければ推定しない');
});

test('今週の練習ペース: 実力が目標より遅いときだけ遅くし、大会ペースは目標のまま', () => {
  const state = { settings: clone(DEFAULT_SETTINGS), runs: [run('2026-11-20', 5, 1380, { rpe: 9 })] };
  const tz = trainingZones(state, '2026-12-02');
  assert.equal(tz.adaptive, true);
  assert.ok(tz.basisPace > GOAL + 10);
  assert.ok(tz.zones.threshold[0] > GOAL, '閾値走が大会ペースより速すぎない');
  assert.deepEqual(tz.zones.race.map(Math.round), [Math.round(GOAL - 2), Math.round(GOAL + 2)]);
  // 実力が目標より速くても、目標より速い練習にはしない
  const fast = trainingZones({ settings: clone(DEFAULT_SETTINGS), runs: [run('2026-11-20', 10, 2300, { type: 'race' })] }, '2026-12-02');
  assert.ok(fast.fitness.racePaceSec < GOAL);
  assert.equal(fast.basisPace, GOAL);
  // 記録がなければ目標ペース
  const none = trainingZones({ settings: clone(DEFAULT_SETTINGS), runs: [] }, '2026-12-02');
  assert.equal(none.fitness, null);
  assert.equal(none.basisPace, GOAL);
  // 週の途中では変わらず、翌週に反映
  state.runs.push(run('2026-12-03', 5, 1260, { type: 'race' }));
  assert.equal(trainingZones(state, '2026-12-06').basisPace, tz.basisPace);
  assert.ok(trainingZones(state, '2026-12-07').basisPace < tz.basisPace);
  // 最初の週（先週までに記録がない）は今日までの記録で
  const first = trainingZones({ settings: clone(DEFAULT_SETTINGS), runs: [run('2026-12-01', 5, 1380, { type: 'race' })] }, '2026-12-02');
  assert.equal(first.asOf, '2026-12-02');
  // オフにすると目標ペース
  state.settings.training.adaptivePace = false;
  assert.equal(trainingZones(state, '2026-12-02').basisPace, GOAL);
  assert.deepEqual(paceRangeFor({ type: 'rest', paceRange: null }, tz), null);
  assert.deepEqual(paceRangeFor({ type: 'other', paceRange: [1, 2] }, tz), [1, 2]);
});

test('Garmin で「レース」として記録したアクティビティはレース扱い', () => {
  assert.equal(inferRunType({ distanceKm: 5, eventType: 'race' }, { type: 'easy', distanceKm: 6 }), 'race');
});

import { realisticGoal } from '../js/core/fitness.js';
test('現実的な目標の目安: 目標より3分以上遅いときだけ、残り週数に応じて控えめに', () => {
  assert.equal(realisticGoal({ halfTimeSec: 5400 + 120 }, 5400, 8), null);
  const g = realisticGoal({ halfTimeSec: 6600 }, 5400, 8); // 1:50:00 から 8週 → 4% 短縮 → 1:45:36 → 1:46
  assert.equal(g.timeSec, 106 * 60);
  assert.ok(g.gapSecPerKm > 50);
  assert.equal(realisticGoal({ halfTimeSec: 5700 }, 5400, 20).timeSec, 5472 > 5400 ? Math.round(5700 * 0.96 / 60) * 60 : 5400);
});
