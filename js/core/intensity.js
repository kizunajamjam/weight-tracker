// 練習の強度チェック（純粋関数）
// 「楽な日が本当に楽になっているか」を、Garmin の心拍ゾーン別の時間（Z1〜Z5）で判定する。
// 心拍ゾーンがないランは、ペース（今週のジョグのペース帯）で判定する。
//
// 目安: 全体の練習時間の 75〜80% 以上を Z1〜Z2（会話できる強度）にする。
//       ジョグ・リカバリーで Z3 以上が 30% を超えると「速すぎ」。ロング走は 40% まで許容。

import { addDays } from './date.js';

const EASY_TYPES = ['easy', 'recovery', 'long'];
const r = (v) => Math.round(v);

/** ランの心拍ゾーン（秒）[Z1..Z5]。取り込み時に保存したもの、なければ Garmin のデータから */
export function zonesForRun(run, garminActivities = []) {
  if (Array.isArray(run.garmin?.hrZones)) return run.garmin.hrZones;
  if (run.externalId?.startsWith('garmin:')) {
    const a = garminActivities.find((x) => `garmin:${x.id}` === run.externalId);
    if (Array.isArray(a?.hrZones)) return a.hrZones;
  }
  return null;
}

/** ゾーンの割合（%）: easy=Z1+Z2, mid=Z3, hard=Z4+Z5 */
export function zoneShares(z) {
  const total = (z ?? []).reduce((a, b) => a + (b || 0), 0);
  if (!total) return null;
  return { easy: r(((z[0] + z[1]) / total) * 100), mid: r((z[2] / total) * 100), hard: r(((z[3] + z[4]) / total) * 100), totalSec: total };
}

/**
 * ジョグ・リカバリー・ロング走が「速すぎ」ないか。
 * @returns {null | { level: 'ok'|'warn', text, by: 'hr'|'pace' }}
 */
export function checkEasyRun(run, { garminActivities = [], tz = null } = {}) {
  if (!EASY_TYPES.includes(run.type)) return null;
  const sh = zoneShares(zonesForRun(run, garminActivities));
  if (sh) {
    const limit = run.type === 'long' ? 40 : 30;
    const over = sh.mid + sh.hard;
    return over > limit
      ? { level: 'warn', by: 'hr', over, text: `心拍が高め（Z3以上 ${over}%）。${run.type === 'long' ? 'ロング走' : 'ジョグ'}はもっとゆっくりで効果があります` }
      : { level: 'ok', by: 'hr', over, text: `強度は適切（Z1〜2 が ${sh.easy}%）` };
  }
  // 心拍ゾーンがない場合はペースで判定（ペース帯の速い側より 10秒/km 以上速い）
  const zone = tz?.zones?.[run.type];
  if (zone && run.distanceKm > 0 && run.durationSec > 0) {
    const pace = run.durationSec / run.distanceKm;
    if (pace < zone[0] - 10) return { level: 'warn', by: 'pace', text: `ペースが速め（目安より ${r(zone[0] - pace)}秒/km 速い）。もっとゆっくりで十分です` };
    return { level: 'ok', by: 'pace', text: 'ペースは目安どおり' };
  }
  return null;
}

/**
 * 直近 days 日の強度のバランス（心拍ゾーンがあるランの合計時間で計算）
 */
export function intensityBalance(runs, garminActivities, today, days = 14) {
  const from = addDays(today, -(days - 1));
  const z = [0, 0, 0, 0, 0];
  let n = 0;
  for (const run of runs) {
    if (run.date < from || run.date > today) continue;
    const rz = zonesForRun(run, garminActivities);
    if (!rz) continue;
    rz.forEach((v, i) => { z[i] += v || 0; });
    n++;
  }
  const sh = zoneShares(z);
  if (!sh) return null;
  let advice;
  if (sh.easy >= 75) advice = { tone: 'good', text: '楽な強度が中心になっていて理想的です。ポイント練習の質を保ちやすい状態です。' };
  else if (sh.easy >= 60) advice = { tone: 'warn', text: `Z1〜2 が ${sh.easy}% と少し少なめです。ジョグをもう少しゆっくりにしましょう（目安 75% 以上）。` };
  else advice = { tone: 'danger', text: `Z1〜2 が ${sh.easy}% しかありません。ジョグが速すぎると疲労が抜けず、ポイント練習の質が落ちて怪我のリスクも上がります。` };
  return { ...sh, runs: n, days, advice };
}

/** 直近（3日以内）の「速すぎた」ジョグ */
export function recentTooHard(runs, { garminActivities = [], tz = null, today }) {
  const from = addDays(today, -3);
  const list = runs.filter((x) => x.date >= from && x.date <= today).sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const run of list) {
    const c = checkEasyRun(run, { garminActivities, tz });
    if (c) return c.level === 'warn' ? { run, check: c } : null;
  }
  return null;
}
