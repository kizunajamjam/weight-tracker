import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTINES, routinesFor, stretchDay, stretchStreak } from '../js/core/stretch.js';
import { Repo } from '../js/data/repo.js';
import { loadState, STATE_KEY } from '../js/data/storage.js';

class MemStorage { constructor(i = {}) { this.m = new Map(Object.entries(i)); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }

test('その日の予定に合わせたメニュー', () => {
  assert.deepEqual(routinesFor('threshold'), ['preRun', 'postRun', 'bedtime']);
  assert.deepEqual(routinesFor('soccer'), ['preSoccer', 'postSoccer', 'bedtime']);
  assert.deepEqual(routinesFor(null), ['restDay', 'bedtime'], '寝る前は毎日');
  assert.deepEqual(routinesFor('rest', { ranToday: true }), ['preRun', 'postRun', 'bedtime'], '予定外でも走った日はラン後のケア');
  for (const r of Object.values(ROUTINES)) assert.ok(r.items.length >= 5 && r.minutes > 0);
});

test('完了状況・日数', () => {
  const log = { '2026-12-01': ['preRun'], '2026-11-30': ['restDay'] };
  const d = stretchDay(log, '2026-12-01', 'easy');
  assert.deepEqual(d.done, ['preRun']);
  assert.equal(d.minutes, 21);
  assert.equal(stretchStreak(log, ['2026-11-29', '2026-11-30', '2026-12-01']), 2);
});

test('Repo: 完了の切り替えと、古いデータへの項目追加', () => {
  const st = new MemStorage({ [STATE_KEY]: JSON.stringify({ schemaVersion: 2, settings: {}, runs: [], planSessions: [], meta: {} }) });
  const s = loadState(st, '2026-12-01');
  assert.deepEqual(s.stretchLog, {}, '既存データにも枠が追加される');
  const repo = new Repo(st, () => '2026-12-01');
  assert.equal(repo.toggleStretch('2026-12-01', 'preRun'), true);
  assert.deepEqual(repo.state.stretchLog['2026-12-01'], ['preRun']);
  assert.equal(repo.toggleStretch('2026-12-01', 'preRun'), false);
  assert.equal(repo.state.stretchLog['2026-12-01'], undefined);
  assert.throws(() => repo.toggleStretch('2026-12-05', 'preRun'));
});
