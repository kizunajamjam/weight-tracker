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

import { validateRecovery } from '../js/core/validation.js';

test('毎日のコンディション: 痛み・体調不良・疲労・睡眠不足を反映', () => {
  const t = '2026-12-05';
  const lv = (log, extra = {}) => assessReadiness({ runs: [], today: t, recovery: { [t]: log, ...extra } }).level;
  assert.equal(lv({ painLevel: 2, painLocation: 'knee' }), 'rest');
  assert.equal(lv({ painLevel: 1 }), 'caution');
  assert.equal(lv({ condition: 1 }), 'rest');
  assert.equal(lv({ condition: 2 }), 'caution');
  assert.equal(lv({ fatigue: 5 }), 'rest');
  assert.equal(lv({ fatigue: 4 }), 'caution');
  assert.equal(lv({ soreness: 3 }), 'caution');
  assert.equal(lv({ sleepHours: 5 }), 'caution');
  assert.equal(lv({ sleepHours: 7.5, sleepQuality: 4, fatigue: 2, soreness: 1, painLevel: 0, condition: 4 }), 'good');
  // 今日の記録がなければ昨日の記録を使う
  assert.equal(assessReadiness({ runs: [], today: t, recovery: { '2026-12-04': { painLevel: 2 } } }).level, 'rest');
  // 3日続けて睡眠6時間未満
  const r = { '2026-12-03': { sleepHours: 5.8 }, '2026-12-04': { sleepHours: 5.6 }, [t]: { sleepHours: 6 } };
  const res = assessReadiness({ runs: [], today: t, recovery: r });
  assert.equal(res.level, 'caution');
  assert.ok(res.reasons.some((x) => x.text.includes('直近3日')));
});

test('コンディションのバリデーション', () => {
  assert.ok(validateRecovery({ date: '2026-12-01', sleepHours: '7.5', fatigue: 2 }).ok);
  assert.ok(validateRecovery({ date: '2026-12-01' }).errors.form, '何も入力しないとエラー');
  assert.ok(validateRecovery({ date: '2026-12-01', sleepHours: 20 }).errors.sleepHours);
  assert.ok(validateRecovery({ date: '2026-12-01', fatigue: 6 }).errors.fatigue);
  assert.equal(validateRecovery({ date: '2026-12-01', painLevel: 0, painLocation: 'knee' }).value.painLocation, null);
});

test('カロリー赤字はきつい練習の日に小さく、休養日に大きく', async () => {
  const s = (await import('../js/core/config.js')).DEFAULT_SETTINGS.nutrition;
  const rest = dailyTargets({ weightKg: 70, session: null, settings: s });
  const thr = dailyTargets({ weightKg: 70, session: { type: 'threshold', distanceKm: 10 }, settings: s });
  assert.ok(rest.estimatedDeficit > thr.estimatedDeficit, `休養日 ${rest.estimatedDeficit} / ポイント練習 ${thr.estimatedDeficit}`);
  assert.ok(thr.estimatedDeficit <= 300, `ポイント練習の日 ${thr.estimatedDeficit}`);
});

test('食事のポイント: 前日・当日・カーボローディング', async () => {
  const { fuelingTips } = await import('../js/core/nutrition.js');
  const longDay = fuelingTips({ dayType: 'long', session: { type: 'long', distanceKm: 18 }, tomorrow: null, daysToRace: 20 });
  assert.match(longDay[0], /ジェル/);
  assert.ok(longDay.some((t) => /30分以内/.test(t)));
  const before = fuelingTips({ dayType: 'rest', session: null, tomorrow: { type: 'long' }, daysToRace: 20 });
  assert.match(before[0], /夕食は主食/);
  assert.match(fuelingTips({ dayType: 'race', session: null, tomorrow: null, daysToRace: 2 })[0], /カーボローディング/);
  assert.match(fuelingTips({ dayType: 'rest', session: null, tomorrow: null, daysToRace: 20 })[0], /休養日/);
});

