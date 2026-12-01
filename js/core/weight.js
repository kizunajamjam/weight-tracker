// 体重・減量に関する計算ロジック（純粋関数）
import { addDays, addMonths, diffDays, weekStart, monthKey } from './date.js';

const prevKey = (unit, key) => (unit === 'week' ? addDays(key, -7) : monthKey(addMonths(`${key}-01`, -1)));

const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;

/** { 'YYYY-MM-DD': { weight } } → 日付昇順の [{ date, weight }] */
export function toSeries(weights) {
  return Object.entries(weights || {})
    .filter(([, v]) => v && typeof v.weight === 'number' && Number.isFinite(v.weight))
    .map(([date, v]) => ({ date, weight: v.weight }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** date 以前で最新の記録 */
export function latestEntry(series, date) {
  for (let i = series.length - 1; i >= 0; i--) {
    if (!date || series[i].date <= date) return series[i];
  }
  return null;
}

/** [endDate - (days-1), endDate] の平均体重。記録がなければ null */
export function windowAverage(series, endDate, days = 7) {
  const from = addDays(endDate, -(days - 1));
  const pts = series.filter((p) => p.date >= from && p.date <= endDate);
  if (!pts.length) return null;
  return { avg: round2(pts.reduce((s, p) => s + p.weight, 0) / pts.length), n: pts.length, from, to: endDate };
}

/**
 * 記録のある各日について、その日までの暦日 window 日間の移動平均を返す。
 * 欠測日があっても暦日ベースで平均する（回数ベースではない）。
 */
export function movingAverage(series, days = 7) {
  return series.map((p) => {
    const w = windowAverage(series, p.date, days);
    return { date: p.date, avg: w.avg, n: w.n };
  });
}

/** 最小二乗法による回帰直線 */
export function linearRegression(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxy = 0, sx2 = 0;
  for (const { x, y } of points) { sx += x; sy += y; sxy += x * y; sx2 += x * x; }
  const den = n * sx2 - sx * sx;
  if (den === 0) return null;
  const slope = (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

/**
 * 直近 windowDays 日の体重から減量トレンドを推定する。
 * 日々の変動（水分等）に左右されにくいよう回帰を使う。
 * 4 回以上・6 日以上の幅がない場合は信頼できないので null。
 */
export function currentTrend(series, today, windowDays = 14) {
  const from = addDays(today, -(windowDays - 1));
  const pts = series.filter((p) => p.date >= from && p.date <= today);
  if (pts.length < 4) return null;
  if (diffDays(pts[0].date, pts[pts.length - 1].date) < 6) return null;
  const reg = linearRegression(pts.map((p) => ({ x: diffDays(from, p.date), y: p.weight })));
  if (!reg) return null;
  const avgWeight = pts.reduce((s, p) => s + p.weight, 0) / pts.length;
  const kgPerWeek = reg.slope * 7;
  const xToday = diffDays(from, today);
  return {
    kgPerWeek: round2(kgPerWeek),
    pctPerWeek: round2((-kgPerWeek / avgWeight) * 100), // 減量を正とした % / 週
    fittedToday: round2(reg.intercept + reg.slope * xToday),
    n: pts.length,
    windowDays,
  };
}

/**
 * 減量ペースの評価。lossPctPerWeek は「体重に対する週あたり減量率（%）」で減量が正。
 * 目安: 0.5〜0.8%/週 が走力を保ちやすい推奨域、1.0%/週 超は筋量・走力低下のリスクが高い。
 */
export const RATE_LEVELS = Object.freeze({
  gain:     { label: '増加傾向',   tone: 'warn',   message: '体重が増加傾向です。食事量・間食を見直しましょう。' },
  stall:    { label: '停滞',       tone: 'muted',  message: '体重がほぼ横ばいです。1〜2週間続く場合は摂取カロリーを少し（100〜200kcal）調整しましょう。' },
  slow:     { label: 'ゆるやか',   tone: 'ok',     message: 'ゆるやかに減っています。走力を保ちやすいペースです。' },
  good:     { label: '推奨ペース', tone: 'good',   message: '理想的な減量ペースです。この調子で続けましょう。' },
  fast:     { label: 'やや速い',   tone: 'warn',   message: '上限に近いペースです。練習の質や疲労感に変化がないか注意しましょう。' },
  too_fast: { label: '速すぎ',     tone: 'danger', message: '減量が速すぎます。筋量・走力低下や怪我のリスクがあります。糖質とタンパク質を増やしてください。' },
});

export function classifyLossRate(lossPctPerWeek) {
  if (lossPctPerWeek == null || !Number.isFinite(lossPctPerWeek)) return null;
  if (lossPctPerWeek < -0.3) return 'gain';
  if (lossPctPerWeek < 0.25) return 'stall';
  if (lossPctPerWeek < 0.5) return 'slow';
  if (lossPctPerWeek <= 0.8) return 'good';
  if (lossPctPerWeek <= 1.0) return 'fast';
  return 'too_fast';
}

/** 現在トレンドが続いた場合の予測 */
export function forecast({ trend, baseWeight, baseDate, targetWeight, raceDate }) {
  if (!trend || baseWeight == null) return null;
  const perDay = trend.kgPerWeek / 7;
  const weightAtRace = round1(baseWeight + perDay * diffDays(baseDate, raceDate));
  let reachDate = null;
  if (baseWeight <= targetWeight) reachDate = baseDate;
  else if (perDay < 0) {
    const days = Math.ceil((targetWeight - baseWeight) / perDay - 1e-9);
    if (days <= 365) reachDate = addDays(baseDate, days);
  }
  return { weightAtRace, reachDate };
}

/** マイルストーン [{date, weight}] を線形補間した計画体重 */
export function planWeightAt(milestones, date) {
  if (!milestones || !milestones.length) return null;
  const ms = [...milestones].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (date <= ms[0].date) return ms[0].weight;
  for (let i = 1; i < ms.length; i++) {
    if (date <= ms[i].date) {
      const a = ms[i - 1], b = ms[i];
      const span = diffDays(a.date, b.date);
      const t = span === 0 ? 1 : diffDays(a.date, date) / span;
      return round2(a.weight + (b.weight - a.weight) * t);
    }
  }
  return ms[ms.length - 1].weight;
}

/** 希望の計画の説明（例: 「1か月 -5kg → 維持」） */
export function desiredPlanLabel(steps) {
  return steps.map((st, i) => (st.lossKg > 0 ? `${i ? '' : `${st.months}か月 `}-${st.lossKg}kg` : '維持')).join(' → ');
}

/** 計画上の、その日から1週間の減量ペース（体重に対する %/週）。計画がなければ null */
export function planRatePctAt(milestones, date) {
  const now = planWeightAt(milestones, date);
  if (now == null) return null;
  const next = planWeightAt(milestones, addDays(date, 7));
  return Math.round(((now - next) / now) * 1000) / 10;
}

/** 減量が速いが、自分で決めた計画どおりのペースか（計画 +0.3%/週 まで） */
export function onPlanFast(actualPct, plannedPct) {
  return actualPct != null && plannedPct != null && actualPct > 0.8 && actualPct <= plannedPct + 0.3;
}

/** ユーザー希望の計画（例: 1か月 -5kg → 維持）からマイルストーンを生成 */
export function buildDesiredPlan(startDate, startWeight, steps) {
  const ms = [{ date: startDate, weight: round1(startWeight) }];
  let date = startDate, w = startWeight, months = 0;
  for (const step of steps) {
    months += step.months;
    date = addMonths(startDate, months);
    w -= step.lossKg;
    ms.push({ date, weight: round1(w) });
  }
  return ms;
}

/** 計画の各区間の減量速度を評価し、警告を返す */
export function evaluatePlan(milestones, { targetWeight } = {}) {
  const ms = [...(milestones || [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  const segments = [];
  for (let i = 1; i < ms.length; i++) {
    const a = ms[i - 1], b = ms[i];
    const days = diffDays(a.date, b.date);
    if (days <= 0) continue;
    const lossKg = round2(a.weight - b.weight);
    const kgPerWeek = round2((lossKg / days) * 7);
    const pctPerWeek = round2((kgPerWeek / a.weight) * 100);
    segments.push({ from: a.date, to: b.date, days, startWeight: a.weight, endWeight: b.weight, lossKg, kgPerWeek, pctPerWeek, level: classifyLossRate(pctPerWeek) });
  }
  const warnings = [];
  for (const s of segments) {
    if (s.level === 'too_fast') {
      warnings.push({ tone: 'danger', text: `${s.from}〜${s.to} は週 ${s.kgPerWeek}kg（体重の ${s.pctPerWeek}%/週）で、推奨上限（約1%/週）を超えています。筋量・走力の低下や怪我のリスクがあります。` });
    } else if (s.level === 'fast') {
      warnings.push({ tone: 'warn', text: `${s.from}〜${s.to} は週 ${s.kgPerWeek}kg（${s.pctPerWeek}%/週）で上限付近です。疲労や練習の質に注意してください。` });
    }
  }
  const last = ms[ms.length - 1];
  if (last && targetWeight != null && last.weight < targetWeight - 0.05) {
    warnings.push({ tone: 'info', text: `計画の最終体重 ${last.weight}kg は最終目標 ${targetWeight}kg を下回っています。` });
  }
  const worst = segments.reduce((acc, s) => (rank(s.level) > rank(acc) ? s.level : acc), 'good');
  return { segments, warnings, level: segments.length ? worst : null };
}

function rank(level) {
  return { gain: 0, stall: 0, slow: 0, good: 1, fast: 2, too_fast: 3 }[level] ?? 0;
}

/**
 * 安全な減量計画を提案する。
 * - 減量速度は体重の maxPctPerWeek %/週 以内
 * - 大会前 taperDays 日間は減量せず維持（調整期に脂肪を削ると走力が落ちやすい）
 * 目標に届かない場合は大会時点の到達見込みを返し、残りは大会後に回す提案とする。
 */
export function suggestSafePlan({ startDate, startWeight, targetWeight, raceDate, maxPctPerWeek = 0.8, taperDays = 7 }) {
  const endDate = addDays(raceDate, -taperDays);
  const availDays = diffDays(startDate, endDate);
  const ms = [{ date: startDate, weight: round1(startWeight) }];
  if (availDays <= 0 || startWeight <= targetWeight) {
    return { milestones: [...ms, { date: raceDate, weight: round1(startWeight) }], weightAtRace: round1(startWeight), reachesTarget: startWeight <= targetWeight, pctPerWeek: 0 };
  }
  const requiredPct = ((startWeight - targetWeight) / (availDays / 7)) / startWeight * 100;
  if (requiredPct <= maxPctPerWeek) {
    ms.push({ date: endDate, weight: round1(targetWeight) });
    ms.push({ date: raceDate, weight: round1(targetWeight) });
    return { milestones: ms, weightAtRace: round1(targetWeight), reachesTarget: true, pctPerWeek: round2(requiredPct) };
  }
  // 上限ペースで週ごとに減らす（体重が減るほど 1 週の kg は小さくなる）
  let w = startWeight, d = startDate;
  while (d < endDate) {
    const step = Math.min(7, diffDays(d, endDate));
    w -= (w * maxPctPerWeek / 100) * (step / 7);
    d = addDays(d, step);
    ms.push({ date: d, weight: round2(w) });
  }
  ms.push({ date: raceDate, weight: round2(w) });
  return { milestones: ms, weightAtRace: round1(w), reachesTarget: false, pctPerWeek: maxPctPerWeek };
}

/** 週単位（月曜始まり）/月単位の平均体重と前期間比 */
export function periodSummaries(series, unit = 'week') {
  const keyOf = unit === 'week' ? weekStart : monthKey;
  const groups = new Map();
  for (const p of series) {
    const k = keyOf(p.date);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p.weight);
  }
  const out = [];
  let prev = null;
  for (const [key, ws] of [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const avg = round2(ws.reduce((s, v) => s + v, 0) / ws.length);
    // 前の週（月）に記録がない場合は比較しない（数か月前との比較になるのを防ぐ）
    const change = prev && prev.key === prevKey(unit, key) ? round2(avg - prev.avg) : null;
    out.push({ key, avg, n: ws.length, min: Math.min(...ws), max: Math.max(...ws), change });
    prev = { key, avg };
  }
  return out;
}

export function bmi(weight, heightCm) {
  if (!weight || !heightCm) return null;
  const h = heightCm / 100;
  return round1(weight / (h * h));
}
