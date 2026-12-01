// iPhone ヘルスケアの歩数（ショートカットから送られてくる）の解析と統合（純粋関数）
// 受信スクリプト（scripts/health-sync.mjs）とアプリの両方から使う。

import { addDays, isValidDateStr } from './date.js';

export const MAX_STEPS = 150000;

/** '2026/12/1' や '2026-12-01' を 'YYYY-MM-DD' に。不正なら null */
export function normalizeDate(s) {
  const m = /^\s*(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*$/.exec(String(s ?? ''));
  if (!m) return null;
  const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isValidDateStr(d) ? d : null;
}

/** '8,234' / '8234 歩' / '8234.0' → 8234。不正なら null */
export function normalizeSteps(v) {
  const t = String(v ?? '').replace(/[,，\s]/g, '').replace(/[^\d.]/g, '');
  if (!t || !/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Math.round(Number(t));
  return n >= 0 && n <= MAX_STEPS ? n : null;
}

/**
 * ショートカットから送られた文字列を解析する。
 * 形式: '2026-12-01:8234,2026-11-30:10234'（区切りは , ; 改行、日付と歩数の間は : = 空白。'8,234' の桁区切りも可）
 * 今日（+1日まで。時差の余裕）〜31日前の日付だけを受け付ける。
 */
export function parseStepsInput(text, today) {
  const entries = new Map();
  let rejected = 0;
  // 区切りのカンマは「次に日付が続くもの」だけ（'8,234' のような桁区切りと区別する）
  const parts = String(text ?? '').split(/[;\n]+|,(?=\s*\d{4}[-/.年])/).map((p) => p.trim()).filter(Boolean).slice(0, 62);
  for (const p of parts) {
    const m = /^(.+?)\s*[:=\s]\s*([^:=\s].*)$/.exec(p);
    const date = m && normalizeDate(m[1]);
    const steps = m && normalizeSteps(m[2]);
    if (!date || steps == null || date > addDays(today, 1) || date < addDays(today, -31)) { rejected++; continue; }
    // 同じ日が複数あれば大きいほう（1日の途中の値より、その日の最終値を優先）
    entries.set(date, Math.max(entries.get(date) ?? 0, steps));
  }
  return { entries: [...entries].map(([date, steps]) => ({ date, steps })).sort((a, b) => (a.date < b.date ? -1 : 1)), rejected };
}

/** 既存データに統合（同じ日は新しい値で上書き）。keepDays 日より前は削除 */
export function mergeHealthData(existing, entries, today, keepDays = 120) {
  const from = addDays(today, -keepDays);
  const steps = { ...(existing?.steps ?? {}) };
  for (const { date, steps: n } of entries) steps[date] = n;
  for (const d of Object.keys(steps)) if (d < from) delete steps[d];
  return { version: 1, steps };
}

/**
 * その日の歩数。ヘルスケア（iPhone とウォッチを重複なく合算した値）を優先し、
 * なければ Garmin の歩数を使う。
 */
export function stepsFor({ health, garmin } = {}, date) {
  const h = health?.data?.steps?.[date];
  if (h != null) return { steps: h, source: 'health' };
  const g = garmin?.data?.daily?.[date]?.steps;
  if (g != null) return { steps: g, source: 'garmin' };
  return null;
}

/**
 * 今日の歩数（途中経過）。iPhone と Garmin の両方があれば多いほう（どちらも途中の値なので、新しいほうが多い）。
 * at はその値を受け取った時刻
 */
export function todaySteps({ health, garmin } = {}, today) {
  const h = health?.data?.steps?.[today];
  const g = garmin?.data?.daily?.[today]?.steps;
  if (h == null && g == null) return null;
  if (g != null && (h == null || g >= h)) return { steps: g, source: 'garmin', at: garmin?.syncedAt || null };
  return { steps: h, source: 'health', at: health?.syncedAt || null };
}

/** 今日・昨日の歩数と、昨日までの7日間の平均（今日は途中なので平均に含めない） */
export function stepsSummary(sources, today) {
  const yesterday = stepsFor(sources, addDays(today, -1));
  const vals = [1, 2, 3, 4, 5, 6, 7].map((i) => stepsFor(sources, addDays(today, -i))?.steps).filter((v) => v != null);
  return {
    today: todaySteps(sources, today),
    yesterday,
    avg7: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null,
    days: vals.length,
  };
}
