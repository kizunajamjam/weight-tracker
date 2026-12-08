import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sumNutrients, scaleNutrients, amountLabel, evaluateIntake, intakeAdvice, mealsBySlot, sortPresets, dailyTotals, averageTotals, DEFAULT_PRESETS } from '../js/core/meals.js';
import { validateMeal, validatePreset } from '../js/core/validation.js';

const T = { kcal: 2400, protein: 140, fat: 56, carbs: 350, saltMaxG: 7.5 };

test('合計: kcal は整数、他は小数1桁', () => {
  const t = sumNutrients([{ kcal: 76.4, protein: 15.6, fat: 0.8, carbs: 1.2, salt: 0.3 }, { kcal: 234, protein: 3.8, fat: 0.5, carbs: 55.7, salt: 0 }]);
  assert.deepEqual(t, { kcal: 310, protein: 19.4, fat: 1.3, carbs: 56.9, salt: 0.3 });
});

test('プリセットの倍率', () => {
  const soy = DEFAULT_PRESETS.find((p) => p.key === 'soy');
  assert.deepEqual(scaleNutrients(soy, 2), { kcal: 152, protein: 31.2, fat: 1.6, carbs: 2.4, salt: 0.6 });
  assert.equal(amountLabel('20g', 1), '20g');
  assert.equal(amountLabel('150g', 1.5), '150g ×1.5');
});

test('評価: 確定した日は不足を判定、途中は「あと◯g」', () => {
  const totals = { kcal: 1700, protein: 100, fat: 70, carbs: 200, salt: 9 };
  const done = evaluateIntake(totals, T, { complete: true });
  assert.equal(done.protein.status, 'low');
  assert.equal(done.carbs.status, 'low');
  assert.equal(done.kcal.status, 'low');
  assert.equal(done.fat.status, 'high');
  assert.equal(done.salt.status, 'high');
  assert.equal(done.protein.remaining, 26, '下限（目標の9割）まであと');
  const mid = evaluateIntake(totals, T, { complete: false });
  assert.equal(mid.protein.status, 'pending');
  assert.equal(mid.fat.status, 'high', '過剰は途中でも表示');
  const adv = intakeAdvice(done, 'quality', { complete: true });
  assert.ok(adv.some((a) => a.text.includes('タンパク質')));
  assert.ok(adv.some((a) => a.text.includes('脂質')));
});

test('評価: 目標どおりなら適正', () => {
  const ev = evaluateIntake({ kcal: 2400, protein: 145, fat: 50, carbs: 360, salt: 7 }, T, { complete: true });
  for (const k of ['kcal', 'protein', 'fat', 'carbs', 'salt']) assert.equal(ev[k].status, 'ok', k);
  assert.equal(intakeAdvice(ev, 'easy', { complete: true })[0].tone, 'good');
});

test('区分別・日別集計・よく使う順', () => {
  const meals = [
    { date: '2026-12-01', slot: 'breakfast', kcal: 300, protein: 20, fat: 5, carbs: 40, salt: 1 },
    { date: '2026-12-01', slot: 'dinner', kcal: 700, protein: 40, fat: 20, carbs: 80, salt: 3 },
    { date: '2026-12-03', slot: 'lunch', kcal: 600, protein: 30, fat: 15, carbs: 90, salt: 2 },
  ];
  const by = mealsBySlot(meals, '2026-12-01');
  assert.equal(by.breakfast.length, 1);
  assert.equal(by.lunch.length, 0);
  const days = dailyTotals(meals, '2026-12-01', '2026-12-07');
  assert.equal(days.length, 2);
  assert.equal(averageTotals(days).kcal, 800);
  assert.deepEqual(sortPresets([{ name: 'b', uses: 1 }, { name: 'a', uses: 3 }, { name: 'c' }]).map((p) => p.name), ['a', 'b', 'c']);
});

test('食事・メニューのバリデーション', () => {
  assert.ok(validateMeal({ date: '2026-12-01', slot: 'lunch', name: '定食', kcal: '650', protein: 30 }).ok);
  assert.equal(validateMeal({ date: '2026-12-01', slot: 'x', name: 'a' }).errors.slot != null, true);
  assert.ok(validateMeal({ date: '2026-12-01', slot: 'lunch', name: '' }).errors.name);
  assert.ok(validateMeal({ date: '2026-12-01', slot: 'lunch', name: 'a', kcal: -1 }).errors.kcal);
  // 作り置きの弁当などは7日先まで入れられる
  assert.ok(validateMeal({ date: '2026-12-02', slot: 'lunch', name: 'a' }, { today: '2026-12-01' }).ok);
  assert.ok(validateMeal({ date: '2026-12-08', slot: 'lunch', name: 'a' }, { today: '2026-12-01' }).ok);
  assert.ok(validateMeal({ date: '2026-12-09', slot: 'lunch', name: 'a' }, { today: '2026-12-01' }).errors.date);
  assert.equal(validateMeal({ date: '2026-12-01', slot: 'lunch', name: 'a', protein: '12.34' }).value.protein, 12.3);
  assert.ok(validatePreset({ name: 'カレー', kcal: 800 }).ok);
  assert.ok(validatePreset({ name: '', kcal: 800 }).errors.name);
});

