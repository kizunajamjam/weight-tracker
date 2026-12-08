// 栄養目標の算出（純粋関数）
// 方針: タンパク質は体重×2.0g、脂質は必要量（体重×0.8g）、糖質は練習内容に応じた下限を必ず確保。
// カロリー赤字は維持量から差し引くが、糖質下限を優先する（減量より走力・健康を守る）。

import { planWeightAt } from './weight.js';
import { addDays } from './date.js';

// 体脂肪 1kg ≒ 7,200kcal
const KCAL_PER_KG = 7200;

/**
 * 減量計画のペースから、1日のカロリー赤字を決める。
 * - 計画のその時点の減り方（kg/週）に必要な赤字を計算し、上限（既定 700kcal）で抑える
 * - 計画より 0.5kg 以上先に進んでいるときは半分にする（減らしすぎを防ぐ）
 * - 計画が「維持」の期間（大会前など）は 0
 * @returns {{ kcal: number, kgPerWeek: number, neededKcal: number, capped: boolean, ahead: boolean, planWeight: number|null }}
 */
export function planDeficit({ milestones, date, avgWeight = null, maxKcal = 700 }) {
  const now = planWeightAt(milestones, date);
  if (now == null) return null;
  const next = planWeightAt(milestones, addDays(date, 7));
  const kgPerWeek = Math.max(0, Math.round((now - next) * 100) / 100);
  const neededKcal = Math.round((kgPerWeek * KCAL_PER_KG) / 7 / 10) * 10;
  const ahead = avgWeight != null && avgWeight < now - 0.5;
  let kcal = Math.min(neededKcal, maxKcal);
  if (ahead) kcal = Math.round(kcal / 2 / 10) * 10;
  return { kcal, kgPerWeek, neededKcal, capped: neededKcal > maxKcal, ahead, planWeight: now };
}

// 糖質の下限（g/kg）。軽い練習 3〜5、中程度（約1時間）5〜7 という一般的な目安から設定
const CARB_FLOOR_G_PER_KG = { rest: 3, easy: 4, quality: 5, long: 6, race: 8 };
// カロリー赤字の配分。きつい練習の日は練習の質を守るため赤字を半分に、休養日は少し多めに（週の合計はほぼ同じ）
const DEFICIT_FACTOR = { rest: 1.2, easy: 1, quality: 0.5, long: 0.5, race: 0 };

export const DAY_TYPE_LABELS = Object.freeze({
  rest: '休養日', easy: 'ジョグの日', quality: 'ポイント練習の日', long: 'ロング走の日', race: '大会前・大会日',
});

export function dayTypeFor(session, daysToRace = Infinity) {
  if (daysToRace >= 0 && daysToRace <= 2) return 'race';
  const t = session?.type;
  if (!t || t === 'rest') return 'rest';
  if (t === 'easy' || t === 'recovery' || t === 'other') return 'easy';
  if (t === 'soccer') return 'quality'; // 試合は糖質をポイント練習並みに
  if (t === 'long') return 'long';
  if (t === 'race') return session.tt ? 'quality' : 'race'; // タイムトライアルはポイント練習の日
  return 'quality';
}

/**
 * @param {object} p
 * @param {number} p.weightKg
 * @param {object|null} p.session 今日の予定（type, distanceKm）
 * @param {number} [p.daysToRace]
 * @param {object} p.settings nutrition 設定
 */
/**
 * 歩数による消費の上乗せ（kcal）。悲観的に数える:
 * - 普段の生活の維持カロリー（体重×33kcal）には 1日 約7,000歩 が入っているとみなす
 * - ランの歩数（1km ≒ 1,000歩）は時計の歩数に入っているが、ランの消費は別に計算しているので引く
 * - 1歩 ≒ 体重×0.0005kcal（70kg で 1,000歩 ≒ 35kcal）
 * - 多く歩いた分は7割だけ足す（上限 +400。bonus=false なら足さない）。少ない分は、1日が終わってから全部引く（下限 −250。途中では引かない）
 * @param {{ steps: number, complete: boolean, runKm?: number } | null} steps runKm: 実際に走った距離
 */
export const STEP_BASELINE = 7000;
export function stepsKcal({ weightKg, steps, runKm = 0, bonus = true }) {
  if (!steps || steps.steps == null) return 0;
  const extra = steps.steps - STEP_BASELINE - runKm * 1000;
  const perStep = weightKg * 0.0005;
  if (extra > 0) return !bonus ? 0 : Math.min(400, Math.round((extra * perStep * 0.7) / 10) * 10);
  if (extra < 0 && steps.complete) return Math.max(-250, Math.round((extra * perStep) / 10) * 10);
  return 0;
}

