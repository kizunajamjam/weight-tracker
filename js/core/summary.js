// ダッシュボード用の集計（state → 表示用データ）。UI はこの結果を描画するだけにする。
import { diffDays, addDays } from './date.js';
import { toSeries, latestEntry, windowAverage, currentTrend, classifyLossRate, forecast, planWeightAt, planRatePctAt, onPlanFast } from './weight.js';
import { weekPlanSummary, sessionsOn, effectiveSession, sessionStatus, phaseFor, weeksBeforeRace } from './plan.js';
import { assessReadiness, suggestAdjustment } from './readiness.js';
import { dailyTargets, fuelingTips, planDeficit } from './nutrition.js';
import { strengthToday, strengthTargetFor } from './strengthPlan.js';
import { workoutSteps } from './workout.js';
import { mealsOn, sumNutrients, evaluateIntake, intakeAdvice, countedNutrients } from './meals.js';
import { strengthWeekSummary, strengthAdvice } from './strength.js';
import { stepsSummary, stepsFor, todaySteps } from './health.js';
import { trainingZones } from './fitness.js';
import { recentTooHard } from './intensity.js';

const round1 = (v) => Math.round(v * 10) / 10;

export function weightSummary(state, today) {
  const s = state.settings;
  const series = toSeries(state.weights);
  const latest = latestEntry(series, today);
  const avg7 = windowAverage(series, today, 7);
  const prevAvg7 = windowAverage(series, addDays(today, -7), 7);
  const trend = currentTrend(series, today);
  const rateLevel = trend ? classifyLossRate(trend.pctPerWeek) : null;
  const base = avg7?.avg ?? latest?.weight ?? null;
  const target = s.body.targetWeight;
  const planned = planWeightAt(s.weightPlan.milestones, today);
  const plannedPct = planRatePctAt(s.weightPlan.milestones, addDays(today, -7)); // 直近1週間の計画のペース
  const fc = forecast({ trend, baseWeight: trend?.fittedToday ?? base, baseDate: today, targetWeight: target, raceDate: s.race.date });
  return {
    series, latest, avg7, trend, rateLevel, target,
    todayWeight: state.weights[today]?.weight ?? null,
    weekChange: avg7 && prevAvg7 ? round1(avg7.avg - prevAvg7.avg) : null,
    remaining: base != null ? round1(base - target) : null,
    planned, plannedPct,
    onPlanFast: ['fast', 'too_fast'].includes(rateLevel) && onPlanFast(trend?.pctPerWeek, plannedPct),
    blip: weightBlip(state, today),
    vsPlan: base != null && planned != null ? round1(base - planned) : null,
    forecast: fc,
  };
}

/**
 * 今朝の体重が直前7日の平均より 0.5kg 以上重く、前日がきつい練習・試合、またはカーボローディング中なら、
 * 「糖質と水分によるもので、脂肪が増えたわけではない」と知らせる。
 */
export function weightBlip(state, today) {
  const w = state.weights[today]?.weight;
  if (w == null) return null;
  const prev = windowAverage(toSeries(state.weights), addDays(today, -1), 7);
  if (!prev || prev.n < 3 || w - prev.avg < 0.5) return null;
  const up = Math.round((w - prev.avg) * 10) / 10;
  const dtr = diffDays(today, state.settings.race.date);
  if (dtr >= 0 && dtr <= 2) return `体重が +${up}kg ですが、カーボローディングで筋肉にためた糖質と水分です。予定どおりなので気にしないで大丈夫です。`;
  const y = sessionsOn(state.planSessions, addDays(today, -1)).map(effectiveSession);
  const hard = y.find((x) => ['long', 'interval', 'threshold', 'race', 'soccer'].includes(x.type) && x.status !== 'skipped');
  if (hard || state.runs.some((r) => r.date === addDays(today, -1) && (r.distanceKm ?? 0) >= 12)) {
    return `体重が直近の平均より +${up}kg ですが、昨日の${hard?.type === 'soccer' ? '試合' : '練習'}の後にとった糖質と水分によるものです（脂肪ではありません）。1〜2日で戻ります。`;
  }
  return null;
}

export function todayTraining(state, today) {
  const sessions = sessionsOn(state.planSessions, today);
  const session = sessions.find((x) => !x.optional) ?? sessions[0] ?? null;
  const runsToday = state.runs.filter((r) => r.date === today);
  const status = session ? sessionStatus(session, runsToday, today) : runsToday.length ? 'done' : 'rest';
  return { session, effective: effectiveSession(session), status, runsToday, others: sessions.filter((x) => x !== session) };
}

