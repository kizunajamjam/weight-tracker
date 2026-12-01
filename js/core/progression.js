// 週の距離の増やし方（攻めモード）の判定（純粋関数）
//
// 攻めモードでは、前の週が「予定をこなせて、疲れ・痛みのサインがない」ときだけ、
// 週の距離の上限を前週比 +30%（1週で最大 +8km）まで増やす。サインが1つでもあれば通常の +20%、
// 痛み・違和感の記録があれば +10% に抑える。回復週・調整期はこの判定を使わない（前週の8割まで）。

import { addDays, dateRange } from './date.js';
import { weekPlanSummary } from './plan.js';
import { toSeries, currentTrend, planRatePctAt } from './weight.js';

export const AGGRESSIVE = Object.freeze({ factor: 1.3, maxStepKm: 8 });
export const STANDARD = Object.freeze({ factor: 1.2, maxStepKm: Infinity });
export const HOLD = Object.freeze({ factor: 1.1, maxStepKm: Infinity });

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * @param {object} state アプリの state（garmin・weights を含む）
 * @param {string} ws 今週の月曜日
 * @returns {{ mode: 'aggressive'|'standard'|'hold', factor: number, maxStepKm: number, reason: string|null }}
 */
export function progressionFor(state, ws) {
  const from = addDays(ws, -7);
  const to = addDays(ws, -1);
  const days = dateRange(from, to);
  const rec = state.recovery ?? {};
  const g = state.garmin?.data?.daily ?? {};
  const lastRuns = state.runs.filter((r) => r.date >= from && r.date <= to);

  const pain = days.some((d) => (rec[d]?.painLevel ?? 0) >= 1) || lastRuns.some((r) => (r.painLevel ?? 0) >= 1);
  if (pain) return { mode: 'hold', ...HOLD, reason: '先週は痛み・違和感の記録があったので、距離の増やし方を控えめにしています' };
  if ((state.settings.training?.progression ?? 'aggressive') !== 'aggressive') return { mode: 'standard', ...STANDARD, reason: null };

  const why = [];
  const sum = weekPlanSummary(state.planSessions, state.runs, from, ws);
  if (!lastRuns.length) why.push('先週のランの記録がない');
  else if (sum.targetKm > 0 && (sum.pct ?? 0) < 90) why.push(`先週の達成率が ${sum.pct}%`);
  if (days.filter((d) => (rec[d]?.fatigue ?? 0) >= 4).length >= 2) why.push('疲労感が強い日が多い');
  const sleep = avg(days.map((d) => rec[d]?.sleepHours ?? g[d]?.sleepHours).filter((v) => v != null));
  if (sleep != null && sleep < 6) why.push(`平均睡眠が ${Math.round(sleep * 10) / 10} 時間`);
  const hrv = days.map((d) => g[d]?.hrv).filter((v) => v != null);
  const hrvPrev = dateRange(addDays(from, -7), addDays(from, -1)).map((d) => g[d]?.hrv).filter((v) => v != null);
  if (hrv.length >= 3 && hrvPrev.length >= 3 && avg(hrv) < avg(hrvPrev) * 0.9) why.push('HRV が下がっている');
  const trend = state.weights ? currentTrend(toSeries(state.weights), to) : null;
  const planned = planRatePctAt(state.settings.weightPlan?.milestones, addDays(to, -7));
  if (trend && trend.pctPerWeek > 1.0 && (planned == null || trend.pctPerWeek > planned + 0.3)) why.push('体重が計画より速く減っている');

  if (why.length) return { mode: 'standard', ...STANDARD, reason: `攻めモードですが、${why.join('・')}ため、今週は通常の増やし方（前週比 +20%）です` };
  return { mode: 'aggressive', ...AGGRESSIVE, reason: '先週は予定どおりこなせて、疲れ・痛みのサインもないので、攻めモードで多めに増やしています（前週比 +30%）' };
}
