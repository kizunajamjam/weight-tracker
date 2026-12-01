// 週の振り返り（純粋関数）
// 1週間（月〜日）の体重・ラン・強度・筋トレ・ストレッチ・回復・食事・走力をまとめ、
// 来週に向けたポイントを作る。

import { addDays, dateRange, weekStart } from './date.js';
import { toSeries, windowAverage, planWeightAt, classifyLossRate, RATE_LEVELS, planRatePctAt, onPlanFast } from './weight.js';
import { weekPlanSummary, phaseFor, effectiveSession } from './plan.js';
import { SKIP_REASONS, PLAN_TYPES } from './config.js';
import { intensityBalance } from './intensity.js';
import { strengthWeekSummary } from './strength.js';
import { strengthTargetFor } from './strengthPlan.js';
import { stretchStreak } from './stretch.js';
import { stepsFor } from './health.js';
import { estimateFitness, realisticGoal, trainingZones } from './fitness.js';
import { fmtDuration } from './running.js';
import { diffDays } from './date.js';

const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * @param {object} state アプリの state（garmin・health を含む）
 * @param {string} anyDate 振り返る週の任意の日
 * @param {string} today
 * @param {(date: string) => object} [nutritionOf] 日ごとの栄養（summary.nutritionDay）。循環参照を避けるため外から渡す
 */
export function buildWeeklyReview(state, anyDate, today, nutritionOf = null) {
  const from = weekStart(anyDate);
  const to = addDays(from, 6);
  const end = to < today ? to : today; // 今週なら今日まで
  const days = dateRange(from, end);
  const complete = to < today;
  const s = state.settings;

  // 体重（週平均と前週比、計画との差）
  const series = toSeries(state.weights);
  const wThis = windowAverage(series, to, 7);
  const wPrev = windowAverage(series, addDays(from, -1), 7);
  const planned = planWeightAt(s.weightPlan.milestones, to);
  const change = wThis && wPrev ? r1(wThis.avg - wPrev.avg) : null;
  const lossPct = change != null && wPrev ? r1((-change / wPrev.avg) * 100) : null;
  const weight = {
    avg: wThis ? r1(wThis.avg) : null, n: wThis?.n ?? 0, change, lossPct,
    level: lossPct != null ? classifyLossRate(lossPct) : null,
    planned: planned != null ? r1(planned) : null,
    onPlan: onPlanFast(lossPct, planRatePctAt(s.weightPlan.milestones, from)),
    vsPlan: wThis && planned != null ? r1(wThis.avg - planned) : null,
  };

  // ラン（予定と実績）
  const runs = state.runs.filter((r) => r.date >= from && r.date <= to);
  const plan = weekPlanSummary(state.planSessions, state.runs.filter((r) => r.date <= end), from, today);
  const skipped = state.planSessions.filter((x) => x.date >= from && x.date <= to && x.status === 'skipped')
    .map((x) => ({ date: x.date, title: x.title, reason: SKIP_REASONS[x.skipReason] ?? '' }));
  const soccer = state.planSessions.filter((x) => x.date >= from && x.date <= to && x.type === 'soccer').length;

  // 強度・筋トレ・ストレッチ
  const hrT = trainingZones(state, end).hr; // 心拍の基準が確かなときだけ
  const intensity = hrT ? intensityBalance(state.runs, state.garmin?.data?.activities ?? [], to, 7, hrT) : null;
  const strength = strengthWeekSummary(state.strength ?? [], from).count;
  const strengthTarget = strengthTargetFor(state.planSessions, from, s.race.date);
  const stretchDays = stretchStreak(state.stretchLog, dateRange(from, to));

  // 回復（睡眠は手入力を優先し、なければ Garmin）
  const g = state.garmin?.data?.daily ?? {};
  const rec = state.recovery ?? {};
  const sleep = avg(days.map((d) => rec[d]?.sleepHours ?? g[d]?.sleepHours).filter((v) => v != null));
  const hrv = avg(days.map((d) => g[d]?.hrv).filter((v) => v != null));
  const hrvPrev = avg(dateRange(addDays(from, -7), addDays(from, -1)).map((d) => g[d]?.hrv).filter((v) => v != null));
  const rhr = avg(days.map((d) => g[d]?.restingHr).filter((v) => v != null));
  const steps = avg(days.map((d) => stepsFor(state, d)?.steps).filter((v) => v != null));
  const recovery = {
    sleep: r1(sleep), hrv: hrv != null ? Math.round(hrv) : null, hrvPrev: hrvPrev != null ? Math.round(hrvPrev) : null,
    restingHr: rhr != null ? Math.round(rhr) : null, steps: steps != null ? Math.round(steps) : null,
    painDays: days.filter((d) => (rec[d]?.painLevel ?? 0) >= 1).length + runs.filter((r) => (r.painLevel ?? 0) >= 1).length,
  };

  // 食事（記録した日だけ）
  let meals = { loggedDays: 0, protein: null, kcal: null, carbs: null };
  if (nutritionOf) {
    const logged = days.map((d) => nutritionOf(d)).filter((n) => n.meals.length);
    if (logged.length) {
      const pct = (k) => Math.round(avg(logged.map((n) => n.evals[k].pct ?? 0)));
      meals = { loggedDays: logged.length, protein: pct('protein'), kcal: pct('kcal'), carbs: pct('carbs') };
    }
  }

  // 走力（週の始めと終わりの推定）
  const fitNow = estimateFitness({ runs: state.runs, asOf: end });
  const fitPrev = estimateFitness({ runs: state.runs, asOf: addDays(from, -1) });
  const fitness = fitNow ? { halfTimeSec: fitNow.halfTimeSec, changeSec: fitPrev ? fitNow.halfTimeSec - fitPrev.halfTimeSec : null } : null;

  // 来週の主な予定
  const nf = addDays(from, 7);
  const nextSessions = state.planSessions.filter((x) => x.date >= nf && x.date <= addDays(nf, 6)).map(effectiveSession);
  const next = {
    from: nf,
    phase: phaseFor(nf, s.race.date),
    targetKm: weekPlanSummary(state.planSessions, [], nf, today).targetKm,
    key: nextSessions.filter((x) => ['interval', 'threshold', 'long', 'race', 'soccer'].includes(x.type))
      .map((x) => ({ date: x.date, type: x.type, label: PLAN_TYPES[x.type]?.short ?? x.type, title: x.title, distanceKm: x.distanceKm })),
  };

  const goal = fitNow ? realisticGoal(fitNow, s.race.targetTimeSec, Math.floor(diffDays(today, s.race.date) / 7)) : null;
  const review = { from, to, complete, weight, plan, skipped, soccer, intensity, strength, stretchDays, recovery, meals, fitness, next, goal, strengthTarget, goalTimeSec: s.race.targetTimeSec };
  review.points = reviewPoints(review);
  return review;
}

