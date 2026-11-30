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
