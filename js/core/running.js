// ランニング記録の計算ロジック（純粋関数）
import { addDays, weekStart, monthKey, diffDays } from './date.js';
import { RUN_TYPES, HALF_MARATHON_KM } from './config.js';

const round1 = (v) => Math.round(v * 10) / 10;

/** 平均ペース（秒/km） */
export function paceSecPerKm(distanceKm, durationSec) {
  if (!(distanceKm > 0) || !(durationSec > 0)) return null;
  return durationSec / distanceKm;
}

/** 秒/km → '4:16' */
export function fmtPace(sec) {
  if (sec == null || !Number.isFinite(sec)) return '--';
  let m = Math.floor(sec / 60);
  let s = Math.round(sec - m * 60);
  if (s === 60) { m += 1; s = 0; }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 秒 → '1:29:59' / '45:30' */
export function fmtDuration(sec) {
  if (sec == null || !Number.isFinite(sec)) return '--';
  const t = Math.round(sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** '45:30' / '1:32:10' / '45'（分） → 秒。不正なら null */
export function parseDuration(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 60);
  const parts = s.split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  if (parts.length === 2) {
    const [m, sec] = nums;
    if (sec >= 60) return null;
    return m * 60 + sec;
  }
  const [h, m, sec] = nums;
  if (m >= 60 || sec >= 60) return null;
  return h * 3600 + m * 60 + sec;
}

/** '4:16' → 256 */
export function parsePace(str) {
  const v = parseDuration(str);
  return v && v > 0 ? v : null;
}

export function sumDistance(runs) {
  return round1(runs.reduce((s, r) => s + (r.distanceKm || 0), 0));
}

export function runsBetween(runs, from, to) {
  return runs.filter((r) => r.date >= from && r.date <= to);
}

/** 週（月曜始まり）の集計 */
export function summarizeWeek(runs, anyDateInWeek) {
  const from = weekStart(anyDateInWeek);
  const to = addDays(from, 6);
  const rs = runsBetween(runs, from, to);
  const days = new Set(rs.map((r) => r.date));
  return {
    from, to,
    count: rs.length,
    runDays: days.size,
    distanceKm: sumDistance(rs),
    durationSec: rs.reduce((s, r) => s + (r.durationSec || 0), 0),
    runs: rs,
  };
}

/** 直近 weeks 週分の週間集計（古い順） */
export function weeklyTotals(runs, today, weeks = 12) {
  const cur = weekStart(today);
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = addDays(cur, -7 * i);
    const s = summarizeWeek(runs, ws);
    out.push({ weekStart: ws, distanceKm: s.distanceKm, count: s.count });
  }
  return out;
}

/** 月間集計（古い順） */
export function monthlyTotals(runs) {
  const m = new Map();
  for (const r of runs) {
    const k = monthKey(r.date);
    const cur = m.get(k) || { month: k, distanceKm: 0, count: 0, durationSec: 0 };
    cur.distanceKm += r.distanceKm || 0;
    cur.count += 1;
    cur.durationSec += r.durationSec || 0;
    m.set(k, cur);
  }
  return [...m.values()].map((v) => ({ ...v, distanceKm: round1(v.distanceKm) })).sort((a, b) => (a.month < b.month ? -1 : 1));
}

/** 練習内容の割合（距離ベース） */
export function typeBreakdown(runs) {
  const total = runs.reduce((s, r) => s + (r.distanceKm || 0), 0);
  const by = {};
  for (const r of runs) by[r.type] = (by[r.type] || 0) + (r.distanceKm || 0);
  return Object.entries(by)
    .map(([type, km]) => ({ type, km: round1(km), pct: total ? Math.round((km / total) * 100) : 0 }))
    .sort((a, b) => b.km - a.km);
}

export const DISTANCE_BUCKETS = Object.freeze([
  { id: 'short', label: '〜5km', min: 0, max: 5 },
  { id: 'mid', label: '5〜10km', min: 5, max: 10 },
  { id: 'long', label: '10〜15km', min: 10, max: 15 },
  { id: 'xlong', label: '15km〜', min: 15, max: Infinity },
]);

export function distanceBucket(km) {
  return DISTANCE_BUCKETS.find((b) => km >= b.min && km < b.max)?.id ?? 'xlong';
}

/** ペース推移用の点列 */
export function paceSeries(runs, { type, bucket } = {}) {
  return runs
    .filter((r) => (!type || r.type === type) && (!bucket || distanceBucket(r.distanceKm) === bucket))
    .map((r) => ({ date: r.date, pace: paceSecPerKm(r.distanceKm, r.durationSec), type: r.type, distanceKm: r.distanceKm }))
    .filter((p) => p.pace != null)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Riegel の式によるタイム予測 */
export function riegel(distanceKm, timeSec, targetKm, exponent = 1.06) {
  return timeSec * Math.pow(targetKm / distanceKm, exponent);
}

/**
 * 距離帯別ベスト（平均ペース）と最長距離。
 * 平均ペースしか記録しないため「その距離以上を走った練習での最速平均ペース」とする。
 */
export function personalBests(runs) {
  const thresholds = [
    { id: '5k', label: '5km以上', minKm: 5 },
    { id: '10k', label: '10km以上', minKm: 10 },
    { id: '15k', label: '15km以上', minKm: 15 },
    { id: 'half', label: 'ハーフ', minKm: HALF_MARATHON_KM - 0.1 },
  ];
  const bests = thresholds.map((t) => {
    let best = null;
    for (const r of runs) {
      if (r.distanceKm < t.minKm) continue;
      const p = paceSecPerKm(r.distanceKm, r.durationSec);
      if (p != null && (!best || p < best.pace)) best = { run: r, pace: p };
    }
    return { ...t, ...(best || { run: null, pace: null }) };
  });
  const longest = runs.reduce((a, r) => (!a || r.distanceKm > a.distanceKm ? r : a), null);
  return { bests, longest };
}

/**
 * 直近 windowDays 日の 5km 以上の練習からハーフのタイムを予測（参考値）。
 * 練習は全力ではないため、きつさ（RPE）7 以上またはレースの記録のみを使う。
 */
export function predictHalf(runs, today, windowDays = 56) {
  const from = addDays(today, -windowDays);
  let best = null;
  for (const r of runs) {
    if (r.date < from || r.date > today || r.distanceKm < 5 || !(r.durationSec > 0)) continue;
    if (!(r.type === 'race' || (r.rpe ?? 0) >= 7)) continue;
    const t = riegel(r.distanceKm, r.durationSec, HALF_MARATHON_KM);
    if (!best || t < best.timeSec) best = { timeSec: t, basedOn: r };
  }
  return best;
}

/** today を含めて連続でランした日数 */
export function consecutiveRunDays(runs, today) {
  const days = new Set(runs.map((r) => r.date));
  let n = 0;
  let d = days.has(today) ? today : addDays(today, -1);
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/** セッション負荷（sRPE = 分 × RPE）。RPE 未入力時は種類ごとの既定値 */
export function sessionLoad(run) {
  const rpe = run.rpe ?? RUN_TYPES[run.type]?.defaultRpe ?? 4;
  return ((run.durationSec || 0) / 60) * rpe;
}

/** 急性:慢性 負荷比（ACWR）。履歴が 21 日未満なら null */
export function acuteChronicRatio(runs, today) {
  const past = runs.filter((r) => r.date <= today);
  if (!past.length) return null;
  const first = past.reduce((a, r) => (r.date < a ? r.date : a), past[0].date);
  if (diffDays(first, today) < 21) return null;
  const acute = runsBetween(past, addDays(today, -6), today).reduce((s, r) => s + sessionLoad(r), 0);
  const chronic = runsBetween(past, addDays(today, -27), today).reduce((s, r) => s + sessionLoad(r), 0) / 4;
  if (chronic <= 0) return null;
  return Math.round((acute / chronic) * 100) / 100;
}
