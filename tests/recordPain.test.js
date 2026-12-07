import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, recordPain } from '../scripts/record-pain.mjs';
import { Repo } from '../js/data/repo.js';

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }

test('痛みの記録（手動の Actions）: 入力の形式', () => {
  assert.deepEqual(parseInput('2026-12-05:foot:2', '2026-12-05'), { date: '2026-12-05', painLocation: 'foot', painLevel: 2, nextDay: false });
  assert.equal(parseInput('2026-12-06:foot:2', '2026-12-05'), null, '未来の日付');
  assert.equal(parseInput('2026-12-05:nose:2', '2026-12-05'), null, 'ない部位');
  assert.equal(parseInput('2026-12-05:foot:5', '2026-12-05'), null);
});

test('痛みの記録（手動の Actions）: 記録して、ロング走を休み（足をかばう筋トレ）に。ほかのデータはそのまま', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-05');
  repo.state.runs.push({ id: 'r1', date: '2026-12-02', type: 'easy', distanceKm: 6, durationSec: 2100 });
  repo.persist();
  const before = JSON.parse(repo.serialized());
  const { cond, adjusted } = recordPain(repo.serialized(), { date: '2026-12-05', painLocation: 'foot', painLevel: 2, nextDay: false });
  assert.ok(adjusted);
  assert.equal(cond.recovery['2026-12-05'].painLevel, 2);
  assert.equal(cond.recovery['2026-12-05'].painLocation, 'foot');
  const long = cond.planSessions.find((s) => s.date === '2026-12-05');
  assert.equal(long.adjustment.applied, true);
  assert.equal(long.adjustment.to.type, 'rest');
  assert.deepEqual(cond.runs, before.runs);
  assert.ok(cond.meta.updatedAt > before.meta.updatedAt, '各端末に取り込ませる');
});

test('痛みの記録（手動の Actions）: :next で次の日のランも先に休みに。強い痛みの記録は下げない', () => {
  assert.equal(parseInput('2026-12-07:foot:1:next', '2026-12-07').nextDay, true);
  assert.equal(parseInput('2026-12-07:foot:1', '2026-12-07').nextDay, false);
  const repo = new Repo(new MemStorage(), () => '2026-12-07');
  const base = { title: 'イージージョグ', detail: '', optional: false, generated: true, edited: false, status: null, skipReason: null, skipNote: '', adjustment: null };
  repo.state.planSessions = [
    { ...base, id: 's7', date: '2026-12-07', type: 'rest', distanceKm: 0, title: '休養日' },
    { ...base, id: 's8', date: '2026-12-08', type: 'easy', distanceKm: 6 },
    { ...base, id: 's9', date: '2026-12-09', type: 'easy', distanceKm: 6 },
  ];
  repo.persist();
  const { cond, nextAdjusted } = recordPain(repo.serialized(), { date: '2026-12-07', painLocation: 'foot', painLevel: 1, nextDay: true });
  assert.ok(nextAdjusted);
  assert.equal(cond.recovery['2026-12-07'].painLevel, 1);
  assert.equal(cond.planSessions.find((s) => s.id === 's8').adjustment.to.type, 'rest');
  assert.equal(cond.planSessions.find((s) => s.id === 's9').adjustment, null, 'あさっては変えない');
  // :next なしでは次の日は変えない
  assert.equal(recordPain(repo.serialized(), { date: '2026-12-07', painLocation: 'foot', painLevel: 1 }).nextAdjusted, false);
  // その日にもっと強い痛みが記録してあれば、レベルは下げない
  const r2 = recordPain(JSON.stringify({ ...cond, recovery: { '2026-12-07': { painLevel: 2, painLocation: 'foot' } } }), { date: '2026-12-07', painLocation: 'foot', painLevel: 1 });
  assert.equal(r2.cond.recovery['2026-12-07'].painLevel, 2);
});
