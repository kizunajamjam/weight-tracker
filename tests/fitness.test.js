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

test('走力の推定: Garmin の VO2max と心拍の推定を平均、asOf より後のデータは使わない', () => {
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
  assert.equal(estimateFitness({ runs: [], garminDaily: g, asOf: '2026-11-29' }).source, 'garmin');
});

test('今週の練習ペース: 実力に合わせ、大会ペースは目標のまま。週の途中では変わらない', () => {
  const state = { settings: clone(DEFAULT_SETTINGS), runs: [], garmin: { data: { daily: { '2026-11-29': { vo2max: 46 } } } } };
  const goal = 5400 / 21.0975;
  const tz = trainingZones(state, '2026-12-02'); // 週の開始 11/30、基準は 11/29 まで
  assert.equal(tz.adaptive, true);
  assert.ok(tz.basisPace > goal + 10, '実力が目標より遅いので、練習ペースも遅くなる');
  assert.ok(tz.zones.threshold[0] > goal, '閾値走が目標の大会ペースより速すぎない');
  assert.deepEqual(tz.zones.race.map(Math.round), [Math.round(goal - 2), Math.round(goal + 2)]);
  assert.ok(tz.gapSec > 0);
  // 12/1 に VO2max が上がっても、今週（〜12/6）のペースは変わらない
  state.garmin.data.daily['2026-12-01'] = { vo2max: 55 };
  assert.equal(trainingZones(state, '2026-12-06').basisPace, tz.basisPace);
  assert.ok(trainingZones(state, '2026-12-07').basisPace < tz.basisPace, '翌週に反映');
  // 先週までのデータがなければ（最初の週）、今日までのデータで推定する
  const first = { settings: clone(DEFAULT_SETTINGS), runs: [], garmin: { data: { daily: { '2026-12-01': { vo2max: 50 } } } } };
  const tzFirst = trainingZones(first, '2026-12-02');
  assert.equal(tzFirst.asOf, '2026-12-02');
  assert.equal(tzFirst.fitness.garminVo2, 50);
  // オフにすると目標ペース
  state.settings.training.adaptivePace = false;
  assert.equal(trainingZones(state, '2026-12-02').basisPace, goal);
  assert.deepEqual(paceRangeFor({ type: 'rest', paceRange: null }, tz), null);
  assert.deepEqual(paceRangeFor({ type: 'other', paceRange: [1, 2] }, tz), [1, 2]);
});
