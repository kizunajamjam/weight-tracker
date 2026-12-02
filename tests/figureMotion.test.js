import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figureMotion, celebrateMotion, easeOutBack, isStanding } from '../js/ui/figureMotion.js';
import { figureSvg, STRENGTH_POSES, STAND_POSE } from '../js/ui/stickFigure.js';
import { buildTimeline } from '../js/core/workoutSession.js';
import { STRENGTH_MENUS } from '../js/core/strengthPlan.js';

const squat = { a: STRENGTH_POSES.squat.top, b: STRENGTH_POSES.squat.bottom };
const plank = { a: STRENGTH_POSES.plank.top, b: STRENGTH_POSES.plank.top };
const repsStep = buildTimeline(STRENGTH_MENUS.circuitC).find((s) => s.kind === 'reps' && s.exerciseId === 'squat');

test('バネのイージング: 0 と 1 は端、途中で少し行き過ぎる', () => {
  assert.ok(Math.abs(easeOutBack(0)) < 1e-9);
  assert.ok(Math.abs(easeOutBack(1) - 1) < 1e-9);
  assert.ok(Math.max(...[0.6, 0.7, 0.8, 0.9].map((k) => easeOutBack(k))) > 1.02);
  assert.ok(isStanding(STAND_POSE) && isStanding(squat.a) && !isStanding(plank.a));
});

test('回数の種目: 動いている間は残像、1回終わるとキラキラ。動きを減らす設定では飾りなし', () => {
  assert.ok(repsStep, 'スクワットの回数ステップ');
  const per = repsStep.tempo.reduce((a, t) => a + t.sec, 0);
  const mid = figureMotion({ step: repsStep, elapsed: repsStep.tempo[0].sec * 0.6, poses: squat });
  assert.ok(mid.fx.ghosts?.length >= 1, '残像');
  assert.ok(mid.fx.shadow, '立つ種目は影');
  const done = figureMotion({ step: repsStep, elapsed: per + 0.1, poses: squat });
  assert.ok(done.fx.sparkles?.length, '2回目の始めにキラキラ');
  assert.ok(!figureMotion({ step: repsStep, elapsed: 0.1, poses: squat }).fx.sparkles, '1回目の始めはなし');
  const calm = figureMotion({ step: repsStep, elapsed: per + 0.1, poses: squat, reduce: true });
  assert.deepEqual(calm.fx, {});
});

test('キープの種目は残り10秒で汗。休憩は運動のあとにジャンプ → 足踏み', () => {
  const hold = { kind: 'hold', sec: 40, title: 'プランク', exerciseId: 'plank' };
  assert.ok(!figureMotion({ step: hold, elapsed: 5, poses: plank }).fx.drops);
  assert.ok(figureMotion({ step: hold, elapsed: 35, poses: plank }).fx.drops?.length);
  const rest = { kind: 'rest', sec: 60 };
  const hop = figureMotion({ step: rest, elapsed: 0.45, poses: { a: STAND_POSE, b: STAND_POSE }, prevKind: 'reps' });
  assert.ok(hop.fx.dy < 0 && hop.fx.sparkles?.length, 'バンザイで小ジャンプ');
  const march1 = figureMotion({ step: rest, elapsed: 3, poses: { a: STAND_POSE, b: STAND_POSE }, prevKind: 'reps' });
  const march2 = figureMotion({ step: rest, elapsed: 3.6, poses: { a: STAND_POSE, b: STAND_POSE }, prevKind: 'reps' });
  assert.notDeepEqual(march1.pose.legs, march2.pose.legs, '足踏みで脚が動く');
});

