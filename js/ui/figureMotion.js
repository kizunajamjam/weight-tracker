// 棒人間を「楽しく」動かす（純粋関数。時間 → ポーズと飾り）
//
// - 回数の種目: 下ろすはなめらかに沈み、上げるはバネのように少し行き過ぎて戻る。動きの残像つき。
//   1回終わるごとに頭のまわりにキラキラ。止めるところは力を入れて小さくプルプル
// - 秒数の種目（プランクなど）: 呼吸に合わせて体がふくらむ。残り10秒は汗をかいてプルプル
// - ストレッチ: 4秒吸って6秒吐く呼吸に合わせて、ゆっくりふくらむ・小さく揺れる
// - 準備: 立つ種目はその場でぴょんぴょん / 休憩: 運動のあとにバンザイで小ジャンプ → 足踏み
// - 完了: ジャンプしてバンザイ、紙吹雪
// 「視差効果を減らす」の設定では、飾りをつけず姿勢だけを変える。

import { lerpPose, DANCE_POSES, JUMP_POSES, STAND_POSE, ICON_RUN, headOf, GROUND } from './stickFigure.js';
import { repPosition } from '../core/workoutSession.js';

const clamp01 = (k) => Math.max(0, Math.min(1, k));
export const easeInOut = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
/** 少し行き過ぎて戻る（バネ）。0 → 0、1 → 1、途中で 1 を少し超える */
export const easeOutBack = (k, s = 1.3) => { const x = clamp01(k) - 1; return 1 + (s + 1) * x ** 3 + s * x ** 2; };

/** 立っている姿勢か（弾ませてよいか） */
export const isStanding = (p) => String(p.anchor ?? 'ankle0').startsWith('ankle') && Math.abs(p.t) < 35;

/** 頭のまわりに広がるキラキラ（k: 0 → 1 で広がって消える） */
export function burst([cx, cy], k, n = 6) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * 2 * Math.PI + 0.4;
    const d = 7 + 15 * easeInOut(k);
    out.push({ x: cx + Math.cos(ang) * d, y: cy + Math.sin(ang) * d * 0.85, r: 1.2 + 2.8 * (1 - k), o: 1 - k * k });
  }
  return out;
}

/** 汗のしずく（頭の左右から、0.8秒ごとに交互に飛ぶ） */
const sweat = (head, e) => {
  const i = Math.floor(e / 0.8) % 2;
  const k = (e % 0.8) / 0.8;
  const side = i ? 1 : -1;
  return [{ x: head[0] + side * (7 + k * 7), y: head[1] - 7 + k * 12, o: 1 - k * k }];
};

/**
 * @param {object} o
 * @param {object} o.step 今のステップ（buildTimeline / stretchTimeline の1つ）
 * @param {number} o.elapsed ステップを始めてからの秒数
 * @param {{a: object, b: object}} o.poses 始めと終わりのポーズ（筋トレは top / bottom）
 * @param {string|null} [o.prevKind] 1つ前のステップの種類
 * @param {boolean} [o.reduce] 動きを減らす
 * @param {{step: object, poses: object}|null} [o.next] 次の運動（準備・休憩の終わりに見本を見せる）
 * @returns {{ pose: object, fx: object }}
 */
