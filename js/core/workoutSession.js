// 筋トレの音声ガイド: メニューから「タイムライン」（声・カウントダウン・テンポ・休憩の並び）を作る（純粋関数）
//
// ステップの種類:
//   { kind: 'prep', sec, say, title, sub }           準備（種目の紹介 → 3・2・1）
//   { kind: 'reps', sec, reps, tempo, title, sub }   回数の種目。tempo = [{ label, sec, tone }] を reps 回くり返す
//   { kind: 'hold', sec, title, sub }                秒数の種目（プランクなど）
//   { kind: 'rest', sec, title, sub, say }           休憩（次の内容を予告）
// UI はこの並びを順に再生するだけにする。

import { EXERCISE_BY_ID, UNILATERAL } from './strength.js';

/** 1回あたりのテンポ（秒）。tone: 'down' 低い音 / 'up' 高い音 / 'hold' 中くらいの音 */
export const TEMPO = Object.freeze({
  squat: [['下ろす', 2, 'down'], ['上げる', 1, 'up']],
  bulgarian: [['下ろす', 2, 'down'], ['上げる', 1, 'up']],
  splitsquat: [['下ろす', 2, 'down'], ['上げる', 1, 'up']],
  adductor: [['上げる', 1, 'up'], ['止める', 1, 'hold'], ['下ろす', 2, 'down']],
  pronerow: [['引く', 1, 'up'], ['止める', 1, 'hold'], ['戻す', 2, 'down']],
  lunge: [['下ろす', 2, 'down'], ['戻る', 1, 'up']],
  stepup: [['上る', 1, 'up'], ['下りる', 2, 'down']],
  calf: [['上げる', 1, 'up'], ['止める', 1, 'hold'], ['下ろす', 3, 'down']],
  hipbridge: [['上げる', 1, 'up'], ['止める', 2, 'hold'], ['下ろす', 2, 'down']],
  slhipbridge: [['上げる', 1, 'up'], ['止める', 2, 'hold'], ['下ろす', 2, 'down']],
  clamshell: [['開く', 1, 'up'], ['閉じる', 2, 'down']],
  monsterwalk: [['1歩', 1, 'up']],
  nordic: [['ゆっくり倒れる', 4, 'down'], ['手をついて戻る', 3, 'up']],
  slrdl: [['倒す', 2, 'down'], ['起きる', 2, 'up']],
  legcurl: [['引き寄せる', 2, 'up'], ['伸ばす', 2, 'down']],
  deadbug: [['伸ばす', 2, 'down'], ['戻す', 2, 'up']],
  birddog: [['伸ばす', 1, 'up'], ['止める', 2, 'hold'], ['戻す', 1, 'down']],
  pushup: [['下ろす', 2, 'down'], ['押す', 1, 'up']],
  invrow: [['引く', 1, 'up'], ['戻す', 2, 'down']],
  pikepushup: [['下ろす', 2, 'down'], ['押す', 1, 'up']],
});
const DEFAULT_TEMPO = [['下ろす', 2, 'down'], ['上げる', 1, 'up']];

/**
 * インターバル（時間で区切る）でのテンポ。上げる・押す・引くは速く（1秒）、下ろす・戻すはコントロールして（2秒）。
 * 1回の秒数は「運動45秒 ÷ メニューの目安回数」に近くして、時間いっぱい同じリズムで続けられるようにする。
 * ここにない種目は TEMPO と同じ
 */
export const INTERVAL_TEMPO = Object.freeze({
  hipbridge: [['上げる', 1, 'up'], ['止める', 1, 'hold'], ['下ろす', 2, 'down']],
  slhipbridge: [['上げる', 1, 'up'], ['止める', 1, 'hold'], ['下ろす', 2, 'down']],
  invrow: [['引く', 1, 'up'], ['止める', 1, 'hold'], ['戻す', 2, 'down']],
  pikepushup: [['下ろす', 3, 'down'], ['押す', 1, 'up']],
  calf: [['上げる', 1, 'up'], ['止める', 1, 'hold'], ['下ろす', 2, 'down']],
});
const tempoOf = (id, interval = false) => ((interval && INTERVAL_TEMPO[id]) || TEMPO[id] || DEFAULT_TEMPO).map(([label, sec, tone]) => ({ label, sec, tone }));
const tempoSay = (tempo) => tempo.map((t) => `${t.label}${t.sec}秒`).join('、');

/** セットの間の休み（秒）。脚・お尻は長め、体幹・上半身は短め */
export function restSecFor(category) {
  return ['lower', 'hip', 'hamstring'].includes(category) ? 75 : 40;
}

const SIDES = ['右', '左'];
const unit = (it) => (it.unit === 'sec' ? '秒' : '回');

/**
 * @param {object} menu STRENGTH_MENUS の1つ（format・items）
 * @param {object} [opt]
 * @param {number|null} [opt.maxSets] セット数（周回数）の上限。初めての週に減らすとき
 * @returns {Array<object>}
 */
