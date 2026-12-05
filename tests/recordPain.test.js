import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, recordPain } from '../scripts/record-pain.mjs';
import { Repo } from '../js/data/repo.js';

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }

test('痛みの記録（手動の Actions）: 入力の形式', () => {
  assert.deepEqual(parseInput('2026-12-05:foot:2', '2026-12-05'), { date: '2026-12-05', painLocation: 'foot', painLevel: 2 });
  assert.equal(parseInput('2026-12-06:foot:2', '2026-12-05'), null, '未来の日付');
  assert.equal(parseInput('2026-12-05:nose:2', '2026-12-05'), null, 'ない部位');
  assert.equal(parseInput('2026-12-05:foot:5', '2026-12-05'), null);
});

test('痛みの記録（手動の Actions）: 記録して、ロング走を休み（足をかばう筋トレ）に。ほかのデータはそのまま', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-05');
  repo.state.runs.push({ id: 'r1', date: '2026-12-02', type: 'easy', distanceKm: 6, durationSec: 2100 });
  repo.persist();
  const before = JSON.parse(repo.serialized());
  const { cond, adjusted } = recordPain(repo.serialized(), { date: '2026-12-05', painLocation: 'foot', painLevel: 2 });
  assert.ok(adjusted);
  assert.equal(cond.recovery['2026-12-05'].painLevel, 2);
  assert.equal(cond.recovery['2026-12-05'].painLocation, 'foot');
  const long = cond.planSessions.find((s) => s.date === '2026-12-05');
  assert.equal(long.adjustment.applied, true);
  assert.equal(long.adjustment.to.type, 'rest');
  assert.deepEqual(cond.runs, before.runs);
  assert.ok(cond.meta.updatedAt > before.meta.updatedAt, '各端末に取り込ませる');
});