function baseMotion({ step, elapsed, poses, prevKind = null, reduce = false, next = null }) {
  const { a, b } = poses;
  const e = Math.max(0, elapsed);
  const left = (step.sec ?? 0) - e;
  const fx = {};
  if (step.kind === 'reps') {
    const pos = repPosition(step, e);
    const ph = step.tempo[pos.phase];
    const k = clamp01(1 - pos.phaseLeft / ph.sec);
    let pose;
    if (ph.tone === 'down') pose = lerpPose(a, b, easeInOut(k));
    else if (ph.tone === 'up') pose = reduce ? lerpPose(b, a, easeInOut(k)) : lerpPose(b, a, easeOutBack(k));
    else {
      // 止める: 直前の動きの終わりの姿勢のまま
      const prev = [...step.tempo.slice(0, pos.phase)].reverse().find((t) => t.tone !== 'hold') ?? [...step.tempo].reverse().find((t) => t.tone !== 'hold');
      pose = prev?.tone === 'up' ? a : b;
    }
    if (reduce) return { pose, fx };
    if (ph.tone === 'down' || ph.tone === 'up') {
      // 残像（少し前の姿勢を薄く）
      const at = (kk) => (ph.tone === 'down' ? lerpPose(a, b, easeInOut(kk)) : lerpPose(b, a, easeOutBack(kk)));
      fx.ghosts = [0.24, 0.12].filter((d) => k > d).map((d, i) => ({ pose: at(k - d), o: i ? 0.3 : 0.16 }));
      if (isStanding(a)) {
        fx.shadow = true;
        fx.sy = ph.tone === 'down' ? 1 - 0.035 * easeInOut(k) : 1 + 0.045 * Math.sin(Math.PI * k);
        fx.sx = 2 - fx.sy;
      }
    } else {
      fx.dx = Math.sin(e * 52) * 0.4; // 力を入れてプルプル
      if (isStanding(a)) fx.shadow = true;
    }
    // 1回終わったらキラキラ
    const per = step.tempo.reduce((s, t) => s + t.sec, 0);
    const since = e - (pos.rep - 1) * per;
    if (pos.rep > 1 && since < 0.6) fx.sparkles = burst(headOf(a), since / 0.6, 7).map((p, i) => ({ ...p, c: i }));
    // 1回終わったら体がポンと弾む
    if (pos.rep > 1 && since < 0.35) {
      const pop = 1 + 0.06 * Math.sin((Math.PI * since) / 0.35);
      fx.sx = (fx.sx ?? 1) * pop; fx.sy = (fx.sy ?? 1) * pop;
    }
    // 頭は少し遅れてついてくる（上げると沈み、下ろすと浮く）
    if (ph.tone === 'up') fx.head = [0, 1.6 * Math.sin(Math.PI * k)];
    else if (ph.tone === 'down') fx.head = [0, -1.1 * Math.sin(Math.PI * k)];
    return { pose, fx };
  }
  if (step.kind === 'hold') {
    if (step.move || (step.interval && a !== b)) {
      // 動く種目・インターバル: 2つの姿勢を行き来する
      const period = step.interval ? 3 : 2.5;
      const kk = (x) => (1 - Math.cos((x / period) * 2 * Math.PI)) / 2;
      const pose = lerpPose(a, b, kk(e));
      if (reduce) return { pose, fx };
      fx.ghosts = [0.3, 0.15].map((d, i) => ({ pose: lerpPose(a, b, kk(Math.max(0, e - d))), o: i ? 0.3 : 0.16 }));
      if (isStanding(a)) { fx.shadow = true; fx.dy = -1.2 * Math.abs(Math.sin((e / period) * 2 * Math.PI)); }
      if (step.exerciseId && left <= 10 && step.sec > 15) fx.drops = sweat(headOf(pose), e);
      return { pose, fx };
    }
    const pose = b;
    if (reduce) return { pose, fx };
    if (isStanding(pose)) fx.shadow = true;
    if (step.breathe || step.how) {
      // ストレッチ: 4秒吸って6秒吐く。吸うとふくらみ、吐くと戻る。ゆっくり揺れる
      const c = e % 10;
      const amp = c < 4 ? easeInOut(c / 4) : 1 - easeInOut((c - 4) / 6);
      fx.sy = 1 + 0.03 * amp;
      fx.sx = 1 + 0.012 * amp;
      fx.rot = Math.sin((e / 7) * 2 * Math.PI) * 1.2;
      if (left > 0 && left <= 0.8) fx.sparkles = burst(headOf(pose), 1 - left / 0.8, 4);
      return { pose, fx };
    }
    // 筋トレのキープ（プランクなど）: 呼吸でふくらむ。残り10秒は汗とプルプル
    fx.sy = 1 + 0.015 * Math.sin((e / 3) * 2 * Math.PI);
    if (left <= 10 && step.sec > 15) {
      fx.dx = Math.sin(e * 50) * 0.45;
      fx.drops = sweat(headOf(pose), e);
    }
    return { pose, fx };
  }
  if (step.kind === 'rest') {
    const afterWork = prevKind === 'reps' || prevKind === 'hold';
    if (afterWork && e < 0.9) {
      // おつかれのバンザイ小ジャンプ
      const q = e / 0.9;
      const pose = q < 0.25 ? lerpPose(STAND_POSE, JUMP_POSES.crouch, easeInOut(q / 0.25))
        : q < 0.7 ? lerpPose(JUMP_POSES.crouch, JUMP_POSES.air, easeOutBack((q - 0.25) / 0.2))
          : lerpPose(JUMP_POSES.air, STAND_POSE, easeInOut((q - 0.7) / 0.3));
      if (reduce) return { pose: STAND_POSE, fx };
      fx.shadow = true;
      if (q >= 0.25 && q < 0.85) fx.dy = -6 * Math.sin(Math.PI * clamp01((q - 0.25) / 0.6));
      // 腕が枠からはみ出さないよう、跳ぶ間だけ少し小さく
      const sc = 1 - 0.16 * Math.sin(Math.PI * q);
      fx.sx = sc; fx.sy = sc;
      fx.sparkles = burst(headOf(JUMP_POSES.air), clamp01((q - 0.3) / 0.7), 7).map((s) => ({ ...s, y: GROUND - (GROUND - s.y) * sc + (fx.dy ?? 0) }));
      return { pose, fx };
    }
    // 休憩の終わりは、次の種目の見本
    if (next && left <= previewSec(step)) {
      const d = demoMotion(next, e, left, reduce);
      return { ...d, preview: true };
    }
    if (reduce) return { pose: STAND_POSE, fx };
    // ダンス: 足踏みしながらこぶしを突き上げる。頭もノリノリ、音符が飛ぶ
    const period = 1.1;
    const t = e - (afterWork ? 0.9 : 0);
    const w = (t / period) * 2 * Math.PI;
    const pose = lerpPose(DANCE_POSES[0], DANCE_POSES[1], easeInOut((1 - Math.cos(w)) / 2));
    fx.shadow = true;
    fx.dy = -2 * Math.abs(Math.sin(w));
    fx.head = [Math.sin(w) * 1.2, -1.2 * Math.abs(Math.sin(w))];
    const h = headOf(pose);
    fx.notes = [0, 1].map((i) => {
      const k = ((t + i * 0.8) % 1.6) / 1.6;
      const side = i ? -1 : 1;
      return { x: h[0] + side * (13 + k * 9), y: h[1] + 14 - k * 18, s: 1.1 + 0.3 * k, a: Math.sin(t * 5 + i) * 15, o: Math.sin(Math.PI * k) };
    });
    return { pose, fx };
  }
  // 準備: 次の種目の見本の動きをくり返す
  if (next) return { ...demoMotion(next, e, left, reduce), preview: true };
  const pose = a;
  if (reduce) return { pose, fx };
  fx.sy = 1 + 0.015 * Math.sin((e / 3) * 2 * Math.PI);
  return { pose, fx };
}