export function buildDashboard(state, today) {
  const s = state.settings;
  const weight = weightSummary(state, today);
  const training = todayTraining(state, today);
  const readiness = assessReadiness({ runs: state.runs, today, weightLossPctPerWeek: weight.trend?.pctPerWeek ?? null, plannedLossPctPerWeek: weight.plannedPct, recovery: recoveryWithGarmin(state), garminDaily: state.garmin?.data?.daily ?? null, weekCapKm: state.meta?.volumeCap?.cap ?? null });
  const st = strengthToday(state, today);
  const pendingRun = training.session && !training.session.adjustment?.applied && !training.session.status && training.status === 'planned';
  // 足（足裏・すね・ふくらはぎ・アキレス腱）が痛い日は、軽いジョグにも替えず休み（足をかばう筋トレに）
  const footRest = st.footPain && pendingRun && !['rest', 'soccer'].includes(training.effective?.type) && !(training.effective?.type === 'race' && !training.effective?.tt)
    ? { to: { type: 'rest', distanceKm: 0, title: '休養日（足をかばう筋トレ）', detail: '足の痛みが引くまで走らない。寝てできる筋トレとストレッチに替える' }, reason: '足の痛みのため、走らずに筋トレへ' } : null;
  const adjustment = pendingRun ? footRest ?? suggestAdjustment(training.effective, readiness) : null;
  const daysToRace = diffDays(today, s.race.date);
  const week = weekPlanSummary(state.planSessions, state.runs, today, today);
  const lastRun = [...state.runs].filter((r) => r.date <= today).at(-1) ?? null;
  const nutrition = nutritionDay(state, today, today);
  const strengthTarget = strengthTargetFor(state.planSessions, today, s.race.date);
  const strength = {
    week: strengthWeekSummary(state.strength, today), today: state.strength.filter((x) => x.date === today),
    advice: strengthAdvice(state.strength, today, strengthTarget), target: strengthTarget,
    plan: st.menu, footPain: st.footPain,
  };
  const tz = trainingZones(state, today);
  return {
    today,
    race: { ...s.race, daysToRace, phase: phaseFor(today, s.race.date), weeksBefore: weeksBeforeRace(today, s.race.date) },
    weight, training, readiness, adjustment, week, lastRun, nutrition, strength,
    recovery: state.recovery[today] ?? null,
    garminToday: state.garmin?.data?.daily?.[today] ?? null,
    steps: stepsSummary(state, today),
    tz,
    workout: training.session ? workoutSteps(training.session, s.race.date, tz.zones, tz.hr) : null,
    tooHard: recentTooHard(state.runs, { garminActivities: state.garmin?.data?.activities ?? [], tz, today }),
  };
}

/**
 * 指定日の栄養目標と実績。
 * 目標はその日の練習予定（調整後）と、その時点の7日平均体重から計算する。
 */
export function nutritionDay(state, date, today) {
  const s = state.settings;
  const series = toSeries(state.weights);
  const weightKg = windowAverage(series, date, 7)?.avg ?? latestEntry(series, date)?.weight ?? s.body.defaultStartWeight;
  const sessions = sessionsOn(state.planSessions, date);
  const session = effectiveSession(sessions.find((x) => !x.optional) ?? sessions[0] ?? null);
  const daysToRace = diffDays(date, s.race.date);
  // カロリー赤字は減量計画のペースに連動（設定で自動をオフにしたときは固定値）
  const deficit = s.nutrition.deficitAuto !== false
    ? planDeficit({ milestones: s.weightPlan.milestones, date, avgWeight: windowAverage(series, date, 7)?.avg ?? null, maxKcal: s.nutrition.maxDeficitKcal ?? 700 })
    : null;
  // 歩数（今日は途中の値。途中では少なくても引かない）。ランの距離は実績があれば実績
  const st = date === today ? todaySteps(state, date) : stepsFor(state, date);
  // ランの消費は予定の距離で（控えめ）。歩数から引くランの歩数は、実際に走った距離で（多く走った日に歩きを数えすぎない）
  const ranKm = (state.runs ?? []).filter((r) => r.date === date).reduce((a, r) => a + (r.distanceKm || 0), 0);
  const targets = dailyTargets({
    weightKg, session, daysToRace, settings: deficit ? { ...s.nutrition, deficitKcal: deficit.kcal } : s.nutrition,
    steps: st ? { steps: st.steps, complete: date < today, runKm: ranKm } : null,
  });
  const tmr = sessionsOn(state.planSessions, addDays(date, 1));
  const tomorrow = effectiveSession(tmr.find((x) => !x.optional) ?? tmr[0] ?? null);
  const tips = fuelingTips({ dayType: targets.dayType, session, tomorrow, daysToRace });
  const meals = mealsOn(state.meals, date);
  // 推定の食事は悲観的に数える（設定でオフにできる）
  const totals = sumNutrients(meals.map((m) => countedNutrients(m, s.nutrition.conservative !== false)));
  // その日が終わったか、夕食まで記録済みなら「確定」として不足も判定する
  const complete = date < today || (date === today && meals.some((m) => m.slot === 'dinner')); // 先の日（作り置きを入れた日）はまだ判定しない
  const evals = evaluateIntake(totals, targets, { complete });
  return { date, targets, totals, meals, complete, evals, tips, deficit, advice: meals.length ? intakeAdvice(evals, targets.dayType, { complete }) : [] };
}

/** 手入力の体調記録に、Garmin の睡眠時間を補った版（手入力を優先） */
export function recoveryWithGarmin(state) {
  const daily = state.garmin?.data?.daily;
  if (!daily) return state.recovery;
  const out = { ...state.recovery };
  for (const [d, g] of Object.entries(daily)) {
    if (g.sleepHours == null) continue;
    if (!out[d]) out[d] = { sleepHours: g.sleepHours };
    else if (out[d].sleepHours == null) out[d] = { ...out[d], sleepHours: g.sleepHours };
  }
  return out;
}