/** 来週に向けたポイント（大事な順に最大4つ） */
export function reviewPoints(rv) {
  const p = [];
  const add = (prio, tone, text) => p.push({ prio, tone, text });
  if (rv.recovery.painDays >= 2) add(10, 'danger', `痛み・違和感の記録が${rv.recovery.painDays}回ありました。来週は強度を落とし、続くようなら受診を。`);
  if (rv.weight.level === 'too_fast' && rv.weight.onPlan) add(5, 'warn', `体重は ${-rv.weight.change}kg 減で計画どおりです（${rv.weight.lossPct}%/週・速めのペース）。ポイント練習とロング走の日は糖質を削らず、練習の質を守りましょう。`);
  else if (rv.weight.level === 'too_fast') add(9, 'danger', `体重が1週間で ${-rv.weight.change}kg 減りました（${rv.weight.lossPct}%）。速すぎるので、ラン前後の糖質を増やしましょう。`);
  else if (rv.weight.level === 'gain') add(6, 'warn', `体重が ${rv.weight.change}kg 増えました。間食や脂質の多い食事を見直しましょう。`);
  else if (rv.weight.level === 'good' || rv.weight.level === 'slow') add(2, 'good', `体重は ${RATE_LEVELS[rv.weight.level].label}（${rv.weight.change}kg）。この調子で。`);
  if (rv.recovery.hrv != null && rv.recovery.hrvPrev != null && rv.recovery.hrv < rv.recovery.hrvPrev * 0.9) add(8, 'warn', `HRV が前週より下がっています（${rv.recovery.hrvPrev}→${rv.recovery.hrv}ms）。疲労がたまっているサインです。来週の前半は軽めに。`);
  if (rv.plan.pct != null && rv.plan.targetKm > 0) {
    if (rv.plan.pct < 60) add(7, 'warn', `練習の達成率は ${rv.plan.pct}% でした。来週は無理に取り戻さず、予定どおりこなすことを優先しましょう。`);
    else if (rv.plan.pct >= 90) add(3, 'good', `練習は予定どおり（${rv.plan.actualKm}km / ${rv.plan.targetKm}km）。来週は ${rv.next.targetKm}km の予定です。`);
  }
  if (rv.intensity && rv.intensity.easy < 75) add(7, 'warn', `楽な強度（${rv.intensity.by === 'avgHr' ? `平均心拍 ${rv.intensity.easyMax}拍まで` : 'Z1〜2'}）が ${rv.intensity.easy}% でした。ジョグをもっとゆっくりにして 75% 以上を目指しましょう。`);
  if (rv.recovery.sleep != null && rv.recovery.sleep < 6.5) add(7, 'warn', `平均睡眠が ${rv.recovery.sleep} 時間でした。7時間以上を目標に。回復と減量の両方に効きます。`);
  if (rv.meals.loggedDays >= 2 && rv.meals.protein < 90) add(5, 'warn', `タンパク質が目標の ${rv.meals.protein}% でした。ソイプロテインや鶏むね肉・卵で補いましょう。`);
  const st = rv.strengthTarget ?? 2;
  if (st > 0 && rv.strength < st) add(4, 'muted', `筋トレは ${rv.strength}/${st}回。予定の日に20〜30分入れましょう（ホームと計画に出ます）。`);
  if (rv.stretchDays < 4) add(3, 'muted', `ストレッチは ${rv.stretchDays}日でした。ラン後の8分だけでも続けましょう。`);
  if (rv.fitness?.changeSec != null && rv.fitness.changeSec <= -30) add(5, 'good', `推定タイムが ${Math.round(-rv.fitness.changeSec / 60 * 10) / 10}分 縮みました！`);
  if (rv.goal) add(6, 'ok', `今の実力はハーフ換算 ${fmtDuration(rv.fitness.halfTimeSec)}。目標の ${fmtDuration(rv.goalTimeSec)} まで km あたり約${rv.goal.gapSecPerKm}秒です。まずは ${fmtDuration(rv.goal.timeSec)} 前後を現実的な目標にし、調子が上がれば目標を狙いましょう。`);
  const key = rv.next.key.find((k) => k.type === 'soccer') ? '来週は試合があります。前後の練習は自動で調整済みです。' : null;
  if (key) add(4, 'ok', key);
  return p.sort((a, b) => b.prio - a.prio).slice(0, 4).map(({ tone, text }) => ({ tone, text }));
}