/**
 * @param {object} o baseMotion と同じ。加えて clock: ガイドを始めてからの秒数（一時停止中は止まる）。背景の泡や頭の揺れに使う
 * @returns {{ pose: object, fx: object, preview?: boolean }}
 */
export function figureMotion(o) {
  const r = baseMotion(o);
  if (o.reduce) return r;
  const clock = o.clock ?? o.elapsed;
  const calm = Boolean(o.step.breathe || (o.step.how && o.step.kind === 'hold'));
  const fx = { ...r.fx, bubbles: bubbles(clock, calm) };
  // 頭がゆらゆら（動きで頭の揺れを決めていないときだけ）
  if (!fx.head) fx.head = [Math.sin(clock * 2.1) * 0.5, Math.sin(clock * 4.2) * (calm ? 0.3 : 0.6)];
  return { ...r, fx };
}

/** 背景でふわふわ上っていく泡（ストレッチはゆっくり） */
export function bubbles(clock, calm = false) {
  return Array.from({ length: 5 }, (_, i) => {
    const speed = (6 + i * 1.7) * (calm ? 0.5 : 1);
    return { x: 12 + i * 22 + Math.sin(clock * 0.8 + i) * 3, y: 104 - ((clock * speed + i * 37) % 112), r: 2 + (i % 3) * 1.3, o: 0.12 + 0.06 * (i % 2) };
  });
}

/** 休憩の最後の何秒を「次の見本」にするか（短い休憩はジャンプのあとすぐ、長い休憩は最後の8秒） */
export function previewSec(step) {
  return step.sec <= 20 ? step.sec - 1 : 8;
}

/**
 * 見本の動き: 回数の種目はテンポどおりに1回ずつくり返す / 動く種目は行き来 /
 * 止まる種目（プランク・ストレッチ）は、立った姿勢からその姿勢になる（立つ種目だけ）→ 呼吸。
 * 最後の0.8秒は始めの姿勢で構える
 */
