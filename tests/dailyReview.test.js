import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../js/data/storage.js';
import { generatePlan } from '../js/core/plan.js';
import { buildDailyReviewPrompt, parseDailyReviewReply, scoreTone } from '../js/core/dailyReview.js';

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

test('AI に送る文: 目標・体重・練習・筋トレ・ストレッチ・食事・体調・明日の予定と、答えの形（JSON）が入る', () => {
  const p = buildDailyReviewPrompt(sampleState(), DATE);
  for (const s of ['総合点（100点満点）', '【目標】', '【体重】', '今朝: 72.3kg', '【練習】', '8km', '平均心拍152', '【筋トレ】', 'ブルガリアンスクワット 3×8',
    'ラン後のストレッチ（済）', '寝る前のストレッチ（未）', '【食事】', '豚の生姜焼き', '睡眠 6.5時間', '痛みなし', '明日（12/2', '"score":75', `"date":"${DATE}"`]) {
    assert.ok(p.includes(s), `「${s}」が入っていない`);
  }
  assert.ok(!/undefined|NaN|\[object/.test(p), p);
  assert.ok(!/男性|女性/.test(p), '性別を決めつけない');
});

test('AI の答えを読む: 説明文のあとの JSON。点数は0〜100に収め、未来の日付は使わない', () => {
  const reply = `今日は72点です。\n\n\`\`\`json\n{"date":"${DATE}","score":72,"scores":{"training":65,"nutrition":"80点","recovery":70,"weight":75},"summary":"ジョグが速すぎ","good":["食事の記録","筋トレ"],"improve":["ジョグは心拍148まで","寝る前のストレッチ","塩分"],"tomorrow":"ゆっくり走る"}\n\`\`\``;
  const r = parseDailyReviewReply(reply, { defaultDate: DATE, today: DATE });
  assert.ok(r.ok);
  assert.equal(r.review.score, 72);
  assert.deepEqual(r.review.scores, { training: 65, nutrition: 80, recovery: 70, weight: 75 });
  assert.equal(r.review.improve.length, 3);
  assert.equal(r.review.tomorrow, 'ゆっくり走る');
  assert.equal(parseDailyReviewReply('{"date":"2099-01-01","score":150}', { defaultDate: DATE, today: DATE }).review.score, 100);
  assert.equal(parseDailyReviewReply('{"date":"2099-01-01","score":50}', { defaultDate: DATE, today: DATE }).review.date, DATE);
  assert.equal(parseDailyReviewReply('よかったです', { defaultDate: DATE, today: DATE }).ok, false);
  assert.equal(parseDailyReviewReply('{"summary":"x"}', { defaultDate: DATE, today: DATE }).ok, false);
  assert.deepEqual([scoreTone(85), scoreTone(65), scoreTone(40)], ['good', 'ok', 'warn']);
});

test('点数のひとことと、棒人間の喜び方', async () => {
  const { scoreRank } = await import('../js/ui/dailyReviewCard.js');
  assert.deepEqual([95, 82, 72, 61, 40].map((s) => scoreRank(s).mood), ['cheer', 'cheer', 'dance', 'dance', 'fight']);
  assert.equal(scoreRank(40).word, '明日ばん回！');
});
