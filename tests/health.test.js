import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDate, normalizeSteps, parseStepsInput, mergeHealthData, stepsFor, stepsSummary } from '../js/core/health.js';
import { Repo } from '../js/data/repo.js';

class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

test('日付と歩数の正規化', () => {
  assert.equal(normalizeDate('2026/12/1'), '2026-12-01');
  assert.equal(normalizeDate('2026年12月1日'), '2026-12-01');
  assert.equal(normalizeDate('2026-02-30'), null);
  assert.equal(normalizeSteps('8,234'), 8234);
  assert.equal(normalizeSteps('8234.6 歩'), 8235);
  assert.equal(normalizeSteps('abc'), null);
  assert.equal(normalizeSteps('999999'), null, '上限超え');
});

test('ショートカットの送信内容の解析（桁区切り・改行・範囲外・重複）', () => {
  const t = '2026-12-01';
  assert.deepEqual(parseStepsInput('2026-12-01:8234,2026-11-30:10234', t).entries, [{ date: '2026-11-30', steps: 10234 }, { date: '2026-12-01', steps: 8234 }]);
  assert.deepEqual(parseStepsInput('2026/12/1 8,234,2026/11/30 10,234', t).entries.map((e) => e.steps), [10234, 8234]);
  const r = parseStepsInput('2026-12-01:100\n2026-12-01:5000\n2026-10-01:1\n2026-12-05:1\nいい加減:x', t);
  assert.deepEqual(r.entries, [{ date: '2026-12-01', steps: 5000 }], '同じ日は大きいほう');
  assert.equal(r.rejected, 3);
  assert.equal(parseStepsInput('', t).entries.length, 0);
});

test('統合と、ヘルスケア優先の歩数', () => {
  const m = mergeHealthData({ steps: { '2026-01-01': 1, '2026-11-30': 100 } }, [{ date: '2026-11-30', steps: 9000 }], '2026-12-01');
  assert.deepEqual(m.steps, { '2026-11-30': 9000 });
  const src = { health: { data: { steps: { '2026-11-30': 9000 } } }, garmin: { data: { daily: { '2026-11-30': { steps: 6000 }, '2026-11-29': { steps: 7000 } } } } };
  assert.deepEqual(stepsFor(src, '2026-11-30'), { steps: 9000, source: 'health' });
  assert.deepEqual(stepsFor(src, '2026-11-29'), { steps: 7000, source: 'garmin' });
  assert.equal(stepsFor(src, '2026-11-28'), null);
  const s = stepsSummary(src, '2026-12-01');
  assert.equal(s.yesterday.steps, 9000);
  assert.equal(s.avg7, 8000);
  assert.equal(s.days, 2);
});

test('アプリ: 受信した歩数を保持し、保存・同期用の JSON には含めない', () => {
  const st = new MemStorage();
  const repo = new Repo(st, () => '2026-12-01');
  repo.receiveHealth(JSON.stringify({ version: 1, steps: { '2026-11-30': 9000 } }), '2026-12-01T00:00:00Z');
  assert.equal(repo.state.health.data.steps['2026-11-30'], 9000);
  assert.equal(JSON.parse(repo.serialized()).health, undefined);
  const repo2 = new Repo(st, () => '2026-12-01');
  assert.equal(repo2.state.health.data.steps['2026-11-30'], 9000, 'キャッシュから復元');
  // クラウドの condition を採用しても外部データは残る
  const other = new Repo(new MemStorage(), () => '2026-12-01');
  other.addRun({ date: '2026-12-01', type: 'easy', distanceKm: 5, durationSec: 1800 });
  repo2.receiveRemote(other.serialized(), other.state.meta.updatedAt);
  assert.equal(repo2.state.health.data.steps['2026-11-30'], 9000);
});

test('今日の歩数: iPhone と Garmin の多いほう（どちらも途中の値）と、受け取った時刻', async () => {
  const { todaySteps } = await import('../js/core/health.js');
  const src = { health: { data: { steps: { '2026-12-02': 3000 } }, syncedAt: 'h' }, garmin: { data: { daily: { '2026-12-02': { steps: 4200 } } }, syncedAt: 'g' } };
  assert.deepEqual(todaySteps(src, '2026-12-02'), { steps: 4200, source: 'garmin', at: 'g' });
  assert.equal(todaySteps({ health: src.health }, '2026-12-02').source, 'health');
  assert.equal(todaySteps({}, '2026-12-02'), null);
});
