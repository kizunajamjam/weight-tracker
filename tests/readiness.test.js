import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessReadiness, suggestAdjustment } from '../js/core/readiness.js';
import { dailyTargets, dayTypeFor } from '../js/core/nutrition.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';

const run = (date, extra = {}) => ({ date, distanceKm: 8, durationSec: 2700, type: 'easy', ...extra });

test('記録がなければ良好', () => {
  assert.equal(assessReadiness({ runs: [], today: '2026-12-05' }).level, 'good');
});

test('痛み2以上で休養推奨、1で注意', () => {
  assert.equal(assessReadiness({ runs: [run('2026-12-04', { painLevel: 2, painLocation: 'knee' })], today: '2026-12-05' }).level, 'rest');
  assert.equal(assessReadiness({ runs: [run('2026-12-04', { painLevel: 1 })], today: '2026-12-05' }).level, 'caution');
  assert.equal(assessReadiness({ runs: [run('2026-11-28', { painLevel: 3 })], today: '2026-12-05' }).level, 'good');
});

test('疲労度・連続ラン・減量ペース', () => {
  assert.equal(assessReadiness({ runs: [run('2026-12-04', { fatigue: 5 })], today: '2026-12-05' }).level, 'rest');
  assert.equal(assessReadiness({ runs: [run('2026-12-04', { fatigue: 4 })], today: '2026-12-05' }).level, 'caution');
  const streak = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((d) => run(d));
  assert.equal(assessReadiness({ runs: streak, today: '2026-12-05' }).level, 'caution');
  const w = assessReadiness({ runs: [], today: '2026-12-05', weightLossPctPerWeek: 1.4 });
  assert.equal(w.level, 'good', '減量ペースだけでは練習を軽くしない');
  assert.equal(w.reasons.length, 1);
});

test('調整提案: 注意ならポイント練習をジョグに、休養推奨なら休養', () => {
  const q = { type: 'interval', distanceKm: 10 };
  assert.equal(suggestAdjustment(q, { level: 'good' }), null);
  const a = suggestAdjustment(q, { level: 'caution' });
  assert.equal(a.to.type, 'easy');
  assert.equal(a.to.distanceKm, 7);
  assert.equal(suggestAdjustment(q, { level: 'rest' }).to.type, 'rest');
  assert.equal(suggestAdjustment({ type: 'race', distanceKm: 21.1 }, { level: 'rest' }), null);
});

test('栄養目標: ラン日は糖質を多く、休養日は少なく。タンパク質は一定', () => {
  const s = DEFAULT_SETTINGS.nutrition;
  const rest = dailyTargets({ weightKg: 70, session: null, settings: s });
  const long = dailyTargets({ weightKg: 70, session: { type: 'long', distanceKm: 16 }, settings: s });
  assert.equal(rest.dayType, 'rest');
  assert.equal(rest.protein, 140);
  assert.equal(long.protein, 140);
  assert.ok(long.carbs >= 420);
  assert.ok(rest.carbs >= 210);
  assert.ok(long.kcal > rest.kcal);
  assert.ok(rest.kcal >= 1800);
});

test('大会2日前からは赤字なし（カーボローディング）', () => {
  assert.equal(dayTypeFor({ type: 'recovery' }, 1), 'race');
  const t = dailyTargets({ weightKg: 66, session: { type: 'recovery', distanceKm: 3 }, daysToRace: 1, settings: DEFAULT_SETTINGS.nutrition });
  assert.ok(t.estimatedDeficit <= 0);
});
