import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlan, paceZones, raceDayDetail } from '../js/core/plan.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';
import { workoutSteps, workoutKeyFor } from '../js/core/workout.js';

const RACE = '2027-01-31';
const plan = generatePlan({ startDate: '2026-11-30', raceDate: RACE, racePaceSec: 256, weekdays: DEFAULT_SETTINGS.training.weekdays });
const z = paceZones(256);
const on = (d) => plan.find((s) => s.date === d && !s.optional);

test('ポイント練習は流れ（ウォームアップ → 本練習 → クールダウン）に分解', () => {
  assert.equal(workoutKeyFor(on('2026-12-08'), RACE), 'tt5k');
  const thr = workoutSteps(on('2026-12-15'), RACE, z);
  assert.equal(thr.length, 3);
  assert.match(thr[1].text, /2回くり返し: 閾値走 12分 → ジョグ 3分/);
  assert.deepEqual(thr[1].pace, z.threshold);
  assert.match(workoutSteps(on('2026-12-01'), RACE, z)[1].text, /流し 20秒（8割の力で） → 歩き・ジョグ 1分/);
  const int = workoutSteps(on('2026-12-29'), RACE, z);
  assert.match(int[1].text, /5回くり返し: 速く 1km → ジョグ 400m/);
});

test('大会ペースを含むロング走は距離に合わせる。普通のジョグは流れなし', () => {
  const long = on('2027-01-09');
  const st = workoutSteps({ ...long, distanceKm: 15 }, RACE, z);
  assert.equal(st[0].text, 'ゆっくり 10km');
  assert.equal(st[1].text, '大会ペース 5km');
  assert.equal(workoutSteps(on('2026-12-09'), RACE, z), null);
  assert.equal(workoutSteps({ ...on('2026-12-15'), adjustment: { applied: true, to: { type: 'easy', distanceKm: 5 } } }, RACE, z), null, '体調で変えた日はなし');
});

test('大会当日のペース配分', () => {
  const d = raceDayDetail(5400 / 21.0975);
  assert.match(d, /5km 21:20/);
  assert.match(d, /10km 42:40/);
  assert.match(d, /ゴール 1:30:00/);
});

test('ランの音声ガイド: 距離は目安ペースの時間に。全力・クールダウンは終わり自由。くり返しは本数つき', async () => {
  const { runTimeline } = await import('../js/core/workout.js');
  const int = runTimeline(on('2026-12-29'), RACE, z);
  assert.equal(int[0].title, 'ウォームアップ');
  assert.equal(int[1].sub, '1/5本目');
  assert.equal(int[1].sec, Math.round((z.interval[0] + z.interval[1]) / 2), '1km をインターバルペースの真ん中で');
  assert.ok(int[1].hard);
  assert.equal(int.at(-1).kind, 'open', 'クールダウンは終わり自由');
  const tt = runTimeline(on('2026-12-08'), RACE, z);
  assert.equal(tt[1].kind, 'open');
  assert.ok(tt[1].hard);
  assert.equal(runTimeline(on('2026-12-09'), RACE, z), null, '普通のジョグはなし');
});

test('読み上げる文章: 括弧の中・記号を読まず、本数やセットは自然な言い方に', async () => {
  const { speechText } = await import('../js/ui/workoutPlayer.js');
  assert.equal(speechText('1/5本目、速く、1km'), '1本目、速く、1キロ');
  assert.equal(speechText('斜め懸垂（インバーテッドロウ）、10回'), '斜め懸垂、10回');
  assert.equal(speechText('2/3セット・左脚'), '2セット目、左脚');
  assert.equal(speechText('ジョグ 400m'), 'ジョグ 400メートル');
});

test('筋トレの準備の案内: 最初のセットだけテンポも言う', async () => {
  const { STRENGTH_MENUS } = await import('../js/core/strengthPlan.js');
  const { buildTimeline } = await import('../js/core/workoutSession.js');
  const t = buildTimeline(STRENGTH_MENUS.baseA);
  assert.match(t[0].say, /下ろす2秒、上げる1秒/);
  assert.doesNotMatch(t[2].say, /下ろす/, '左脚の準備では言わない');
});
