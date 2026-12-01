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
  assert.deepEqual(z.easy, [133, 149]); // 50 + 138 × 0.6〜0.72
  assert.deepEqual(z.threshold, [163, 173]);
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