export function buildTimeline(menu, { maxSets = null, interval = null } = {}) {
  const steps = [];
  const items = menu.items.map((it) => ({ ...it, sets: maxSets ? Math.min(it.sets, maxSets) : it.sets }));
  if (interval) return intervalTimeline(menu, items, interval);
  const sideLabel = (it, side) => (side ? `${side}${['sideplank', 'copenhagen', 'clamshell', 'adductor'].includes(it.exerciseId) ? '側' : '脚'}` : null);
  const work = (it, setLabel, side) => {
    const name = EXERCISE_BY_ID[it.exerciseId]?.name ?? it.name;
    const sub = [setLabel, sideLabel(it, side)].filter(Boolean).join('・');
    if (it.unit === 'sec') return { kind: 'hold', sec: it.reps, title: name, sub, exerciseId: it.exerciseId };
    const tempo = tempoOf(it.exerciseId);
    const per = tempo.reduce((a, t) => a + t.sec, 0);
    return { kind: 'reps', sec: per * it.reps, reps: it.reps, tempo, title: name, sub, exerciseId: it.exerciseId };
  };
  const prep = (it, setLabel, side, sec = 5) => {
    const name = EXERCISE_BY_ID[it.exerciseId]?.name ?? it.name;
    const sl = sideLabel(it, side);
    // 最初のセットだけ、動きのテンポも言う（例: 下ろす2秒、上げる1秒）
    const tempo = sec >= 8 && it.unit !== 'sec' ? `。${(TEMPO[it.exerciseId] ?? DEFAULT_TEMPO).map(([l, s]) => `${l}${s}秒`).join('、')}` : '';
    return { kind: 'prep', sec, title: name, sub: [setLabel, sl].filter(Boolean).join('・'), say: `${name}${sl ? `、${sl}` : ''}、${it.reps}${unit(it)}${tempo}`, exerciseId: it.exerciseId };
  };
  const sidesOf = (it) => (UNILATERAL.has(it.exerciseId) ? SIDES : [null]);

  if (menu.format === 'circuit') {
    const rounds = Math.max(...items.map((it) => it.sets));
    for (let r = 1; r <= rounds; r++) {
      const list = items.filter((it) => it.sets >= r);
      list.forEach((it, i) => {
        for (const side of sidesOf(it)) {
          steps.push(prep(it, `${r}周目`, side, r === 1 && i === 0 && side !== '左' ? 8 : 4));
          steps.push(work(it, `${r}周目`, side));
        }
      });
      if (r < rounds) steps.push({ kind: 'rest', sec: 60, title: '休憩', sub: `次は ${r + 1}周目`, say: `${r}周目終了。1分休憩。` });
    }
    return steps;
  }

  items.forEach((it, i) => {
    for (let s = 1; s <= it.sets; s++) {
      const setLabel = `${s}/${it.sets}セット`;
      sidesOf(it).forEach((side, k) => {
        steps.push(prep(it, setLabel, side, s === 1 && k === 0 ? 10 : 5));
        steps.push(work(it, setLabel, side));
      });
      const last = s === it.sets;
      const next = last ? items[i + 1] : it;
      if (!next) continue;
      // メニューに休憩の指定があれば（強化版は短め）それを使う
      const heavy = ['lower', 'hip', 'hamstring'].includes(it.category);
      const sec = last ? (menu.rest?.next ?? 60) : menu.rest ? (heavy ? menu.rest.legs : menu.rest.other) : restSecFor(it.category);
      const nextName = EXERCISE_BY_ID[next.exerciseId]?.name ?? next.name;
      steps.push({ kind: 'rest', sec, title: '休憩', sub: last ? `次は ${nextName}` : `次は ${s + 1}セット目`, say: last ? `休憩${sec}秒。次は${nextName}。` : `休憩${sec}秒。` });
    }
  });
  return steps;
}

/** インターバルのプリセット（運動秒 / 休憩秒） */
export const INTERVAL_PRESETS = Object.freeze([
  { key: '40-20', work: 40, rest: 20, label: '40秒運動・20秒休憩（おすすめ）' },
  { key: '30-30', work: 30, rest: 30, label: '30秒運動・30秒休憩（やさしめ）' },
  { key: '45-15', work: 45, rest: 15, label: '45秒運動・15秒休憩（きつめ）' },
]);

/**
 * インターバル形式: 回数ではなく「運動 work 秒 → 休憩 rest 秒」をくり返す。
 * 片脚の種目は右・左を別の運動として行う。サーキットは1周ごとに60秒の休憩を足す。
 */
