// 今の走力の推定と、それに合わせた練習ペース（純粋関数）
//
// 練習ペースを目標タイム（1:30切り）だけから決めると、今の走力が追いついていない時期は
// 閾値走・インターバルが速すぎて疲労や怪我につながる。そこで次の2つから「今の実力」を推定し、
// ポイント練習やジョグのペースをそれに合わせる（大会ペース走だけは目標ペースのまま）。
//   1. Garmin の VO2max
//   2. 心拍とペースの関係（平均心拍が最大心拍の何%か → VO2max の何%か）からの推定
// ペースは週の途中で変わらないよう、「前週の日曜日まで」のデータで週ごとに固定する。

import { addDays, weekStart, diffDays } from './date.js';
import { paceZones } from './plan.js';
import { HALF_MARATHON_KM } from './config.js';

const HM_M = HALF_MARATHON_KM * 1000;

/** 速度 v（m/分）で走るときの酸素摂取量（Daniels の式, ml/kg/分） */
export function vo2AtSpeed(vMetersPerMin) {
  return -4.6 + 0.182258 * vMetersPerMin + 0.000104 * vMetersPerMin * vMetersPerMin;
}

/** 全力で t 分走り続けられる、VO2max に対する割合（Daniels の式） */
export function fractionSustainable(tMin) {
  return 0.8 + 0.1894393 * Math.exp(-0.012778 * tMin) + 0.2989558 * Math.exp(-0.1932605 * tMin);
}

/** レース結果から VDOT（走力の指標。VO2max とほぼ同じ尺度） */
export function vdotFromRace(distanceM, timeSec) {
  const t = timeSec / 60;
  return vo2AtSpeed(distanceM / t) / fractionSustainable(t);
}

/** VDOT から、その距離の予想タイム（秒）。二分法で解く */
export function raceTimeFromVdot(vdot, distanceM) {
  let lo = distanceM / 600 * 60; // 10m/秒より速くは走れない
  let hi = distanceM / 50 * 60;  // 50m/分より遅くはならない
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (vdotFromRace(distanceM, mid) > vdot) lo = mid; else hi = mid;
  }
  return Math.round((lo + hi) / 2);
}

/** 期間内のランで観測した最大心拍（設定で指定があればそれを優先） */
export function maxHeartRate(runs, override = null) {
  if (override >= 120 && override <= 230) return { value: override, source: 'setting' };
  const hrs = runs.map((r) => r.maxHr).filter((v) => v >= 120 && v <= 230);
  if (hrs.length < 3) return null; // 記録が少ないと最大心拍を低く見積もってしまう
  return { value: Math.max(...hrs), source: 'observed' };
}

/**
 * 1回のランの心拍とペースから VO2max を推定する（Swain: %HRmax = 0.64 × %VO2max + 37）。
 * 一定ペースのラン（ジョグ・ロング・閾値走）だけを使う。インターバルは平均ペースに休憩が含まれるため除外。
 */
