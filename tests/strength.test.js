import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, EXERCISES, STRENGTH_CATEGORIES, strengthWeekSummary, categoryLastDone, strengthAdvice, lastSession } from '../js/core/strength.js';
import { validateStrength } from '../js/core/validation.js';

const sess = (date, cats) => ({ date, items: cats.map((c) => ({ name: 'x', category: c, unit: 'reps', sets: 3, reps: 10 })) });

test('種目・テンプレートの定義が5部位をカバー', () => {
  const cats = new Set(EXERCISES.map((e) => e.category));
  for (const c of Object.keys(STRENGTH_CATEGORIES)) assert.ok(cats.has(c), c);
  for (const t of TEMPLATES) for (const i of t.items) assert.ok(i.name && i.sets && i.reps);
});

test('週の集計と部位の最終実施日', () => {
  const ss = [sess('2026-11-30', ['lower', 'core']), sess('2026-12-03', ['hip']), sess('2026-11-20', ['hamstring'])];
  const w = strengthWeekSummary(ss, '2026-12-04');
  assert.equal(w.count, 2);
  assert.equal(w.sets, 9);
  const last = categoryLastDone(ss, '2026-12-04');
  assert.equal(last.hip, '2026-12-03');
  assert.equal(last.hamstring, null, '14日より前は含めない');
  assert.equal(lastSession(ss, '2026-12-04').date, '2026-12-03');
});

test('提案: 週2回未満・ハムストリングス不足', () => {
  const adv = strengthAdvice([sess('2026-12-01', ['lower'])], '2026-12-02');
  assert.ok(adv.some((a) => a.text.includes('1/2回')));
  assert.ok(adv.some((a) => a.text.includes('ハムストリングス')));
});

test('バリデーション', () => {
  const ok = validateStrength({ date: '2026-12-01', items: [{ name: 'スクワット', category: 'lower', unit: 'reps', sets: '3', reps: '15' }] });
  assert.ok(ok.ok);
  assert.equal(ok.value.items[0].sets, 3);
  assert.ok(validateStrength({ date: '2026-12-01', items: [] }).errors.items);
  assert.match(validateStrength({ date: '2026-12-01', items: [{ name: 'x', category: 'lower', sets: 0, reps: 10 }] }).errors.items, /セット/);
  assert.match(validateStrength({ date: '2026-12-01', items: [{ name: 'プランク', category: 'core', unit: 'sec', sets: 3, reps: 900 }] }).errors.items, /秒/);
  assert.ok(validateStrength({ date: '2026-12-05', items: [{ name: 'x', category: 'lower', sets: 1, reps: 1 }] }, { today: '2026-12-01' }).errors.date);
});

test('予定のメニューを種目ごとに完了にできる（1件にまとめ、メニューの順。全部外すと消える）', async () => {
  const { Repo, memoryWeightStore } = await import('../js/data/repo.js');
  const { MemStorage } = await import('./helpers.js').catch(() => ({ MemStorage: null }));
  const store = MemStorage ? new MemStorage() : { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const repo = new Repo(store, () => '2026-12-01', { weightStore: memoryWeightStore([]) });
  const m = STRENGTH_MENUS.baseA;
  repo.setStrengthItems(m, '2026-12-01', ['hipbridge']);
  repo.setStrengthItems(m, '2026-12-01', ['splitsquat']);
  let rec = repo.strengthForMenu('2026-12-01', 'baseA');
  assert.deepEqual(rec.items.map((i) => i.exerciseId), ['splitsquat', 'hipbridge'], 'メニューの順');
  assert.equal(repo.state.strength.length, 1, '1件にまとめる');
  repo.addStrengthFromMenu(m, '2026-12-01', 2);
  rec = repo.strengthForMenu('2026-12-01', 'baseA');
  assert.equal(rec.items.length, 5);
  assert.equal(rec.items.find((i) => i.exerciseId === 'slrdl').sets, 2, '残りはガイドで減らしたセット数');
  assert.equal(rec.items.find((i) => i.exerciseId === 'splitsquat').sets, 3, '先に完了した種目はそのまま');
  repo.setStrengthItems(m, '2026-12-01', m.items.map((i) => i.exerciseId), false);
  assert.equal(repo.strengthForMenu('2026-12-01', 'baseA'), null, '全部外すと消える');
});

test('予定のメニューを1セットずつ数えられる（途中・完了・戻す）', async () => {
  const { Repo, memoryWeightStore } = await import('../js/data/repo.js');
  const { STRENGTH_MENUS, menuProgress } = await import('../js/core/strengthPlan.js');
  const store = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
  const repo = new Repo(store, () => '2026-12-01', { weightStore: memoryWeightStore([]) });
  const m = STRENGTH_MENUS.baseA;
  const rec = () => repo.strengthForMenu('2026-12-01', 'baseA');
  repo.stepStrengthSet(m, '2026-12-01', 'splitsquat', 1);
  assert.deepEqual(rec().items.map((i) => [i.exerciseId, i.sets, i.partial]), [['splitsquat', 1, true]]);
  assert.equal(menuProgress(m, rec()).done, 0, '1セットだけでは完了にしない');
  repo.stepStrengthSet(m, '2026-12-01', 'splitsquat', 1);
  repo.stepStrengthSet(m, '2026-12-01', 'splitsquat', 1);
  repo.stepStrengthSet(m, '2026-12-01', 'splitsquat', 1); // 予定より多くは数えない
  assert.equal(rec().items[0].sets, 3);
  assert.equal(rec().items[0].partial, undefined);
  assert.equal(menuProgress(m, rec()).done, 1);
  repo.stepStrengthSet(m, '2026-12-01', 'calf', 1);
  repo.addStrengthFromMenu(m, '2026-12-01');
  assert.equal(rec().items.find((i) => i.exerciseId === 'calf').sets, 3, '全部完了で途中の種目も予定のセット数に');
  assert.equal(menuProgress(m, rec()).done, 5);
  repo.stepStrengthSet(m, '2026-12-01', 'calf', -1);
  assert.equal(menuProgress(m, rec()).done, 4, '戻すと途中に');
  // ガイドで2セットにして完了した種目は完了のまま。+1 で予定の数まで
  repo.setStrengthItems(m, '2026-12-01', ['plank'], false);
  repo.setStrengthItems(m, '2026-12-01', ['plank'], true, 1);
  assert.equal(menuProgress(m, rec()).items.find((i) => i.exerciseId === 'plank').done, true);
  repo.stepStrengthSet(m, '2026-12-01', 'plank', 1);
  assert.equal(rec().items.find((i) => i.exerciseId === 'plank').sets, 2);
  for (const it of m.items) for (let i = 0; i < 4; i++) repo.stepStrengthSet(m, '2026-12-01', it.exerciseId, -1);
  assert.equal(rec(), null, '全部0にすると記録も消える');
});
