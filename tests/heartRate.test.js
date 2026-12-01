import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hrBasis, hrZones } from '../js/core/heartRate.js';
import { workoutSteps } from '../js/core/workout.js';
import { generatePlan, paceZones } from '../js/core/plan.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';

const daily = Object.fromEntries(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'].map((d) => [d, { restingHr: 50 }]));

test('心拍の基準: 直近120日の最高心拍と安静時心拍（理論式は使わない）', () => {
  const state = { garmin: { data: { activities: [
    { date: '2026-11-10', maxHr: 188, typeKey: 'soccer' }, { date: '2026-11-25', maxHr: 176, typeKey: 'running' },
    { date: '2026-06-01', maxHr: 199 }, // 120日より前は使わない
    { date: '2026-11-26', maxHr: 260 }, // ありえない値は使わない
  ], daily } }, runs: [] };
  const b = hrBasis(state, '2026-12-01');
  assert.deepEqual(b, { maxHr: 188, restHr: 50, maxDate: '2026-11-10' });
  const z = hrZones(b);
  assert.deepEqual(z.easy, [133, 153], 'ジョグ＝Z2（予備心拍数の 60〜75%）');
  assert.deepEqual(z.threshold, [163, 172], '閾値走＝Z4（82〜89%）');
  assert.ok(z.interval[1] <= 188);
  assert.equal(hrBasis({ garmin: { data: { activities: [], daily } }, runs: [] }, '2026-12-01'), null, '最大心拍の記録がなければ出さない');
});

test('練習の流れに心拍の目安も付く', () => {
  const plan = generatePlan({ startDate: '2026-11-30', raceDate: '2027-01-31', racePaceSec: 256, weekdays: DEFAULT_SETTINGS.training.weekdays });
  const hr = hrZones({ maxHr: 188, restHr: 50 });
  const st = workoutSteps(plan.find((s) => s.date === '2026-12-15'), '2027-01-31', paceZones(256), hr);
  assert.deepEqual(st[1].hr, hr.threshold);
  assert.deepEqual(st[0].hr, hr.easy, 'ウォームアップはジョグの心拍');
});

test('おかしな安静時心拍（7日平均が 0 など）は使わない', () => {
  const state = { garmin: { data: { activities: [{ date: '2026-11-10', maxHr: 188 }], daily: { ...daily, '2026-12-01': { restingHr: 50, restingHr7d: 0 } } } }, runs: [] };
  assert.equal(hrBasis(state, '2026-12-01').restHr, 50);
});

test('時計の心拍ゾーンをアプリと同じ区切りに（Z2 の上限＝ロング走の上限、Z4 の下限＝閾値走の下限）', async () => {
  const { garminZones } = await import('../js/core/heartRate.js');
  const b = { maxHr: 188, restHr: 50 };
  const z = garminZones(b);
  const hr = hrZones(b);
  assert.equal(z.length, 5);
  assert.equal(z[1].from, hr.easy[0], 'Z2 の下限＝ジョグの下限');
  assert.ok(Math.abs(z[2].from - hr.long[1]) <= 1, 'Z3 の下限 ≒ ロング走の上限');
  assert.equal(z[3].from, hr.threshold[0], 'Z4 の下限＝閾値走の下限');
  assert.equal(z[4].to, 188);
  for (let i = 0; i < 4; i++) assert.equal(z[i].to + 1, z[i + 1].from, '切れ目なく続く');
});

test('タイムトライアルの心拍から LTHR を出し、それを基準にゾーンを作る（アプリ全体で同じ）', async () => {
  const { hrModel, estimateLthr } = await import('../js/core/heartRate.js');
  const base = { garmin: { data: { activities: [{ date: '2026-11-10', maxHr: 188 }], daily } } };
  assert.equal(hrModel({ ...base, runs: [] }, '2026-12-01').method, 'hrr', 'タイムトライアル前は予備心拍数');
  const tt = { date: '2026-12-08', type: 'race', distanceKm: 5, durationSec: 22 * 60, avgHr: 176 };
  const st = { ...base, runs: [tt] };
  assert.equal(estimateLthr(st, '2026-12-09', { maxHr: 188, restHr: 50 }).lthr, 167, '22分の平均 176 × 0.95');
  const m = hrModel(st, '2026-12-09');
  assert.equal(m.method, 'lthr');
  assert.deepEqual(m.zones.map((z) => z.from), [125, 142, 150, 159, 167]);
  assert.deepEqual(m.targets.threshold, [159, 166], '閾値走＝Z4（LTHR の 95〜99%）');
  assert.deepEqual(m.targets.easy, [142, 149], 'ジョグ＝Z2（LTHR の 85〜89%）');
  // 推定がおかしければ使わない（最大心拍に近すぎる）
  assert.equal(estimateLthr({ runs: [{ ...tt, avgHr: 196 }] }, '2026-12-09', { maxHr: 188, restHr: 50 }), null);
});
