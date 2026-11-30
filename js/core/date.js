// 日付ユーティリティ（純粋関数・タイムゾーン安全）
// 日付は常に 'YYYY-MM-DD' 文字列で扱い、内部計算は UTC で行う（DST の影響を受けない）。

export const DAY_MS = 86400000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDateStr(s) {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function toUTC(s) {
  const m = DATE_RE.exec(s);
  if (!m) throw new Error(`Invalid date: ${s}`);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]);
}

function fromUTC(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** ローカル日付の Date を 'YYYY-MM-DD' に */
export function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayStr(now = new Date()) {
  return fmtDate(now);
}

export function addDays(s, n) {
  return fromUTC(toUTC(s) + n * DAY_MS);
}

/** b - a（日数） */
export function diffDays(a, b) {
  return Math.round((toUTC(b) - toUTC(a)) / DAY_MS);
}

/** 月を加算（月末はクランプ: 1/31 + 1か月 = 2/28） */
export function addMonths(s, n) {
  const m = DATE_RE.exec(s);
  const y = +m[1], mo = +m[2] - 1 + n, d = +m[3];
  const target = new Date(Date.UTC(y, mo, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return fromUTC(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last)));
}

/** 0=日 … 6=土 */
export function dayOfWeek(s) {
  return new Date(toUTC(s)).getUTCDay();
}

/** その日を含む週の月曜日 */
export function weekStart(s) {
  const dow = dayOfWeek(s);
  return addDays(s, dow === 0 ? -6 : 1 - dow);
}

export function monthKey(s) {
  return s.slice(0, 7);
}

export function monthStart(s) {
  return `${s.slice(0, 7)}-01`;
}

export function daysInMonth(s) {
  const m = DATE_RE.exec(s);
  return new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate();
}

/** [from, to] の日付配列（両端含む） */
export function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

const DOW_JA = ['日', '月', '火', '水', '木', '金', '土'];
export function dowJa(s) {
  return DOW_JA[dayOfWeek(s)];
}

/** '11/30（月）' */
export function formatMD(s) {
  return `${+s.slice(5, 7)}/${+s.slice(8, 10)}（${dowJa(s)}）`;
}

/** '11/30' */
export function formatShort(s) {
  return `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
}

/** '2027/1/31' */
export function formatYMD(s) {
  return `${s.slice(0, 4)}/${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
}
