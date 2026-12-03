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

test('点数を出していない日は、次に送るときにまとめる（最後に送った日より後で、記録がある日だけ）', async () => {
  const { pendingReviewDates } = await import('../js/core/dailyReview.js');
  const st = sampleState();
  const today = '2026-12-04';
  st.meals.push({ id: 'm3', date: '2026-12-03', slot: 'lunch', name: 'そば', kcal: 400, protein: 12, fat: 3, carbs: 70, salt: 4 });
  // 11/29・11/30（体重あり）・12/1（記録あり）・12/2（記録なし）・12/3（記録あり）
  assert.deepEqual(pendingReviewDates(st, today), ['2026-11-29', '2026-11-30', DATE, '2026-12-03']);
  assert.deepEqual(pendingReviewDates(st, today, 3), [DATE, '2026-12-03'], 'さかのぼるのは決めた日数まで');
  st.reviewLog = { [DATE]: 'x' };
  assert.deepEqual(pendingReviewDates(st, today), ['2026-12-03'], '送った日より前は含めない');
  st.reviewLog['2026-12-03'] = 'x';
  assert.deepEqual(pendingReviewDates(st, today), []);
  const p = buildDailyReviewPrompt(sampleState(), today, { extraDates: [DATE] });
  assert.ok(p.includes('まだ評価していない日（12/1'), p.slice(0, 200));
  assert.ok(p.includes('📅 まだ評価していなかった日'));
  assert.ok(p.includes('===== 12/1') && p.includes('の記録（まだ評価していない日） ====='));
  assert.ok(p.split('【食事】').length >= 3, 'まとめた日の食事（合計）も入る');
  assert.equal((p.match(/【目標】/g) ?? []).length, 1, '目標は1回だけ');
  assert.ok(!/undefined|NaN/.test(p));
});

test('今からどうする？: 今の時刻・まだのこと・このあと食べられる量・明日の予定と、時刻つきのプランの形が入る', async () => {
  const { buildNowAdvicePrompt, remainingToday } = await import('../js/core/dailyReview.js');
  const st = sampleState();
  st.meals = st.meals.filter((m) => m.slot === 'breakfast'); // 夕食はまだ
  const p = buildNowAdvicePrompt(st, DATE, { hour: 18, minute: 5 });
  for (const s of ['18:05', '（夜）', '【まだのこと】', '食事の記録がまだ', '夕食', '【今日このあと食べられる量（目標の範囲まで）】', 'カロリー あと', '【明日】',
    '🕒 18:05 からのプラン', '⏰ これからやること', '| 時刻 |', '🍽️ 次の食事のおすすめ', '🙅 今日はやめておくこと', '睡眠を優先', '【目標】', '平均心拍152']) {
    assert.ok(p.includes(s), `「${s}」が入っていない`);
  }
  assert.ok(!/undefined|NaN|\[object/.test(p), p);
  assert.ok(!/男性|女性/.test(p), '性別を決めつけない');
  assert.ok(remainingToday(st, DATE).some((x) => x.includes('寝る前のストレッチ')), 'まだのストレッチ');
  assert.ok(!remainingToday(st, DATE).some((x) => x.startsWith('ラン:')), '走った日はランを「まだ」にしない');
});

test('今からどうする？: 夜中は「寝る前の遅い時間」として伝える', async () => {
  const { buildNowAdvicePrompt } = await import('../js/core/dailyReview.js');
  const p = buildNowAdvicePrompt(sampleState(), DATE, { hour: 0, minute: 30 });
  assert.ok(p.includes('0:30（寝る前の遅い時間）'));
});

test('まとめて送る前の日は短く（食べたものの一覧を省く）。今日の分はくわしく', () => {
  const st = sampleState();
  const p = buildDailyReviewPrompt(st, '2026-12-02', { extraDates: [DATE] });
  const before = p.slice(p.indexOf('===== 12/1'), p.indexOf('===== 12/2'));
  assert.ok(!before.includes('豚の生姜焼き'), '前の日は食べたものの一覧なし');
  assert.ok(before.includes('- 実績:'), '前の日も合計は入る');
});