test('完了のお祝い: ジャンプと紙吹雪。SVG に飾りが入る', () => {
  const air = celebrateMotion(0.5);
  assert.ok(air.fx.dy < -10 && air.fx.confetti.length > 10);
  const svg = figureSvg(air.pose, air.fx);
  assert.match(svg, /transform="translate\(/);
  assert.match(svg, /<rect [^>]*rotate\(/, '紙吹雪');
  assert.match(svg, /sf-shadow/);
  assert.deepEqual(celebrateMotion(0.5, true).fx, {});
  assert.doesNotMatch(figureSvg(STAND_POSE), /transform=|sf-shadow|sf-spark/, '飾りなしなら今までどおり');
  assert.ok(!/NaN|undefined/.test(svg));
});

test('全部の筋トレ・休憩・準備のステップで、NaN のない絵が描ける', () => {
  for (const m of Object.values(STRENGTH_MENUS)) {
    const t = buildTimeline(m);
    t.forEach((st, i) => {
      const p = STRENGTH_POSES[st.exerciseId];
      const poses = p ? { a: p.top, b: p.bottom ?? p.top } : { a: STAND_POSE, b: STAND_POSE };
      for (const e of [0, 0.3, 1.7, st.sec - 0.2]) {
        const { pose, fx } = figureMotion({ step: st, elapsed: e, poses, prevKind: t[i - 1]?.kind });
        assert.ok(!/NaN|undefined/.test(figureSvg(pose, fx)), `${m.key} ${i} ${st.kind} ${e}`);
      }
    });
  }
});

test('準備と休憩の終わりは、次の種目の見本の動き', async () => {
  const { previewSec } = await import('../js/ui/figureMotion.js');
  const t = buildTimeline(STRENGTH_MENUS.baseA);
  const [prep, work] = t;
  const P = { a: STRENGTH_POSES.bulgarian.top, b: STRENGTH_POSES.bulgarian.bottom };
  const next = { step: work, poses: P };
  const frames = [0.3, 1.2, 2.2].map((e) => figureMotion({ step: prep, elapsed: e, poses: P, next }));
  assert.ok(frames.every((f) => f.preview), '準備中は見本');
  assert.notDeepEqual(frames[0].pose.legs, frames[1].pose.legs, '見本が動く');
  const ready = figureMotion({ step: prep, elapsed: prep.sec - 0.3, poses: P, next });
  assert.deepEqual(ready.pose, P.a, '最後は始めの姿勢で構える');
  // 休憩: 長い休憩は最後の8秒、短い休憩はジャンプのあとすぐ
  const rest = { kind: 'rest', sec: 75 };
  const stand = { a: STAND_POSE, b: STAND_POSE };
  assert.ok(!figureMotion({ step: rest, elapsed: 30, poses: stand, prevKind: 'reps', next }).preview);
  assert.ok(figureMotion({ step: rest, elapsed: 70, poses: stand, prevKind: 'reps', next }).preview);
  assert.equal(previewSec({ sec: 15 }), 14);
  assert.ok(figureMotion({ step: { kind: 'rest', sec: 15 }, elapsed: 3, poses: stand, prevKind: 'hold', next }).preview);
  assert.ok(!figureMotion({ step: { kind: 'rest', sec: 15 }, elapsed: 0.5, poses: stand, prevKind: 'hold', next }).preview, '最初はおつかれジャンプ');
});

test('開始画面: アイコンと同じ走りのポーズで走る。動きを減らす設定ではアイコンと同じ絵', async () => {
  const { runnerMotion } = await import('../js/ui/figureMotion.js');
  const { ICON_RUN } = await import('../js/ui/stickFigure.js');
  assert.deepEqual(runnerMotion(1, true).pose, ICON_RUN[0]);
  const a = runnerMotion(0.1); const b = runnerMotion(0.5);
  assert.notDeepEqual(a.pose.legs, b.pose.legs);
  assert.ok(!/NaN|undefined/.test(figureSvg(a.pose, a.fx)));
  assert.match(figureSvg(ICON_RUN[0]), /<path d="M[^"]*C/, '関節はなめらかなカーブ');
});

test('楽しげな動き: 背景の泡・頭の揺れ、休憩はダンスと音符、1回ごとに体が弾む。動きを減らす設定ではなし', () => {
  const rest = { kind: 'rest', sec: 60 };
  const stand = { a: STAND_POSE, b: STAND_POSE };
  const d = figureMotion({ step: rest, elapsed: 3, poses: stand, prevKind: 'reps', clock: 40 });
  assert.equal(d.fx.notes.length, 2);
  assert.equal(d.fx.bubbles.length, 5);
  assert.ok(d.fx.head);
  assert.match(figureSvg(d.pose, d.fx), /sf-note[\s\S]*sf-bubble|sf-bubble[\s\S]*sf-note/);
  const per = repsStep.tempo.reduce((a, t) => a + t.sec, 0);
  const pop = figureMotion({ step: repsStep, elapsed: per + 0.17, poses: squat });
  assert.ok(pop.fx.sx > 1 && pop.fx.sy > 1, '体がポンと弾む');
  assert.ok(pop.fx.sparkles.some((s) => s.c != null), 'カラフルなキラキラ');
  const calm = figureMotion({ step: rest, elapsed: 3, poses: stand, prevKind: 'reps', clock: 40, reduce: true });
  assert.ok(!calm.fx.bubbles && !calm.fx.notes);
});