test('カロリー赤字は減量計画のペースに連動（上限・先行・維持）', async () => {
  const { planDeficit } = await import('../js/core/nutrition.js');
  const ms = [{ date: '2026-11-20', weight: 70 }, { date: '2026-12-20', weight: 65.5 }, { date: '2027-01-20', weight: 64.5 }, { date: '2027-01-31', weight: 64.5 }];
  const fast = planDeficit({ milestones: ms, date: '2026-12-01', avgWeight: 68.5 });
  assert.equal(fast.kgPerWeek, 1.05);
  assert.equal(fast.kcal, 700, '上限で抑える');
  assert.ok(fast.capped && fast.neededKcal > 1000);
  const slow = planDeficit({ milestones: ms, date: '2027-01-01', avgWeight: 65.3 });
  assert.ok(slow.kcal < 300 && !slow.capped, `${slow.kcal}`);
  const ahead = planDeficit({ milestones: ms, date: '2026-12-01', avgWeight: 67.0 });
  assert.equal(ahead.kcal, 350, '計画より先に減っていれば半分');
  assert.equal(planDeficit({ milestones: ms, date: '2027-01-25' }).kcal, 0, '維持の期間');
  assert.equal(planDeficit({ milestones: [], date: '2026-12-01' }), null);
});

test('減量が速くても、自分で決めた計画どおりなら注意だけ', () => {
  const runs = [];
  const onPlan = assessReadiness({ runs, today: '2026-12-10', weightLossPctPerWeek: 1.5, plannedLossPctPerWeek: 1.5 });
  assert.ok(onPlan.reasons.some((r) => r.tone === 'muted' && /計画どおり/.test(r.text)));
  const over = assessReadiness({ runs, today: '2026-12-10', weightLossPctPerWeek: 2.2, plannedLossPctPerWeek: 1.5 });
  assert.ok(over.reasons.some((r) => r.tone === 'warn' && /速すぎ/.test(r.text)));
});

test('練習・試合の翌朝やカーボローディング中の体重増は、糖質と水分だと知らせる', async () => {
  const { weightBlip } = await import('../js/core/summary.js');
  const weights = { '2026-12-05': { weight: 68 }, '2026-12-06': { weight: 68.1 }, '2026-12-07': { weight: 67.9 }, '2026-12-08': { weight: 68.0 }, '2026-12-09': { weight: 68.8 } };
  const base = { weights, runs: [], settings: { race: { date: '2027-01-31' } } };
  const plan = [{ date: '2026-12-08', type: 'threshold', distanceKm: 10 }];
  assert.match(weightBlip({ ...base, planSessions: plan }, '2026-12-09'), /糖質と水分/);
  assert.equal(weightBlip({ ...base, planSessions: [] }, '2026-12-09'), null, 'きつい練習の翌日でなければ出さない');
  assert.match(weightBlip({ ...base, planSessions: [], settings: { race: { date: '2026-12-10' } } }, '2026-12-09'), /カーボローディング/);
});

test('タイムトライアルの日は大会扱いにしない（栄養はポイント練習の日・体調で調整できる）', async () => {
  const s = (await import('../js/core/config.js')).DEFAULT_SETTINGS.nutrition;
  const tt = { type: 'race', tt: true, distanceKm: 9, title: '5kmタイムトライアル' };
  assert.equal(dayTypeFor(tt, 54), 'quality');
  assert.equal(dayTypeFor({ type: 'race', distanceKm: 21.1 }, 0), 'race');
  assert.ok(suggestAdjustment(tt, { level: 'caution', reasons: [] }));
  assert.equal(suggestAdjustment({ type: 'race', distanceKm: 21.1 }, { level: 'caution', reasons: [] }), null);
  const rest = dailyTargets({ weightKg: 70, session: null, settings: { ...s, deficitKcal: 700, maxDeficitKcal: 700 } });
  assert.ok(rest.estimatedDeficit <= 700, `休養日も上限 700kcal まで（${rest.estimatedDeficit}）`);
});

test('休み明けで負荷の倍率が大きくても、今週の上限以内なら注意にしない', () => {
  const runs = [{ date: '2026-11-05', distanceKm: 3, durationSec: 1100, rpe: 3 }, { date: '2026-11-25', distanceKm: 5, durationSec: 1800, rpe: 3 },
    { date: '2026-12-01', distanceKm: 3, durationSec: 1050, rpe: 3 }, { date: '2026-12-02', distanceKm: 6, durationSec: 2500, rpe: 3 }];
  const within = assessReadiness({ runs, today: '2026-12-02', weekCapKm: 18 });
  assert.equal(within.level, 'good');
  assert.ok(within.reasons.some((r) => /増やしている途中/.test(r.text)));
  const over = assessReadiness({ runs, today: '2026-12-02', weekCapKm: 5 });
  assert.equal(over.level, 'caution');
  assert.ok(over.reasons.some((r) => /倍です/.test(r.text)));
});