export function vo2maxFromRun(run, hrMax) {
  if (!['easy', 'long', 'threshold', 'recovery', 'race'].includes(run.type)) return null;
  if (!(run.avgHr > 0) || !(run.durationSec >= 20 * 60) || !(run.distanceKm > 0)) return null;
  const pctHr = run.avgHr / hrMax;
  if (pctHr < 0.65 || pctHr > 0.97) return null;
  const pctVo2 = (pctHr * 100 - 37) / 64;
  const v = (run.distanceKm * 1000) / (run.durationSec / 60);
  const est = vo2AtSpeed(v) / pctVo2;
  return est > 25 && est < 85 ? est : null;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * asOf（その日まで）のデータで今の走力を推定する。
 * @returns {null | { vdot, halfTimeSec, racePaceSec, garminVo2, hrVo2, hrRuns, source }}
 */
export function estimateFitness({ runs, garminDaily = {}, asOf, maxHrOverride = null }) {
  const past = runs.filter((r) => r.date <= asOf);
  // Garmin の VO2max（直近30日で最新）
  let garminVo2 = null;
  for (let i = 0; i < 30 && garminVo2 == null; i++) garminVo2 = garminDaily?.[addDays(asOf, -i)]?.vo2max ?? null;
  // 心拍とペースからの推定（直近28日の中央値。3本以上必要）
  const hrMax = maxHeartRate(past.filter((r) => r.date >= addDays(asOf, -180)), maxHrOverride);
  const recent = past.filter((r) => r.date >= addDays(asOf, -27));
  const ests = hrMax ? recent.map((r) => vo2maxFromRun(r, hrMax.value)).filter((v) => v != null) : [];
  const hrVo2 = ests.length >= 3 ? median(ests) : null;
  if (garminVo2 == null && hrVo2 == null) return null;
  // Garmin の VO2max から出すタイムは「よく走り込んだランナーなら出せる」理論値で、走り込みの少ない時期は速く出やすい。
  // 実際のランからの推定があればそちらを使い、両方あるときは遅いほう（安全側）にする。
  const vdot = garminVo2 != null && hrVo2 != null ? Math.min(garminVo2, hrVo2) : (hrVo2 ?? garminVo2);
  const halfTimeSec = Math.min(165 * 60, Math.max(70 * 60, raceTimeFromVdot(vdot, HM_M)));
  return {
    vdot: r1(vdot),
    halfTimeSec,
    racePaceSec: halfTimeSec / HALF_MARATHON_KM,
    garminVo2: garminVo2 != null ? r1(garminVo2) : null,
    hrVo2: hrVo2 != null ? r1(hrVo2) : null,
    hrRuns: ests.length,
    hrMax: hrMax?.value ?? null,
    source: garminVo2 != null && hrVo2 != null ? 'both' : garminVo2 != null ? 'garmin' : 'hr',
    // 'actual' = 実際のランに基づく推定 / 'theory' = Garmin の VO2max だけの理論値（参考）
    confidence: hrVo2 != null ? 'actual' : 'theory',
  };
}

/**
 * 今週の練習ペース。
 * - 走力の推定は「前週の日曜日まで」のデータで行い、週の途中では変えない
 * - 推定できないとき・設定でオフのときは、目標タイムから計算したペース
 * - 大会ペース（race）は常に目標ペース
 */
export function trainingZones(state, today) {
  const s = state.settings;
  const goalPace = s.race.targetTimeSec / s.race.distanceKm;
  const lastSunday = addDays(weekStart(today), -1);
  const opts = { runs: state.runs, garminDaily: state.garmin?.data?.daily ?? {}, maxHrOverride: s.training?.maxHr ?? null };
  // 先週までのデータでまだ推定できない（データが届き始めた最初の週）ときだけ、今日までのデータを使う
  let asOf = lastSunday;
  let fitness = estimateFitness({ ...opts, asOf });
  if (!fitness) { fitness = estimateFitness({ ...opts, asOf: today }); if (fitness) asOf = today; }
  // 練習ペースに使うのは「実際のランに基づく推定」があるときだけ。
  // また、目標タイムから計算したペースより速くはしない（今の実力が目標より遅いときだけペースを落とす）。
  const adaptive = s.training?.adaptivePace !== false && fitness?.confidence === 'actual';
  const basisPace = adaptive ? Math.max(fitness.racePaceSec, goalPace) : goalPace;
  const zones = paceZones(basisPace);
  zones.race = paceZones(goalPace).race;
  return {
    zones, basisPace, goalPace, fitness, adaptive, asOf,
    weekFrom: weekStart(today),
    gapSec: fitness ? Math.round(fitness.racePaceSec - goalPace) : null, // 正なら目標より遅い（秒/km）
    daysToRace: diffDays(today, s.race.date),
  };
}

/** セッションに表示するペース帯（今週の基準に合わせる。ない種類は保存済みの値） */
export function paceRangeFor(session, tz) {
  if (!session) return null;
  return tz?.zones?.[session.type] ?? session.paceRange ?? null;
}
