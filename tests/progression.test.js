import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressionFor } from '../js/core/progression.js';
import { weeklyVolumeCap } from '../js/core/plan.js';

const WS = '2026-12-14';
const sessions = [{ date: '2026-12-08', type: 'easy', distanceKm: 6 }, { date: '2026-12-12', type: 'long', distanceKm: 10 }];
const runs = [{ date: '2026-12-08', distanceKm: 6 }, { date: '2026-12-12', distanceKm: 10 }];
const base = (over = {}) => ({ settings: { training: {}, weightPlan: { milestones: [] } }, planSessions: sessions, runs, recovery: {}, weights: {}, ...over });

test('予定をこなせてサインがなければ攻めモード（+30%・最大+8km）', () => {
  const p = progressionFor(base(), WS);
  assert.equal(p.mode, 'aggressive');
  assert.equal(p.factor, 1.3);
  const big = [{ date: '2026-12-09', distanceKm: 40 }];
  assert.equal(weeklyVolumeCap(big, WS, p).cap, 48, '40km なら +8km まで');
  assert.equal(weeklyVolumeCap([{ date: '2026-12-09', distanceKm: 20 }], WS, p).cap, 26);
});

test('サインがあれば通常（+20%）、痛みがあれば +10%', () => {
  const low = progressionFor(base({ runs: [{ date: '2026-12-08', distanceKm: 6 }] }), WS);
  assert.equal(low.mode, 'standard');
  assert.match(low.reason, /達成率/);
  const tired = progressionFor(base({ recovery: { '2026-12-09': { fatigue: 4 }, '2026-12-10': { fatigue: 5 } } }), WS);
  assert.match(tired.reason, /疲労感/);
  const pain = progressionFor(base({ recovery: { '2026-12-10': { painLevel: 1 } } }), WS);
  assert.equal(pain.mode, 'hold');
  assert.equal(pain.factor, 1.1);
  const hrvDown = { garmin: { data: { daily: Object.fromEntries([
    ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => [d, { hrv: 60 }]),
    ...['2026-12-08', '2026-12-09', '2026-12-10'].map((d) => [d, { hrv: 50 }])]) } } };
  assert.match(progressionFor(base(hrvDown), WS).reason, /HRV/);
});

test('設定で通常にしていれば +20%（痛みのときは +10%）', () => {
  const p = progressionFor(base({ settings: { training: { progression: 'standard' }, weightPlan: { milestones: [] } } }), WS);
  assert.equal(p.mode, 'standard');
  assert.equal(p.reason, null);
});
