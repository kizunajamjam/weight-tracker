import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vdotFromRace, raceTimeFromVdot, vo2maxFromRun, maxHeartRate, estimateFitness, trainingZones, paceRangeFor } from '../js/core/fitness.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const run = (date, km, sec, avgHr, maxHr, type = 'easy') => ({ date, distanceKm: km, durationSec: sec, avgHr, maxHr, type });

test('VDOT は Daniels の表と一致（±1%）', () => {
  assert.equal(Math.round(vdotFromRace(21097.5, 5400)), 51);
  const hm50 = raceTimeFromVdot(50, 21097.5);
  assert.ok(Math.abs(hm50 - (91 * 60 + 35)) < 60, `${hm50}`); // 表: 1:31:35
  const k5 = raceTimeFromVdot(50, 5000);
  assert.ok(Math.abs(k5 - (19 * 60 + 57)) < 15, `${k5}`); // 表: 19:57
});

test('心拍とペースからの VO2max 推定（一定ペースのランのみ）', () => {
  // 10km を 55分、平均心拍 150 / 最大 190（約79%）→ 40 台後半
  const v = vo2maxFromRun(run('2026-11-30', 10, 3300, 150, 165), 190);
  assert.ok(v > 42 && v < 55, `${v}`);
  assert.equal(vo2maxFromRun(run('2026-11-30', 10, 3300, 150, 165, 'interval'), 190), null, 'インターバルは除外');
  assert.equal(vo2maxFromRun(run('2026-11-30', 3, 900, 150, 165), 190), null, '20分未満は除外');
  assert.equal(vo2maxFromRun(run('2026-11-30', 10, 3300, null, null), 190), null);
});

test('最大心拍: 設定を優先、記録が3本未満なら推定しない', () => {
  assert.equal(maxHeartRate([], 188).value, 188);
  assert.equal(maxHeartRate([run('d', 5, 1800, 140, 180)]), null);
  assert.equal(maxHeartRate([180, 185, 176].map((m) => run('d', 5, 1800, 140, m))).value, 185);
});

test('走力の推定: Garmin の VO2max と心拍の推定の遅いほう（安全側）、asOf より後のデータは使わない', () => {
  const runs = [
    run('2026-11-20', 10, 3300, 150, 188), run('2026-11-24', 12, 4000, 148, 186), run('2026-11-27', 8, 2600, 152, 190),
    run('2026-12-02', 10, 2700, 175, 195, 'threshold'), // asOf より後（使われない）
  ];
  const g = { '2026-11-29': { vo2max: 52 } };
  const f = estimateFitness({ runs, garminDaily: g, asOf: '2026-11-29' });
  assert.equal(f.source, 'both');
  assert.equal(f.garminVo2, 52);
  assert.equal(f.hrRuns, 3);
  assert.equal(f.hrMax, 190, '12/2 の 195 は含まない');
  assert.ok(f.halfTimeSec > 80 * 60 && f.halfTimeSec < 110 * 60, `${f.halfTimeSec}`);
  assert.equal(estimateFitness({ runs: [], garminDaily: {}, asOf: '2026-11-29' }), null);
  assert.equal(f.vdot, Math.round(Math.min(52, f.hrVo2) * 10) / 10);
  assert.equal(f.confidence, 'actual');
  const gOnly = estimateFitness({ runs: [], garminDaily: g, asOf: '2026-11-29' });
  assert.equal(gOnly.source, 'garmin');
  assert.equal(gOnly.confidence, 'theory', 'Garmin の VO2max だけなら理論値（参考）');
});

test('今週の練習ペース: 実際のランからの推定だけを使い、目標ペースより速くしない', () => {
  const goal = 5400 / 21.0975;
  // 遅めの実力（心拍が高い）のラン3本 → 練習ペースは目標より遅くなる
  const slowRuns = [run('2026-11-20', 8, 2880, 160, 185), run('2026-11-24', 8, 2850, 158, 184), run('2026-11-27', 10, 3600, 162, 186)];
  const state = { settings: clone(DEFAULT_SETTINGS), runs: slowRuns, garmin: { data: { daily: { '2026-11-29': { vo2max: 53 } } } } };
  const tz = trainingZones(state, '2026-12-02');
  assert.equal(tz.fitness.confidence, 'actual');
  assert.equal(tz.adaptive, true);
  assert.ok(tz.basisPace > goal + 10, '実力が目標より遅いので練習ペースも遅く');
  assert.ok(tz.zones.threshold[0] > goal, '閾値走が大会ペースより速すぎない');
  assert.deepEqual(tz.zones.race.map(Math.round), [Math.round(goal - 2), Math.round(goal + 2)], '大会ペースは目標のまま');
  assert.ok(tz.fitness.vdot < 53, 'Garmin の 53 より遅い実際の推定を採用');
  // Garmin の VO2max だけ（理論値）なら、練習ペースは目標から
  const theory = { settings: clone(DEFAULT_SETTINGS), runs: [], garmin: { data: { daily: { '2026-11-29': { vo2max: 53 } } } } };
  const tzT = trainingZones(theory, '2026-12-02');
  assert.equal(tzT.fitness.confidence, 'theory');
  assert.equal(tzT.adaptive, false);
  assert.equal(tzT.basisPace, goal);
  // 実力が目標より速くても、目標ペースより速い練習にはしない
  const fastRuns = [run('2026-11-20', 10, 2400, 140, 190), run('2026-11-24', 10, 2400, 140, 190), run('2026-11-27', 10, 2400, 140, 190)];
  const tzF = trainingZones({ settings: clone(DEFAULT_SETTINGS), runs: fastRuns, garmin: null }, '2026-12-02');
  assert.ok(tzF.fitness.racePaceSec < goal);
  assert.equal(tzF.basisPace, goal);
  // 週の途中では変わらない・翌週に反映
  const before = tz.basisPace;
  state.runs.push(run('2026-12-01', 10, 2500, 140, 186), run('2026-12-02', 10, 2500, 140, 186), run('2026-12-03', 10, 2500, 140, 186));
  assert.equal(trainingZones(state, '2026-12-06').basisPace, before);
  assert.ok(trainingZones(state, '2026-12-07').basisPace < before, '翌週に反映');
  // 最初の週（先週までのデータがない）は今日までのデータで推定
  const first = { settings: clone(DEFAULT_SETTINGS), runs: [], garmin: { data: { daily: { '2026-12-01': { vo2max: 50 } } } } };
  assert.equal(trainingZones(first, '2026-12-02').asOf, '2026-12-02');
  // オフにすると目標ペース
  state.settings.training.adaptivePace = false;
  assert.equal(trainingZones(state, '2026-12-02').basisPace, goal);
  assert.deepEqual(paceRangeFor({ type: 'rest', paceRange: null }, tz), null);
  assert.deepEqual(paceRangeFor({ type: 'other', paceRange: [1, 2] }, tz), [1, 2]);
});