function intervalTimeline(menu, items, { work, rest }) {
  const blocks = []; // { it, label, side }
  const sidesOf = (it) => (UNILATERAL.has(it.exerciseId) ? SIDES : [null]);
  const sideLabel = (it, side) => (side ? `${side}${['sideplank', 'copenhagen', 'clamshell', 'adductor'].includes(it.exerciseId) ? '側' : '脚'}` : null);
  if (menu.format === 'circuit') {
    const rounds = Math.max(...items.map((it) => it.sets));
    for (let r = 1; r <= rounds; r++) {
      for (const it of items.filter((x) => x.sets >= r)) for (const side of sidesOf(it)) blocks.push({ it, label: `${r}周目`, side, round: r });
    }
  } else {
    for (const it of items) for (let s = 1; s <= it.sets; s++) for (const side of sidesOf(it)) blocks.push({ it, label: `${s}/${it.sets}セット`, side });
  }
  const steps = [];
  const nameOf = (it) => EXERCISE_BY_ID[it.exerciseId]?.name ?? it.name;
  const subOf = (b) => [b.label, sideLabel(b.it, b.side)].filter(Boolean).join('・');
  // 回数の種目は、時間いっぱいテンポ（音）に合わせて続ける。秒数の種目（プランクなど）はキープ
  const workStep = (b) => {
    const base = { label: '運動', sec: work, title: nameOf(b.it), sub: subOf(b), exerciseId: b.it.exerciseId, interval: true };
    if (b.it.unit === 'sec') return { kind: 'hold', ...base };
    const tempo = tempoOf(b.it.exerciseId, true);
    const per = tempo.reduce((a, t) => a + t.sec, 0);
    return { kind: 'reps', ...base, tempo, reps: Math.max(1, Math.floor(work / per)), open: true };
  };
  // 初めて出てくる種目だけ、テンポも声で言う（毎回だと長い）
  const told = new Set();
  const tempoHint = (b) => {
    if (b.it.unit === 'sec' || told.has(b.it.exerciseId)) return '';
    told.add(b.it.exerciseId);
    return `。${tempoSay(tempoOf(b.it.exerciseId, true))}`;
  };
  blocks.forEach((b, i) => {
    if (i === 0) steps.push({ kind: 'prep', sec: 8, title: nameOf(b.it), sub: subOf(b), say: `インターバル、${work}秒運動、${rest}秒休憩。最初は${nameOf(b.it)}${b.side ? `、${sideLabel(b.it, b.side)}` : ''}${tempoHint(b)}`, exerciseId: b.it.exerciseId });
    steps.push(workStep(b));
    const next = blocks[i + 1];
    if (!next) return;
    const roundBreak = next.round && next.round !== b.round;
    const sec = roundBreak ? 60 : rest;
    const nextText = `${nameOf(next.it)}${next.side ? `、${sideLabel(next.it, next.side)}` : ''}`;
    steps.push({ kind: 'rest', sec, title: '休憩', sub: `次は ${nextText}`, say: `${roundBreak ? `${b.round}周目終了。1分休憩。` : '休憩。'}次は${nextText}${tempoHint(next)}` });
  });
  return steps;
}

/**
 * 途中から再開するためのタイムライン。fromIndex 以降で最初の運動（回数・キープ）から始め、
 * その前に「続きから」の準備（8秒）を入れる。各ステップの abs は元の並びでの位置
 */
export function resumeTimeline(steps, fromIndex) {
  const withAbs = steps.map((s, i) => ({ ...s, abs: i }));
  const w = withAbs.findIndex((s, i) => i >= fromIndex && (s.kind === 'reps' || s.kind === 'hold'));
  if (w < 0) return withAbs.slice(fromIndex);
  const t = withAbs[w];
  return [{ kind: 'prep', sec: 8, title: t.title, sub: t.sub, say: `続きから。${t.title}、${t.sub}`, exerciseId: t.exerciseId, abs: w }, ...withAbs.slice(w)];
}

/** 全体の時間（秒） */
export function timelineSec(steps) {
  return steps.reduce((a, s) => a + s.sec, 0);
}

/**
 * 回数の種目で、経過秒から「何回目・どの動き・残り秒」を求める
 * @returns {{ rep: number, phase: number, label: string, tone: string, phaseLeft: number }}
 */
export function repPosition(step, elapsed) {
  const per = step.tempo.reduce((a, t) => a + t.sec, 0);
  const e = Math.max(0, Math.min(elapsed, step.sec - 1e-6));
  const rep = Math.floor(e / per) + 1;
  let t = e - (rep - 1) * per;
  for (let i = 0; i < step.tempo.length; i++) {
    if (t < step.tempo[i].sec) return { rep, phase: i, label: step.tempo[i].label, tone: step.tempo[i].tone, phaseLeft: step.tempo[i].sec - t };
    t -= step.tempo[i].sec;
  }
  const lastPhase = step.tempo.length - 1;
  return { rep, phase: lastPhase, label: step.tempo[lastPhase].label, tone: step.tempo[lastPhase].tone, phaseLeft: 0 };
}
