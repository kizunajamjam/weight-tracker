import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, rebaseCondition } from '../scripts/rebase-weight-plan.mjs';

test('減量計画の作り直し: 入力の形式と、計画・更新時刻', () => {
  assert.deepEqual(parseInput('2026-12-02:72.3', '2026-12-02'), { date: '2026-12-02', weight: 72.3 });
  assert.equal(parseInput('72.3'), null);
  const cond = { settings: { weightPlan: { desiredSteps: [{ months: 1, lossKg: 4.5 }], milestones: [{ date: '2026-11-30', weight: 70 }], source: 'custom' } }, meta: { updatedAt: 'x' }, runs: [1] };
  const c = rebaseCondition(cond, { date: '2026-12-02', weight: 72.3 }, '2026-12-02T00:00:00.000Z');
  assert.deepEqual(c.settings.weightPlan.milestones, [{ date: '2026-12-02', weight: 72.3 }, { date: '2027-01-02', weight: 67.3 }, { date: '2027-02-02', weight: 67.3 }]);
  assert.equal(c.settings.weightPlan.source, 'desired');
  assert.equal(c.meta.updatedAt, '2026-12-02T00:00:00.000Z');
  assert.deepEqual(c.runs, [1], 'ほかのデータはそのまま');
  assert.equal(cond.settings.weightPlan.source, 'custom', '元のデータは変えない');
});

test('ありえない日付・未来の日付は受け付けない。同じ日の体重は置き換える（ほかの項目は残す）', async () => {
  const { upsertRecordValues } = await import('../scripts/rebase-weight-plan.mjs');
  assert.equal(parseInput('2026-02-31:72.3', '2026-12-02'), null);
  assert.equal(parseInput('2026-12-03:72.3', '2026-12-02'), null);
  const v = [{ mapValue: { fields: { date: { stringValue: '2026-12-02' }, weight: { doubleValue: 73 }, memo: { stringValue: 'x' } } } }];
  const r = upsertRecordValues(v, { date: '2026-12-02', weight: 72.3 });
  assert.ok(r.replaced);
  assert.equal(r.values[0].mapValue.fields.weight.doubleValue, 72.3);
  assert.equal(r.values[0].mapValue.fields.memo.stringValue, 'x');
  assert.equal(upsertRecordValues(v, { date: '2026-12-01', weight: 72.8 }).values[0].mapValue.fields.date.stringValue, '2026-12-01', '日付順');
});
