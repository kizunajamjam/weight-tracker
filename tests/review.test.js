import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWeeklyReview, reviewPoints } from '../js/core/review.js';
import { Repo } from '../js/data/repo.js';
import { nutritionDay } from '../js/core/summary.js';

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } }

function setup() {
  const repo = new Repo(new MemStorage(), () => '2026-12-01'); // 計画は 11/30 の週から
  repo.setLongKm(null); // ロング走も含めて、週の上限に合わせる計画で確かめる
  const st = repo.state;
  // 体重: 前週 70.0 → 今週 69.4
  for (let i = 0; i < 7; i++) st.weights[`2026-11-${String(23 + i).padStart(2, '0')}`] = { weight: 70.0 };
  ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].forEach((d) => { st.weights[d] = { weight: 69.4 }; });
  st.runs.push(
    { id: 'a', date: '2026-12-01', type: 'threshold', distanceKm: 8, durationSec: 2600, garmin: { hrZones: [0, 600, 900, 1100, 0] } },
    { id: 'b', date: '2026-12-02', type: 'easy', distanceKm: 6, durationSec: 2100, garmin: { hrZones: [300, 1800, 0, 0, 0] } },
    { id: 'c', date: '2026-12-05', type: 'long', distanceKm: 13, durationSec: 4300, garmin: { hrZones: [600, 3500, 200, 0, 0] } },
  );
  st.recovery['2026-12-01'] = { sleepHours: 6 };
  st.recovery['2026-12-02'] = { sleepHours: 6.2 };
  st.stretchLog['2026-12-01'] = ['postRun'];
  return repo;
}

test('週の振り返り: 体重・練習・強度・回復をまとめる', () => {
  const repo = setup();
  const rv = buildWeeklyReview(repo.state, '2026-12-03', '2026-12-08', (d) => nutritionDay(repo.state, d, '2026-12-08'));
  assert.equal(rv.from, '2026-11-30');
  assert.equal(rv.complete, true);
  assert.equal(rv.weight.change, -0.6);
  assert.equal(rv.weight.level, 'fast'); // 0.6 / 70 = 0.86%/週
  assert.equal(rv.plan.actualKm, 27);
  assert.equal(rv.plan.targetKm, 18, '先週の実績がないので、走り始めの上限 18km に合わせる');
  assert.equal(rv.plan.pct, 150);
  assert.equal(rv.intensity, null, '心拍の基準（全力の記録の心拍）がまだないので、心拍での強度は出さない');
  assert.equal(rv.recovery.sleep, 6.1);
  assert.equal(rv.stretchDays, 1);
  assert.equal(rv.next.from, '2026-12-07');
  assert.ok(rv.next.key.some((k) => k.type === 'long'));
  assert.ok(rv.points.length > 0 && rv.points.length <= 4);
  assert.ok(rv.points.some((p) => p.text.includes('睡眠')), '睡眠不足を指摘');
});

test('ポイントは重要な順（痛み・減量しすぎが最優先）', () => {
  const base = { weight: { level: 'too_fast', change: -1.5, lossPct: 2.1 }, plan: { pct: 95, actualKm: 33, targetKm: 33 }, recovery: { painDays: 3, sleep: 7.5 }, intensity: null, meals: { loggedDays: 0 }, strength: 2, stretchDays: 5, fitness: null, next: { key: [], targetKm: 35 } };
  const pts = reviewPoints(base);
  assert.match(pts[0].text, /痛み/);
  assert.match(pts[1].text, /速すぎる/);
});

test('体調の保存: フォームで送った項目だけを更新（睡眠など以前の値は残す）', async () => {
  const { Repo } = await import('../js/data/repo.js');
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  repo.upsertRecovery('2026-12-01', { sleepHours: 7, sleepQuality: 4, fatigue: 2 });
  repo.upsertRecovery('2026-12-01', { fatigue: 4, painLevel: 0, painLocation: '' });
  const r = repo.state.recovery['2026-12-01'];
  assert.equal(r.sleepHours, 7);
  assert.equal(r.sleepQuality, 4);
  assert.equal(r.fatigue, 4);
});

test('週次レポートは週に1回（表示した週を記録）', () => {
  const repo = setup();
  repo.markReportShown('2026-12-07');
  assert.equal(repo.state.meta.reportShownWeek, '2026-12-07');
});
