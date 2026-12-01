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
  // アプリの心拍の目安（Garmin の最高心拍と安静時心拍から）があれば、それで判定する。
  // Garmin の心拍ゾーン（Z1〜5）は時計の設定しだいで、アプリの目安とずれることがあるため
  const hrTarget = tz?.hr?.[run.type === 'long' ? 'long' : run.type === 'recovery' ? 'recovery' : 'easy'];
  if (hrTarget && run.avgHr) {
    const over = run.avgHr - hrTarget[1];
    return over > 0
      ? { level: 'warn', by: 'hr', over, text: `平均心拍 ${run.avgHr}拍は目安（${hrTarget[0]}〜${hrTarget[1]}拍）より高め。${run.type === 'long' ? 'ロング走' : 'ジョグ'}はもう少しゆっくりで十分です` }
      : { level: 'ok', by: 'hr', over, text: `平均心拍 ${run.avgHr}拍で目安（〜${hrTarget[1]}拍）の中。ちょうどいい強度です` };
  }
  // 心拍の基準がまだ確かでないときは、時計のゾーン（設定しだいでずれる）は使わず、ペースで判定する（練習の目安と同じ物差し）
  const sh = tz?.zones?.[run.type] ? null : zoneShares(zonesForRun(run, garminActivities));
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
export function intensityBalance(runs, garminActivities, today, days = 14, hr = null) {
  const from = addDays(today, -(days - 1));
  // アプリの心拍の目安があれば、ランごとの平均心拍で「楽・中・きつい」に分けて時間を合計する
  if (hr) {
    const t = { easy: 0, mid: 0, hard: 0 };
    let n = 0;
    for (const run of runs) {
      if (run.date < from || run.date > today || !run.avgHr || !run.durationSec) continue;
      const k = run.avgHr <= hr.long[1] ? 'easy' : run.avgHr < hr.threshold[0] ? 'mid' : 'hard';
      t[k] += run.durationSec;
      n++;
    }
    const total = t.easy + t.mid + t.hard;
    if (total) {
      const easy = r((t.easy / total) * 100);
      const hard = Math.min(100 - easy, r((t.hard / total) * 100)); // 四捨五入で合計が 100 を超えないように
      const sh = { easy, mid: 100 - easy - hard, hard, totalSec: total, by: 'avgHr', easyMax: hr.long[1], hardMin: hr.threshold[0] };
      let advice;
      if (easy >= 75) advice = { tone: 'good', text: '楽な強度が中心になっていて理想的です。ポイント練習の質を保ちやすい状態です。' };
      else if (easy >= 60) advice = { tone: 'warn', text: `楽な強度（平均心拍 ${hr.long[1]}拍まで）が ${easy}% と少し少なめです。ジョグをもう少しゆっくりにしましょう（目安 75% 以上）。` };
      else advice = { tone: 'danger', text: `楽な強度（平均心拍 ${hr.long[1]}拍まで）が ${easy}% しかありません。ジョグが速すぎると疲労が抜けず、ポイント練習の質が落ちて怪我のリスクも上がります。` };
      return { ...sh, runs: n, days, advice };
    }
  }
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
