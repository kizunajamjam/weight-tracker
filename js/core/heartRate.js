// 心拍数の目安（純粋関数）
//
// 予備心拍数（カルボーネン法）: 目安 = 安静時 + (最大 − 安静時) × 割合
// - 最大心拍: Garmin のアクティビティ（ラン・サッカーなど）とランの記録で、直近120日に記録された最高値。
//   理論式（220−年齢など）は使わない。実際の最大はこれより少し高いこともあるので、全力の記録が増えるほど正確になる
// - 安静時心拍: Garmin の直近7日平均（なければ直近14日の中央値）
// 心拍は走り始めから遅れて上がるので、インターバルなど短い区間は「後半で届けば十分」。基本はペースを優先する。

import { addDays } from './date.js';

/** 練習の種類ごとの、予備心拍数に対する割合 [下, 上] */
export const HR_RESERVE = Object.freeze({
  recovery: [0.5, 0.65],
  easy: [0.6, 0.72],
  long: [0.62, 0.75],
  threshold: [0.82, 0.89],
  interval: [0.88, 0.95],
  race: [0.83, 0.9],
});

const plausible = (v) => Number.isFinite(v) && v >= 120 && v <= 225;

/**
 * 心拍の基準（最大・安静時）。どちらかが分からなければ null
 * @returns {null | { maxHr, restHr, maxDate }}
 */
export function hrBasis(state, today) {
  const from = addDays(today, -119);
  let best = null;
  const consider = (v, date) => { if (plausible(v) && date >= from && date <= today && (!best || v > best.v)) best = { v, date }; };
  for (const a of state.garmin?.data?.activities ?? []) consider(a.maxHr, a.date);
  for (const r of state.runs ?? []) consider(r.maxHr, r.date);
  const daily = state.garmin?.data?.daily ?? {};
  let rest = null;
  const okRest = (v) => Number.isFinite(v) && v >= 30 && v <= 100;
  for (let i = 0; i < 7 && rest == null; i++) { const v = daily[addDays(today, -i)]?.restingHr7d; if (okRest(v)) rest = v; }
  if (rest == null) {
    const xs = Array.from({ length: 14 }, (_, i) => daily[addDays(today, -i)]?.restingHr).filter(okRest).sort((a, b) => a - b);
    if (xs.length >= 3) rest = xs[Math.floor(xs.length / 2)];
  }
  if (!best || rest == null || best.v - rest < 60) return null;
  return { maxHr: best.v, restHr: Math.round(rest), maxDate: best.date };
}

/** 種類ごとの心拍の目安（拍/分）{ easy: [lo, hi], ... }。基準がなければ null */
export function hrZones(basis) {
  if (!basis) return null;
  const hrr = basis.maxHr - basis.restHr;
  return Object.fromEntries(Object.entries(HR_RESERVE).map(([k, [a, b]]) => [k, [Math.round(basis.restHr + hrr * a), Math.round(basis.restHr + hrr * b)]]));
}

export const fmtHr = (r) => (r ? `${r[0]}〜${r[1]}拍` : '');

/**
 * 時計（Garmin）の心拍ゾーンを、アプリの目安と同じ区切りにするための値（拍/分）。
 * 予備心拍数の割合で: Z1 50〜60%（回復）/ Z2 60〜75%（ジョグ・ロング走）/ Z3 75〜82%（中間）/ Z4 82〜89%（閾値）/ Z5 89%〜（インターバル）
 * → 時計の「Z1〜2」＝アプリの「楽」、Z4 以上＝「きつい」になる
 */
export const ZONE_HRR = Object.freeze([0.5, 0.6, 0.75, 0.82, 0.89]);
export function garminZones(basis) {
  if (!basis) return null;
  const hrr = basis.maxHr - basis.restHr;
  const lo = ZONE_HRR.map((f) => Math.round(basis.restHr + hrr * f));
  return lo.map((v, i) => ({ zone: i + 1, from: v, to: i < 4 ? lo[i + 1] - 1 : basis.maxHr }));
}
