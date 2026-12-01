// 心拍数の目安（純粋関数）
//
// 予備心拍数（カルボーネン法）: 目安 = 安静時 + (最大 − 安静時) × 割合
// - 最大心拍: Garmin のアクティビティ（ラン・サッカーなど）とランの記録で、直近120日に記録された最高値。
//   理論式（220−年齢など）は使わない。実際の最大はこれより少し高いこともあるので、全力の記録が増えるほど正確になる
// - 安静時心拍: Garmin の直近7日平均（なければ直近14日の中央値）
// 心拍は走り始めから遅れて上がるので、インターバルなど短い区間は「後半で届けば十分」。基本はペースを優先する。

import { addDays } from './date.js';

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

/** 種類ごとの心拍の目安（拍/分）{ easy: [lo, hi], ... }。ゾーンから作る（アプリ全体で同じ区切り）。基準がなければ null */
export function hrZones(basis, lthr = null) {
  const z = zonesFor(basis, lthr);
  return z ? targetsFromZones(z) : null;
}

export const fmtHr = (r) => (r ? `${r[0]}〜${r[1]}拍` : '');

// ---------------- 心拍ゾーン（アプリと時計で同じものを使う） ----------------
//
// 基準は2通り。目標達成にはより正確なほうを使う:
//  1. 乳酸閾値の心拍（LTHR）がわかれば、それを基準にする（閾値走・大会ペースの強さを一番正確に表せる）
//     ゾーン（Friel のランニング用）: Z1 〜84% / Z2 85〜89% / Z3 90〜94% / Z4 95〜99% / Z5 100%〜（LTHR に対して）
//  2. わからなければ、予備心拍数（最大心拍と安静時心拍）で: Z1 50〜60% / Z2 60〜75% / Z3 75〜82% / Z4 82〜89% / Z5 89%〜
// 練習の目安はゾーンから: リカバリー＝Z1、ジョグ・ロング走＝Z2、閾値走＝Z4、インターバル＝Z5、大会ペース＝Z3〜Z4 の前半

export const ZONE_HRR = Object.freeze([0.5, 0.6, 0.75, 0.82, 0.89]);
export const ZONE_LTHR = Object.freeze([0.75, 0.85, 0.9, 0.95, 1.0]);

/**
 * 乳酸閾値の心拍（LTHR）の推定。直近120日の「レース」（タイムトライアルを含む）の平均心拍から。
 * 全力で走り続けた時間が短いほど平均心拍は LTHR より高くなるので、時間で補正する（Friel の 30分テスト: 20分の平均×0.95 ≒ LTHR）
 * @returns {null | { lthr, date, distanceKm }}
 */
export function estimateLthr(state, today, basis) {
  const from = addDays(today, -119);
  let best = null;
  for (const r of state.runs ?? []) {
    if (r.type !== 'race' || !r.avgHr || !r.durationSec || r.date < from || r.date > today) continue;
    const min = r.durationSec / 60;
    if (min < 15 || min > 120) continue;
    const f = min <= 25 ? 0.95 : min <= 45 ? 0.97 : 1.0;
    const v = Math.round(r.avgHr * f);
    if (!best || v > best.lthr) best = { lthr: v, date: r.date, distanceKm: r.distanceKm };
  }
  if (!best) return null;
  // ありえない値（最大心拍に近すぎる・低すぎる）は使わない
  if (basis && (best.lthr > basis.maxHr - 3 || best.lthr < basis.restHr + (basis.maxHr - basis.restHr) * 0.7)) return null;
  return best;
}

/** ゾーン [{ zone, from, to }]×5 */
export function zonesFor(basis, lthr = null) {
  if (!basis) return null;
  const lo = lthr
    ? ZONE_LTHR.map((f) => Math.round(lthr * f))
    : ZONE_HRR.map((f) => Math.round(basis.restHr + (basis.maxHr - basis.restHr) * f));
  return lo.map((v, i) => ({ zone: i + 1, from: v, to: i < 4 ? lo[i + 1] - 1 : basis.maxHr }));
}

/** ゾーンから、練習の種類ごとの目安 */
export function targetsFromZones(z) {
  const r = (a) => [a.from, a.to];
  return {
    recovery: r(z[0]), easy: r(z[1]), long: r(z[1]),
    threshold: r(z[3]), interval: r(z[4]),
    race: [z[2].from, Math.round((z[3].from + z[3].to) / 2)],
  };
}

/** 時計（Garmin）に入れる心拍ゾーン。アプリと同じ */
export function garminZones(basis, lthr = null) {
  return zonesFor(basis, lthr);
}

/**
 * アプリ全体で使う心拍のモデル（目安・判定・時計の設定のすべてがこれを使う）
 * @returns {null | { method: 'lthr'|'hrr', basis, lthr, zones, targets, signature }}
 */
export function hrModel(state, today) {
  const basis = hrBasis(state, today);
  if (!basis) return null;
  const lt = estimateLthr(state, today, basis);
  const zones = zonesFor(basis, lt?.lthr ?? null);
  // 確かな基準: LTHR（全力の記録の心拍）があるとき。予備心拍数だけでは、記録された最高心拍が本当の最大より低いことが多い
  // （全力で走ったことがない・サッカーで時計を付けていない）ので「仮」とし、判定や時計の設定には使わない
  return { method: lt ? 'lthr' : 'hrr', confirmed: !!lt, basis, lthr: lt, zones, targets: targetsFromZones(zones), signature: zones.map((z) => z.from).join('-') };
}
