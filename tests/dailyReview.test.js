import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../js/data/storage.js';
import { generatePlan } from '../js/core/plan.js';
import { buildDailyReviewPrompt } from '../js/core/dailyReview.js';

const DATE = '2026-12-01';
function sampleState() {
  const weights = { '2026-11-29': { weight: 72.6 }, '2026-11-30': { weight: 72.4 }, [DATE]: { weight: 72.3 } };
  const { state } = migrate(null, DATE, weights);
  state.planSessions = generatePlan({ startDate: '2026-11-30', raceDate: state.settings.race.date, racePaceSec: 270, weekdays: state.settings.training.weekdays });
  state.runs = [{ id: 'r1', date: DATE, type: 'easy', distanceKm: 8, durationSec: 2550, avgHr: 152, rpe: 6 }];
  state.meals = [
    { id: 'm1', date: DATE, slot: 'breakfast', name: 'ごはん', amount: '150g', kcal: 234, protein: 3.8, fat: 0.5, carbs: 55.7, salt: 0, presetId: 'x' },
    { id: 'm2', date: DATE, slot: 'dinner', name: '豚の生姜焼き', amount: '1人前', kcal: 320, protein: 20, fat: 20, carbs: 12, salt: 2.1 },
  ];
  state.strength = [{ id: 's1', date: DATE, items: [{ exerciseId: 'bulgarian', name: 'ブルガリアンスクワット', unit: 'reps', sets: 3, reps: 8 }] }];
  state.stretchLog = { [DATE]: ['postRun'] };
  state.recovery = { [DATE]: { sleepHours: 6.5, fatigue: 3, soreness: 2, painLevel: 0 } };
  return state;
}

test('AI に送る文: 目標・体重・練習・筋トレ・ストレッチ・食事・体調・明日の予定と、楽しい答えの形（点数・バー・ミッション）が入る', () => {
  const p = buildDailyReviewPrompt(sampleState(), DATE);
  for (const s of ['総合点（100点満点）', '【目標】', '【体重】', '今朝: 72.3kg', '【練習】', '8km', '平均心拍152', '【筋トレ】', 'ブルガリアンスクワット 3×8',
    'ラン後のストレッチ（済）', '寝る前のストレッチ（未）', '【食事】', '豚の生姜焼き', '睡眠 6.5時間', '痛みなし', '明日（12/2',
    '🏅 今日の点数', '📊 項目ごとの点', '🟩', '✨ よかった点', '🔧 改善点', '🔥 明日のミッション']) {
    assert.ok(p.includes(s), `「${s}」が入っていない`);
  }
  assert.ok(!/undefined|NaN|\[object/.test(p), p);
  assert.ok(!/男性|女性/.test(p), '性別を決めつけない');
});

test('アプリに取り込む JSON は頼まない（点数は AI の答えの中で見る）', () => {
  assert.ok(!buildDailyReviewPrompt(sampleState(), DATE).includes('```json'));
});
