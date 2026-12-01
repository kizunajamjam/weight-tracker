// 時期に合わせた筋トレの予定（純粋関数）
//
// 方針（ランナー・サッカー向けの自宅筋トレ）:
// - 基礎期: フォームを覚えながら回数多め（脚・お尻 ＋ 股関節・体幹）
// - 強化期: 片脚種目で強く（ブルガリアン・片脚RDL・ノルディック）。故障予防の効果が大きい時期
// - 回復週・特異期: 量を減らして維持
// - 調整期: 軽く1回だけ。大会週はなし（ストレッチのみ）
// - 脚の筋トレ（A）は「ポイント練習の日の後」に入れて、楽な日を楽なまま保つ。
//   ポイント練習・ロング走・試合の前日には脚の筋トレを入れない
// - 軽い筋トレ（B: 股関節・体幹）は休養日に
// - 減量のための全身サーキット（C）を週1回（大会の3週前まで）。脚はAで鍛えるので、上半身・体幹が中心で脚は軽め。
//   筋肉を落とさずに脂肪を減らし、消費カロリーも増やす。休養日かジョグの日に
// 予定はその週の練習予定から毎回計算する（保存しない）。

import { addDays, weekStart } from './date.js';
import { phaseFor, effectiveSession } from './plan.js';
import { EXERCISE_BY_ID } from './strength.js';

const items = (list) => list.map(([id, sets, reps]) => {
  const e = EXERCISE_BY_ID[id];
  return { exerciseId: id, name: e.name, category: e.category, unit: e.unit, sets, reps };
});

/**
 * 進め方。
 * - sets: 1種目ずつ、決めたセット数を終えてから次の種目へ（上から順に。難しい・脚に負担の大きい種目を元気なうちに、体幹は最後）
 * - circuit: 上から順に1回ずつ休まず続けて1周。1分休んで、セット数＝周回数だけくり返す
 */
export const FORMATS = Object.freeze({
  sets: { label: '上から順に1種目ずつ', rest: 'セットの間は、脚・お尻の種目は60〜90秒、体幹・股関節の種目は30〜45秒休む。全部のセットを終えてから次の種目へ' },
  circuit: { label: 'サーキット（上から順に1周）', rest: '種目の間は休まず（息を整える10秒まで）。1周したら1分休み、セット数の分だけ周回する' },
});

export const STRENGTH_MENUS = Object.freeze({
  baseA: { key: 'baseA', format: 'sets', title: '筋トレA（脚・お尻）', minutes: 25, note: 'ブルガリアンとノルディックは、初めての週は2セットでOK。翌日に強い筋肉痛が出ない範囲で', items: items([['bulgarian', 3, 8], ['nordic', 3, 3], ['hipbridge', 3, 15], ['calf', 3, 20], ['plank', 3, 40]]) },
  baseB: { key: 'baseB', format: 'sets', title: '筋トレB（股関節・体幹）', minutes: 15, note: '膝・股関節の痛みの予防に', items: items([['clamshell', 2, 15], ['monsterwalk', 2, 15], ['sideplank', 2, 30], ['deadbug', 2, 10]]) },
  buildA: { key: 'buildA', format: 'sets', title: '筋トレA（片脚で強く）', minutes: 30, note: '片脚ずつ。ゆっくり下ろす。カーフは片脚で', items: items([['bulgarian', 3, 8], ['nordic', 3, 5], ['slrdl', 3, 8], ['calf', 3, 15], ['copenhagen', 3, 20]]) },
  buildB: { key: 'buildB', format: 'sets', title: '筋トレB（体幹・上半身）', minutes: 20, note: '後半に腕振りとフォームが崩れないように', items: items([['pushup', 3, 12], ['birddog', 2, 10], ['plank', 3, 45], ['sideplank', 3, 30]]) },
  easyA: { key: 'easyA', format: 'sets', title: '筋トレA（軽め）', minutes: 20, note: '回復週なので2セットまで', items: items([['bulgarian', 2, 8], ['slrdl', 2, 8], ['calf', 2, 15], ['copenhagen', 2, 20]]) },
  peakA: { key: 'peakA', format: 'sets', title: '筋トレA（維持）', minutes: 20, note: '量は減らして強さを保つ。疲れていれば省略してOK', items: items([['bulgarian', 2, 8], ['slrdl', 2, 8], ['calf', 2, 15], ['sideplank', 2, 30]]) },
  peakB: { key: 'peakB', format: 'sets', title: '筋トレB（体幹）', minutes: 10, note: '軽く', items: items([['plank', 2, 40], ['deadbug', 2, 10]]) },
  circuitC: { key: 'circuitC', format: 'circuit', title: '筋トレC（減量サーキット）', minutes: 25, note: '息が上がるテンポで。脚は軽めなので、翌日のランに疲れを残しにくい', items: items([['squat', 3, 15], ['pushup', 3, 12], ['invrow', 3, 10], ['lunge', 3, 10], ['pikepushup', 3, 8], ['mountainclimber', 3, 30]]) },
  circuitLight: { key: 'circuitLight', format: 'circuit', title: '筋トレC（減量サーキット・軽め）', minutes: 15, note: '疲れを残さないよう2周まで', items: items([['squat', 2, 12], ['pushup', 2, 10], ['invrow', 2, 10], ['mountainclimber', 2, 30]]) },
  taperA: { key: 'taperA', format: 'sets', title: '筋トレ（ごく軽め）', minutes: 10, note: '筋肉痛が出ない軽さで。ノルディックはしない', items: items([['hipbridge', 2, 12], ['calf', 2, 15], ['plank', 2, 30]]) },
});

