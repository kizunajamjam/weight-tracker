import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, recordMeals } from '../scripts/record-meals.mjs';
import { Repo } from '../js/data/repo.js';

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }

const bento = { slot: 'lunch', name: '玄米・豚もも・唐揚げ弁当', amount: '1個', kcal: 466, protein: 28, fat: 11.5, carbs: 65.8, salt: 1.6 };

test('食事のまとめて記録（手動の Actions）: 入力の形式', () => {
  const ok = parseInput(JSON.stringify({ from: '2026-12-06', to: '2026-12-10', ...bento, preset: true }), '2026-12-06');
  assert.equal(ok.from, '2026-12-06');
  assert.equal(ok.to, '2026-12-10');
  assert.equal(ok.preset, true);
  assert.equal(parseInput(JSON.stringify({ date: '2026-12-06', ...bento }), '2026-12-06').to, '2026-12-06', '1日だけ');
  assert.equal(parseInput(JSON.stringify({ from: '2026-12-06', to: '2026-12-14', ...bento }), '2026-12-06'), null, '7日先より先');
  assert.equal(parseInput(JSON.stringify({ from: '2026-12-08', to: '2026-12-07', ...bento }), '2026-12-06'), null, '逆順');
  assert.equal(parseInput(JSON.stringify({ from: '2026-12-06', ...bento, slot: 'x' }), '2026-12-06'), null);
  assert.equal(parseInput('2026-12-06:lunch', '2026-12-06'), null);
});

test('食事のまとめて記録（手動の Actions）: 毎日入れて、メニューにも登録。やり直しても二重にしない', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-06');
  repo.persist();
  const before = JSON.parse(repo.serialized());
  const input = parseInput(JSON.stringify({ from: '2026-12-06', to: '2026-12-10', ...bento, preset: true }), '2026-12-06');
  const r1 = recordMeals(repo.serialized(), input, '2026-12-06');
  assert.equal(r1.added, 5);
  assert.ok(r1.presetAdded);
  assert.deepEqual(r1.cond.meals.map((m) => m.date), ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
  assert.ok(r1.cond.meals.every((m) => m.slot === 'lunch' && m.kcal === 466 && m.protein === 28));
  assert.ok(r1.cond.mealPresets.some((p) => p.name === bento.name && p.kcal === 466));
  assert.ok(r1.cond.meta.updatedAt > before.meta.updatedAt, '各端末に取り込ませる');
  const r2 = recordMeals(JSON.stringify(r1.cond), input, '2026-12-06');
  assert.equal(r2.added, 0);
  assert.equal(r2.skipped, 5);
  assert.equal(r2.presetAdded, false);
  assert.equal(r2.cond.mealPresets.filter((p) => p.name === bento.name).length, 1);
  // 取り消し: 12/6 の分だけ消す。ほかの日・ほかの食事はそのまま
  const cond = r2.cond;
  cond.meals.push({ id: 'x', date: '2026-12-06', slot: 'lunch', name: 'そば', amount: '', kcal: 400, protein: 15, fat: 5, carbs: 70, salt: 3 });
  const rm = parseInput(JSON.stringify({ date: '2026-12-06', ...bento, remove: true }), '2026-12-07');
  const r3 = recordMeals(JSON.stringify(cond), rm, '2026-12-07');
  assert.equal(r3.removed, 1);
  assert.deepEqual(r3.cond.meals.map((m) => `${m.date}:${m.name}`), ['2026-12-07:玄米・豚もも・唐揚げ弁当', '2026-12-08:玄米・豚もも・唐揚げ弁当', '2026-12-09:玄米・豚もも・唐揚げ弁当', '2026-12-10:玄米・豚もも・唐揚げ弁当', '2026-12-06:そば']);
  assert.ok(r3.cond.meta.updatedAt > cond.meta.updatedAt);
});