test('目安のレンジ: 下限〜上限に入っていれば適正。タンパク質は多めでも過剰にしない', async () => {
  const { dailyTargets } = await import('../js/core/nutrition.js');
  const { DEFAULT_SETTINGS } = await import('../js/core/config.js');
  const t = dailyTargets({ weightKg: 70, session: { type: 'easy', distanceKm: 6 }, settings: DEFAULT_SETTINGS.nutrition });
  assert.deepEqual(t.ranges.protein, [126, 168]);
  assert.deepEqual(t.ranges.fat, [42, 70]);
  assert.ok(t.ranges.kcal[0] < t.kcal && t.kcal < t.ranges.kcal[1]);
  assert.ok(t.ranges.carbs[0] >= 70 * 4, '練習内容の糖質の下限は必ず');
  const ev = evaluateIntake({ kcal: t.ranges.kcal[0] + 10, protein: 180, fat: 60, carbs: t.ranges.carbs[0] + 5, salt: 6 }, t, { complete: true });
  for (const k of ['kcal', 'protein', 'fat', 'carbs', 'salt']) assert.equal(ev[k].status, 'ok', k);
  const mid = evaluateIntake({ kcal: 800, protein: 60, fat: 20, carbs: 100, salt: 2 }, t, { complete: false });
  assert.equal(mid.protein.remaining, 66);
  assert.equal(mid.protein.toMax, 108);
});

test('脂質が少なすぎる日はアドバイスを出す。レンジは設定の目標を必ず含む', async () => {
  const { dailyTargets } = await import('../js/core/nutrition.js');
  const { DEFAULT_SETTINGS } = await import('../js/core/config.js');
  const t = dailyTargets({ weightKg: 70, session: null, settings: DEFAULT_SETTINGS.nutrition });
  const ev = evaluateIntake({ kcal: t.ranges.kcal[0] + 20, protein: 150, fat: 30, carbs: t.ranges.carbs[0] + 5, salt: 5 }, t, { complete: true });
  const adv = intakeAdvice(ev, 'rest', { complete: true });
  assert.match(adv[0].text, /脂質が目安/);
  assert.ok(!adv.some((a) => a.tone === 'good'));
  const t2 = dailyTargets({ weightKg: 70, session: null, settings: { ...DEFAULT_SETTINGS.nutrition, fatGPerKg: 1.2 } });
  assert.ok(t2.ranges.fat[0] <= t2.fat && t2.fat <= t2.ranges.fat[1]);
});

test('推定の食事は悲観的に数える（食塩・脂質・カロリーは多め、タンパク質・炭水化物は少なめ）。登録メニューはそのまま', async () => {
  const { countedNutrients } = await import('../js/core/meals.js');
  const est = { name: '生姜焼き', kcal: 300, protein: 20, fat: 20, carbs: 10, salt: 2 };
  const c = countedNutrients(est);
  assert.deepEqual([c.kcal, c.protein, c.fat, c.carbs, c.salt], [330, 18, 22, 9.5, 2.4]);
  assert.ok(c.adjusted);
  assert.equal(countedNutrients({ ...est, presetId: 'p1' }).salt, 2, '登録メニュー');
  assert.equal(countedNutrients(est, false).salt, 2, '設定でオフ');
  const { nutritionDay } = await import('../js/core/summary.js');
  const { DEFAULT_SETTINGS } = await import('../js/core/config.js');
  const state = { settings: structuredClone(DEFAULT_SETTINGS), weights: {}, planSessions: [], meals: [{ ...est, id: 'm1', date: '2026-12-01', slot: 'lunch' }] };
  assert.equal(nutritionDay(state, '2026-12-01', '2026-12-01').totals.salt, 2.4);
  // 先の日は夕食まで入れてあっても、まだ不足を判定しない
  state.meals.push({ ...est, id: 'm2', date: '2026-12-03', slot: 'dinner' });
  assert.equal(nutritionDay(state, '2026-12-03', '2026-12-01').complete, false);
});

test('歩数の分だけ目標カロリーを調整（悲観的: 多い分は7割、少ない分は1日が終わってから。ランの歩数は除く）', async () => {
  const { stepsKcal, dailyTargets } = await import('../js/core/nutrition.js');
  const { DEFAULT_SETTINGS } = await import('../js/core/config.js');
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 12000, complete: false } }), 120, '5,000歩 × 0.035 × 0.7 ≒ 120');
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 12000, complete: true }, runKm: 5 }), 0, 'ランの 5km ≒ 5,000歩は除く');
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 3000, complete: false } }), 0, '途中では引かない');
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 3000, complete: true } }), -140, '終わった日は少ない分を引く');
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 40000, complete: true } }), 400, '上限');
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 0, complete: true } }), -250, '下限');
  const base = dailyTargets({ weightKg: 70, session: null, settings: DEFAULT_SETTINGS.nutrition });
  const on = { ...DEFAULT_SETTINGS.nutrition, stepsBonus: true };
  const baseOn = dailyTargets({ weightKg: 70, session: null, settings: on });
  const walk = dailyTargets({ weightKg: 70, session: null, settings: on, steps: { steps: 15000, complete: false } });
  assert.ok(walk.kcal > baseOn.kcal && walk.stepsKcal === 200);
  assert.ok(walk.estimatedDeficit >= baseOn.estimatedDeficit, '赤字（減量のペース）は減らない');
  // 既定（オフ）: 多く歩いても増やさない。少なかった日に減らすのは同じ
  const off = dailyTargets({ weightKg: 70, session: null, settings: DEFAULT_SETTINGS.nutrition, steps: { steps: 15000, complete: true } });
  assert.equal(off.stepsKcal, 0);
  assert.equal(off.kcal, base.kcal);
  assert.equal(off.stepsBonus, false);
  assert.equal(dailyTargets({ weightKg: 70, session: null, settings: DEFAULT_SETTINGS.nutrition, steps: { steps: 3000, complete: true } }).stepsKcal, -140);
  assert.equal(stepsKcal({ weightKg: 70, steps: { steps: 12000, complete: true }, bonus: false }), 0);
});