export function demoMotion(next, e, left = Infinity, reduce = false) {
  const { step, poses } = next;
  const { a, b } = poses;
  if (left < 0.8) {
    const pose = step.kind === 'reps' || step.move || step.interval ? a : b;
    return { pose, fx: !reduce && isStanding(pose) ? { shadow: true } : {} };
  }
  if (step.kind === 'reps') {
    const per = step.tempo.reduce((x, t) => x + t.sec, 0);
    // 1回やったら少し間をあける（何回もくり返して見せる）
    const cycle = per + 0.6;
    const t = e % cycle;
    if (t >= per) return { pose: a, fx: !reduce && isStanding(a) ? { shadow: true } : {} };
    const r = baseMotion({ step: { ...step, sec: per }, elapsed: t, poses, reduce });
    return { pose: r.pose, fx: { ...r.fx, sparkles: undefined } };
  }
  if (step.move || (step.interval && a !== b)) {
    const r = baseMotion({ step: { ...step, sec: 999 }, elapsed: e, poses, reduce });
    return r;
  }
  // 止まる種目
  const pose = b;
  if (reduce) return { pose, fx: {} };
  if (isStanding(pose) && pose !== STAND_POSE) {
    const c = e % 5;
    // 壁などの道具は最初から出しておく
    if (c < 0.5) return { pose: { ...STAND_POSE, props: pose.props }, fx: { shadow: true } };
    if (c < 1.8) return { pose: { ...lerpPose(STAND_POSE, pose, easeInOut((c - 0.5) / 1.3)), props: pose.props }, fx: { shadow: true } };
  }
  return { pose, fx: { shadow: isStanding(pose), sy: 1 + 0.02 * Math.sin((e / 3) * 2 * Math.PI) } };
}

/** 完了: くり返しジャンプしてバンザイ。紙吹雪が降る（t: 秒） */
export function celebrateMotion(t, reduce = false) {
  if (reduce) return { pose: JUMP_POSES.air, fx: {} };
  const period = 1.1;
  const p = (t % period) / period;
  let pose;
  let dy = 0;
  if (p < 0.22) pose = lerpPose(STAND_POSE, JUMP_POSES.crouch, easeInOut(p / 0.22));
  else if (p < 0.72) {
    const q = (p - 0.22) / 0.5;
    pose = lerpPose(JUMP_POSES.crouch, JUMP_POSES.air, easeOutBack(Math.min(1, q * 2.5)));
    dy = -13 * Math.sin(Math.PI * q);
  } else {
    const q = (p - 0.72) / 0.28;
    pose = q < 0.4 ? lerpPose(JUMP_POSES.air, JUMP_POSES.crouch, easeInOut(q / 0.4)) : lerpPose(JUMP_POSES.crouch, STAND_POSE, easeInOut((q - 0.4) / 0.6));
  }
  const confetti = Array.from({ length: 18 }, (_, i) => {
    const speed = 16 + ((i * 37) % 13);
    return { x: ((i * 53) % 104) + 8 + Math.sin(t * 2 + i) * 4, y: ((t * speed + i * 29) % 115) - 10, a: t * 220 + i * 40, c: i, o: 1 };
  });
  const sparkles = p >= 0.35 && p < 0.72 ? burst(headOf(JUMP_POSES.air), (p - 0.35) / 0.37, 6).map((s) => ({ ...s, y: s.y + dy })) : [];
  // 跳んでも枠からはみ出さないよう、少し小さく描く
  const k = 0.82;
  return { pose, fx: { dy, shadow: true, confetti, bubbles: bubbles(t), head: [0, dy < 0 ? 1.5 * Math.sin(Math.PI * clamp01((p - 0.22) / 0.5)) : 0], sparkles: sparkles.map((s) => ({ ...s, y: GROUND - (GROUND - s.y) * k, c: s.c })).map((s, i) => ({ ...s, c: i })), sy: (dy < 0 ? 1.03 : 1) * k, sx: (dy < 0 ? 0.97 : 1) * k } };
}

/** ガイドの開始画面: アイコンの人が楽しそうに走る（t: 秒）。動きを減らす設定ではアイコンと同じ止まった絵 */
export function runnerMotion(t, reduce = false) {
  if (reduce) return { pose: ICON_RUN[0], fx: {} };
  const period = 0.8;
  const w = (t / period) * 2 * Math.PI;
  const at = (x) => lerpPose(ICON_RUN[0], ICON_RUN[1], (1 - Math.cos((x / period) * 2 * Math.PI)) / 2);
  return {
    pose: at(t),
    fx: { dy: -3 * Math.abs(Math.sin(w)), shadow: true, ghosts: [{ pose: at(t - 0.1), o: 0.18 }], head: [0, 1.2 * Math.abs(Math.sin(w))], bubbles: bubbles(t) },
  };
}
