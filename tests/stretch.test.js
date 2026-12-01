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

test('ストレッチの音声ガイド: 量を時間に。左右は自動で切り替え、じっと伸ばす種目は呼吸の案内', async () => {
  const { parseAmount, stretchTimeline } = await import('../js/core/stretchSession.js');
  assert.deepEqual(parseAmount('30秒×左右'), { sec: 30, sides: true, sets: 1, mode: 'hold', reps: null });
  assert.equal(parseAmount('1〜2分').sec, 90);
  assert.equal(parseAmount('30秒×2').sets, 2);
  assert.equal(parseAmount('10回×左右').mode, 'move');
  const t = stretchTimeline(ROUTINES.postRun);
  assert.deepEqual(t.slice(0, 4).map((s) => s.kind), ['prep', 'hold', 'prep', 'hold']);
  assert.match(t[1].sub, /右側/);
  assert.match(t[3].sub, /左側/);
  assert.ok(t[1].breathe);
  assert.match(t[0].say, /壁を押し/);
  for (const r of Object.values(ROUTINES)) {
    const min = stretchTimeline(r).reduce((a, s) => a + s.sec, 0) / 60;
    assert.ok(min > 3 && min < r.minutes + 3, `${r.title}: ${min.toFixed(1)}分`);
  }
});

test('ストレッチの絵: タオルのストレッチ・足首回しは専用の姿勢', async () => {
  const { stretchPoses, STRETCH_POSE_LIB, STRENGTH_POSES } = await import('../js/ui/stickFigure.js');
  assert.equal(stretchPoses('太もも裏・ふくらはぎ（タオル）')[0], STRETCH_POSE_LIB.supineTowel);
  assert.equal(stretchPoses('足首回し・カーフレイズ')[0], STRENGTH_POSES.calf.top);
  assert.equal(stretchPoses('ふくらはぎ（膝を伸ばして）')[0], STRETCH_POSE_LIB.calfWall);
});