export function dailyTargets({ weightKg, session, daysToRace = Infinity, settings, steps = null }) {
  const dayType = dayTypeFor(session, daysToRace);
  const km = session && session.type !== 'rest' ? session.distanceKm || 0 : 0;
  const maintenance = weightKg * settings.maintenanceKcalPerKg;
  const runKcal = weightKg * km * 1.0; // ランニングの消費 ≒ 体重 × 距離
  // 休養日は多めに配分するが、上限（自動のときの 700kcal、または自分で決めた値）は超えない
  const deficit = Math.min(Math.round(settings.deficitKcal * DEFICIT_FACTOR[dayType]), Math.max(settings.deficitKcal, settings.maxDeficitKcal ?? 0));

  const protein = Math.round(weightKg * settings.proteinGPerKg);
  const fat = Math.round(weightKg * settings.fatGPerKg);
  const carbFloor = Math.round(weightKg * CARB_FLOOR_G_PER_KG[dayType]);
  const stepsBonus = settings.stepsBonus === true; // 既定はオフ（多く歩いても増やさない）
  const walkKcal = stepsKcal({ weightKg, steps, runKm: Math.max(km, steps?.runKm ?? 0), bonus: stepsBonus });
  const kcalBudget = maintenance + runKcal + walkKcal - deficit;
  const carbs = Math.max(carbFloor, Math.round((kcalBudget - protein * 4 - fat * 9) / 4));
  const kcal = Math.round((protein * 4 + carbs * 4 + fat * 9) / 10) * 10;
  const r10 = (v) => Math.round(v / 10) * 10;
  // 目標のレンジ [下限, 上限]。目標値（真ん中の目安）はこの中に入る
  const ranges = {
    kcal: [r10(kcal * 0.92), r10(kcal * 1.05)],                                    // 減らしすぎ・食べすぎの間
    protein: [Math.round(Math.min(weightKg * 1.8, protein * 0.9)), Math.round(Math.max(weightKg * 2.4, protein * 1.2))], // 体重×1.8〜2.4g（設定の目標は必ず含む）
    fat: [Math.round(Math.min(weightKg * 0.6, fat * 0.75)), Math.round(Math.max(weightKg * 1.0, fat * 1.25))],             // 体重×0.6〜1.0g（同上）
    carbs: [Math.max(carbFloor, Math.round(carbs * 0.85)), Math.round(Math.max(carbs, carbFloor) * 1.15)], // 練習内容の下限は必ず
    salt: [0, settings.saltMaxG],
  };
  return {
    dayType,
    kcal, protein, fat, carbs, ranges,
    saltMaxG: settings.saltMaxG,
    estimatedDeficit: Math.round(maintenance + runKcal + walkKcal - kcal),
    stepsKcal: walkKcal, steps: steps?.steps ?? null, stepsBonus,
    carbFloorApplied: carbs === carbFloor && kcalBudget - protein * 4 - fat * 9 < carbFloor * 4,
  };
}

/**
 * その日の食事のポイント（大事な順に最大3つ）
 * @param {object} p
 * @param {string} p.dayType dayTypeFor の結果
 * @param {object|null} p.session 今日の予定（調整後）
 * @param {object|null} p.tomorrow 明日の予定（調整後）
 * @param {number} p.daysToRace 大会までの日数
 */
export function fuelingTips({ dayType, session, tomorrow, daysToRace }) {
  const tips = [];
  const t = session?.type;
  const nt = tomorrow?.type;
  if (daysToRace === 0) {
    tips.push('大会の3時間前までに、おにぎり・餅・バナナなど消化のよい糖質で朝食を。食べ慣れたものだけにしましょう。');
    tips.push('スタート15〜30分前にジェルかバナナ半分。レース中は 10km 付近の給水で水を少し。');
    return tips;
  }
  if (daysToRace >= 1 && daysToRace <= 2) {
    tips.push(`カーボローディング（大会${daysToRace}日前）: ごはん・麺・餅・パンを多めに、脂っこいもの・食物繊維の多いもの（生野菜・きのこ）は控えめに。`);
    tips.push('体重が 1kg ほど増えますが、筋肉にためた糖質と水分です。減量の失敗ではありません。');
    return tips;
  }
  if (t === 'long' && (session.distanceKm ?? 0) >= 15) tips.push('75分以上走るので、ジェル1個か飴を持って、40〜50分ごとに補給を。走る前にもおにぎりかバナナを1つ。');
  else if (t === 'long' || t === 'interval' || t === 'threshold' || t === 'race') tips.push('走る30〜60分前にバナナかおにぎり半分。空腹のままきつい練習をしないように。');
  if (t === 'soccer') tips.push('試合の2〜3時間前に糖質中心の食事を。ハーフタイムにバナナやゼリーで補給を。');
  if (['long', 'interval', 'threshold', 'race', 'soccer'].includes(t)) tips.push('終わったら30分以内に、ソイプロテイン＋おにぎりなど「糖質＋タンパク質」を。回復が早くなります。');
  if (['long', 'interval', 'threshold', 'race', 'soccer'].includes(nt)) tips.push(`明日は${nt === 'soccer' ? '試合' : 'きつい練習'}なので、夕食は主食（ごはん）をしっかり。脂っこいものは控えめに。`);
  if (dayType === 'rest' && !tips.length) tips.push('休養日は主食を控えめに、野菜・タンパク質を多めに。ここで減量を進めましょう。');
  if (dayType === 'easy' && !tips.length) tips.push('ジョグの日は普段どおり。主食は1食あたり茶碗1杯が目安です。');
  return tips.slice(0, 3);
}
