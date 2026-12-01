// 今の走力の推定と、それに合わせた練習ペース（純粋関数）
//
// 練習ペースを目標タイム（1:30切り）だけから決めると、今の走力が追いついていない時期は
// 閾値走・インターバルが速すぎて疲労や怪我につながる。そこで「実際に全力で走った記録」
// （レース・タイムトライアル・きつさ8以上のラン）から今の実力を推定し、実力が目標より遅いときは
// 練習ペースを遅めにする（大会ペース走は目標ペースのまま。目標より速くはしない）。
// VO2max や心拍からの理論値は、走り込みの少ない時期に速く出すぎるため使わない。
// ペースは週の途中で変わらないよう、「前週の日曜日まで」のデータで週ごとに固定する。

import { addDays, weekStart, diffDays } from './date.js';
import { paceZones } from './plan.js';
import { HALF_MARATHON_KM } from './config.js';
import { hrModel } from './heartRate.js';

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

/** 全力に近い記録として扱うラン: レース、または きつさ（RPE）8以上で 3km・12分以上 */
export function isMaxEffort(run) {
  if (!(run.distanceKm >= 3) || !(run.durationSec >= 12 * 60)) return false;
  return run.type === 'race' || (run.rpe ?? 0) >= 8;
}

/**
 * 実際に走った記録だけから今の走力を推定する（VO2max や心拍からの理論値は使わない）。
 * 直近8週間の「全力に近い記録」のうち、一番よい記録をハーフのタイムに換算する（Daniels の VDOT）。
 * @returns {null | { vdot, halfTimeSec, racePaceSec, basedOn: { date, distanceKm, durationSec, type }, count }}
 */
export function estimateFitness({ runs, asOf, windowDays = 56 }) {
  const from = addDays(asOf, -(windowDays - 1));
  const efforts = runs.filter((r) => r.date >= from && r.date <= asOf && isMaxEffort(r));
  if (!efforts.length) return null;
  let best = null;
  for (const r of efforts) {
    const vdot = vdotFromRace(r.distanceKm * 1000, r.durationSec);
    if (!best || vdot > best.vdot) best = { vdot, run: r };
  }
  const halfTimeSec = Math.min(165 * 60, Math.max(70 * 60, raceTimeFromVdot(best.vdot, HM_M)));
  return {
    vdot: Math.round(best.vdot * 10) / 10,
    halfTimeSec,
    racePaceSec: halfTimeSec / HALF_MARATHON_KM,
    basedOn: { date: best.run.date, distanceKm: best.run.distanceKm, durationSec: best.run.durationSec, type: best.run.type },
    count: efforts.length,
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
  const opts = { runs: state.runs };
  // 先週までのデータでまだ推定できない（データが届き始めた最初の週）ときだけ、今日までのデータを使う
  let asOf = lastSunday;
  let fitness = estimateFitness({ ...opts, asOf });
  if (!fitness) { fitness = estimateFitness({ ...opts, asOf: today }); if (fitness) asOf = today; }
  // 目標タイムから計算したペースより速くはしない（今の実力が目標より遅いときだけペースを落とす）
  const adaptive = s.training?.adaptivePace !== false && !!fitness;
  const basisPace = adaptive ? Math.max(fitness.racePaceSec, goalPace) : goalPace;
  const zones = paceZones(basisPace);
  zones.race = paceZones(goalPace).race;
  const hm = hrModel(state, today);
  return {
    zones, basisPace, goalPace, fitness, adaptive, asOf,
    // 心拍: アプリ全体で同じゾーン（LTHR か予備心拍数）。目安・判定・時計の設定のすべてがこれを使う
    // 確かな基準（全力の記録の心拍から）があるときだけ、心拍の目安・判定・時計の設定に使う。それまではペースで判断する
    hr: hm?.confirmed ? hm.targets : null, hrBasis: hm?.basis ?? null, watchZones: hm?.confirmed ? hm.zones : null, hrModel: hm,
    weekFrom: weekStart(today),
    gapSec: fitness ? Math.round(fitness.racePaceSec - goalPace) : null, // 正なら目標より遅い（秒/km）
    daysToRace: diffDays(today, s.race.date),
  };
}

/** セッションの心拍の目安（拍/分） */
export function hrRangeFor(session, tz) {
  return session ? tz?.hr?.[session.type] ?? null : null;
}

/** セッションに表示するペース帯（今週の基準に合わせる。ない種類は保存済みの値） */
export function paceRangeFor(session, tz) {
  if (!session) return null;
  return tz?.zones?.[session.type] ?? session.paceRange ?? null;
}

/**
 * 今の実力から見た、大会までの現実的な目標の目安。
 * 残りの週数に応じて、週 0.5%（最大 4%）だけタイムが縮むと見込む（控えめな目安）。
 * 目標より 3 分以上遅いときだけ返す。
 */
export function realisticGoal(fitness, goalTimeSec, weeksLeft) {
  if (!fitness || fitness.halfTimeSec <= goalTimeSec + 180) return null;
  const gain = Math.min(0.04, 0.005 * Math.max(0, weeksLeft));
  const est = Math.round((fitness.halfTimeSec * (1 - gain)) / 60) * 60;
  return { timeSec: Math.max(goalTimeSec, est), gapSecPerKm: Math.round((fitness.halfTimeSec - goalTimeSec) / HALF_MARATHON_KM) };
}
