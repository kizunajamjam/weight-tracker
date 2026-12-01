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
export function buildTimeline(menu, { maxSets = null } = {}) {
  const steps = [];
  const items = menu.items.map((it) => ({ ...it, sets: maxSets ? Math.min(it.sets, maxSets) : it.sets }));
  const sideLabel = (it, side) => (side ? `${side}${['sideplank', 'copenhagen', 'clamshell'].includes(it.exerciseId) ? '側' : '脚'}` : null);
  const work = (it, setLabel, side) => {
    const name = EXERCISE_BY_ID[it.exerciseId]?.name ?? it.name;
    const sub = [setLabel, sideLabel(it, side)].filter(Boolean).join('・');
    if (it.unit === 'sec') return { kind: 'hold', sec: it.reps, title: name, sub, exerciseId: it.exerciseId };
    const tempo = (TEMPO[it.exerciseId] ?? DEFAULT_TEMPO).map(([label, sec, tone]) => ({ label, sec, tone }));
    const per = tempo.reduce((a, t) => a + t.sec, 0);
    return { kind: 'reps', sec: per * it.reps, reps: it.reps, tempo, title: name, sub, exerciseId: it.exerciseId };
  };
  const prep = (it, setLabel, side, sec = 5) => {
    const name = EXERCISE_BY_ID[it.exerciseId]?.name ?? it.name;
    const sl = sideLabel(it, side);
    return { kind: 'prep', sec, title: name, sub: [setLabel, sl].filter(Boolean).join('・'), say: `${name}${sl ? `、${sl}` : ''}、${it.reps}${unit(it)}`, exerciseId: it.exerciseId };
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
        steps.push(prep(it, setLabel, side, s === 1 && k === 0 ? 8 : 5));
        steps.push(work(it, setLabel, side));
      });
      const last = s === it.sets;
      const next = last ? items[i + 1] : it;
      if (!next) continue;
      const sec = last ? 60 : restSecFor(it.category);
      const nextName = EXERCISE_BY_ID[next.exerciseId]?.name ?? next.name;
      steps.push({ kind: 'rest', sec, title: '休憩', sub: last ? `次は ${nextName}` : `次は ${s + 1}セット目`, say: last ? `休憩${sec}秒。次は${nextName}。` : `休憩${sec}秒。` });
    }
  });
  return steps;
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
