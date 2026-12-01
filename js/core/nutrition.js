// 栄養目標の算出（純粋関数）
// 方針: タンパク質は体重×2.0g、脂質は必要量（体重×0.8g）、糖質は練習内容に応じた下限を必ず確保。
// カロリー赤字は維持量から差し引くが、糖質下限を優先する（減量より走力・健康を守る）。

// 糖質の下限（g/kg）。軽い練習 3〜5、中程度（約1時間）5〜7 という一般的な目安から設定
const CARB_FLOOR_G_PER_KG = { rest: 3, easy: 4, quality: 5, long: 6, race: 8 };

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
  if (t === 'race') return 'race';
  return 'quality';
}

/**
 * @param {object} p
 * @param {number} p.weightKg
 * @param {object|null} p.session 今日の予定（type, distanceKm）
 * @param {number} [p.daysToRace]
 * @param {object} p.settings nutrition 設定
 */
export function dailyTargets({ weightKg, session, daysToRace = Infinity, settings }) {
  const dayType = dayTypeFor(session, daysToRace);
  const km = session && session.type !== 'rest' ? session.distanceKm || 0 : 0;
  const maintenance = weightKg * settings.maintenanceKcalPerKg;
  const runKcal = weightKg * km * 1.0; // ランニングの消費 ≒ 体重 × 距離
  const deficit = dayType === 'race' ? 0 : settings.deficitKcal;

  const protein = Math.round(weightKg * settings.proteinGPerKg);
  const fat = Math.round(weightKg * settings.fatGPerKg);
  const carbFloor = Math.round(weightKg * CARB_FLOOR_G_PER_KG[dayType]);
  const kcalBudget = maintenance + runKcal - deficit;
  const carbs = Math.max(carbFloor, Math.round((kcalBudget - protein * 4 - fat * 9) / 4));
  const kcal = Math.round((protein * 4 + carbs * 4 + fat * 9) / 10) * 10;
  return {
    dayType,
    kcal, protein, fat, carbs,
    saltMaxG: settings.saltMaxG,
    estimatedDeficit: Math.round(maintenance + runKcal - kcal),
    carbFloorApplied: carbs === carbFloor && kcalBudget - protein * 4 - fat * 9 < carbFloor * 4,
  };
}