const PHASE_MENUS = {
  基礎期: ['baseA', 'baseB', 'circuitC'],
  強化期: ['buildA', 'buildB', 'circuitC'],
  回復週: ['easyA', 'baseB', 'circuitLight'],
  特異期: ['peakA', 'peakB', 'circuitLight'],
  調整期: ['taperA'],
};

const HARD = new Set(['interval', 'threshold', 'long', 'race', 'soccer']);
const QUALITY = new Set(['interval', 'threshold']);

/**
 * その週の筋トレの予定。[{ date, menu }]
 * @param {Array} planSessions
 * @param {string} anyDate
 * @param {string} raceDate
 */
export function weekStrengthPlan(planSessions, anyDate, raceDate) {
  const ws = weekStart(anyDate);
  const keys = PHASE_MENUS[phaseFor(ws, raceDate)] ?? [];
  if (!keys.length) return [];
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const typesOn = (d) => planSessions.filter((s) => s.date === d && !s.optional && s.status !== 'skipped').map((s) => effectiveSession(s).type);
  const has = (d, set) => typesOn(d).some((t) => set.has(t));
  const isRest = (d) => !typesOn(d).some((t) => t !== 'rest');
  const beforeHard = (d) => has(addDays(d, 1), HARD);
  const afterSoccer = (d) => typesOn(addDays(d, -1)).includes('soccer');

  // A（脚）: ポイント練習の日 → 翌日がきつくない楽なジョグの日 → 翌日がきつくない休養日
  const okA = (d) => !beforeHard(d) && !afterSoccer(d) && !has(d, new Set(['long', 'race', 'soccer']));
  const aDay = days.find((d) => has(d, QUALITY) && okA(d))
    ?? days.find((d) => !isRest(d) && !has(d, HARD) && okA(d))
    ?? days.find((d) => isRest(d) && okA(d));
  const out = [];
  if (aDay) out.push({ date: aDay, menu: STRENGTH_MENUS[keys[0]] });
  // B（軽い）: A と連続しない休養日 → 楽なジョグの日。試合・大会の前日と当日は避ける
  if (keys[1]) {
    const far = (d) => !aDay || Math.abs((Date.parse(d) - Date.parse(aDay)) / 864e5) >= 2;
    const okB = (d) => far(d) && !has(d, new Set(['soccer', 'race', 'long'])) && !has(addDays(d, 1), new Set(['soccer', 'race']));
    const bDay = days.find((d) => isRest(d) && okB(d)) ?? days.find((d) => !has(d, HARD) && okB(d));
    if (bDay) out.push({ date: bDay, menu: STRENGTH_MENUS[keys[1]] });
  }
  // C（減量サーキット）: A・B と別の日。ロング走・試合・大会の日と、試合・大会の前日は避ける。休養日 → ジョグの日
  if (keys[2]) {
    const used = new Set(out.map((x) => x.date));
    const okC = (d) => !used.has(d) && !has(d, new Set(['long', 'race', 'soccer'])) && !typesOn(addDays(d, 1)).includes('soccer') && addDays(d, 1) !== raceDate;
    // 脚も少し使うので、なるべく翌日がきつい練習でない日（ロング走の翌日の休養日など）に
    // 週の後ろから探す（ロング走の翌日の休養日が第一候補。疲れを持ち越しにくい）
    const rev = [...days].reverse();
    const cDay = rev.find((d) => isRest(d) && okC(d) && !beforeHard(d)) ?? rev.find((d) => !has(d, HARD) && okC(d) && !beforeHard(d))
      ?? rev.find((d) => isRest(d) && okC(d)) ?? rev.find((d) => !has(d, HARD) && okC(d));
    if (cDay) out.push({ date: cDay, menu: STRENGTH_MENUS[keys[2]] });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** その日の筋トレの予定（なければ null） */
export function strengthPlanOn(planSessions, date, raceDate) {
  return weekStrengthPlan(planSessions, date, raceDate).find((x) => x.date === date)?.menu ?? null;
}

/** その週の筋トレの目標回数（予定の数） */
export function strengthTargetFor(planSessions, date, raceDate) {
  return weekStrengthPlan(planSessions, date, raceDate).length;
}
