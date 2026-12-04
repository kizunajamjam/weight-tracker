// トレーニング計画の生成と予定/実績の比較（純粋関数）
import { addDays, diffDays, weekStart, dayOfWeek } from './date.js';
import { PLAN_TYPES } from './config.js';
import { fmtPace } from './running.js';

const round1 = (v) => Math.round(v * 10) / 10;

/** 目標レースペース（秒/km）から各練習のペース帯 [速い側, 遅い側] を算出 */
export function paceZones(racePaceSec) {
  const rp = racePaceSec;
  return {
    recovery: [rp + 90, rp + 120],
    easy: [rp + 50, rp + 85],
    long: [rp + 40, rp + 75],
    threshold: [rp - 10, rp - 5],
    interval: [rp - 30, rp - 22],
    race: [rp - 2, rp + 2],
    other: null,
    rest: null,
  };
}

/**
 * 大会から逆算した週ごとの内容。キーは「大会週から何週前か」。
 * - 1週あたり主練習4回（ポイント練習1 + ジョグ2 + ロング1）+ 余裕がある週の任意ラン1回
 * - ハードな日（ポイント練習・ロング走）は連続させない
 * - 3週強化 → 1週回復、最後の2週で調整（テーパー）
 */
export const WEEK_BLOCKS = Object.freeze({
  // 最初の週は慣らし（ジョグ＋流し）、2週目に 5km タイムトライアルで今の実力を測る
  8: { phase: '基礎期', quality: { type: 'easy', km: 6, title: 'ジョグ＋流し', detail: 'ゆっくりジョグのあと、100m の流し × 5（8割の力で）' }, easy1: 6, easy2: 6, long: { km: 13, detail: '会話できるペースで' }, optional: 4 },
  7: { phase: '基礎期', quality: { type: 'race', km: 9, tt: true, title: '5kmタイムトライアル', detail: 'ジョグ2kmで温めてから 5km を全力 → ジョグ2km。Garmin は 5km の部分を別のアクティビティにすると、自動で「レース」として取り込まれ、今の実力に合わせて練習ペースが決まります' }, easy1: 7, easy2: 6, long: { km: 14, detail: '会話できるペースで' }, optional: 4 },
  6: { phase: '強化期', quality: { type: 'threshold', km: 10, detail: '閾値走 12分 × 2（つなぎ 3分ジョグ）' }, easy1: 7, easy2: 7, long: { km: 16, detail: '後半やや上げてもOK' }, optional: 5 },
  5: { phase: '回復週', quality: { type: 'threshold', km: 8, detail: 'テンポ走 15分 ＋ 流し4本' }, easy1: 6, easy2: 5, long: { km: 12, detail: '疲労を抜く週。ゆっくり' }, optional: 0 },
  4: { phase: '強化期', quality: { type: 'interval', km: 10, detail: '1000m × 5（つなぎ 400m ジョグ）' }, easy1: 7, easy2: 7, long: { km: 17, detail: '会話できるペースで' }, optional: 5 },
  3: { phase: '特異期', quality: { type: 'threshold', km: 11, detail: '閾値走 10分 × 3（つなぎ 2分ジョグ）' }, easy1: 7, easy2: 7, long: { km: 18, detail: 'ラスト 5km を大会ペース' }, optional: 5 },
  2: { phase: '特異期', quality: { type: 'interval', km: 11, detail: '1000m × 6（つなぎ 400m ジョグ）' }, easy1: 8, easy2: 7, long: { km: 18, detail: '中盤 8km を大会ペース' }, optional: 5 },
  1: { phase: '調整期', quality: { type: 'threshold', km: 9, detail: '閾値走 10分 × 2' }, easy1: 6, easy2: 6, long: { km: 13, detail: '5km を大会ペースで確認' }, optional: 0 },
});

/** 大会週（大会日からの相対日 → 内容） */
const RACE_WEEK = Object.freeze({
  [-5]: { type: 'interval', km: 7, title: '刺激入れ', detail: '1km × 4 を大会ペース（つなぎ 400m ジョグ）' },
  [-3]: { type: 'easy', km: 5, title: 'ジョグ', detail: '軽く。流し2〜3本' },
  [-1]: { type: 'recovery', km: 3, title: '最終調整', detail: 'ごく軽いジョグで体をほぐす' },
});

/** 計画のひな形を変えたら上げる（既存の計画を、未着手の分だけ作り直す） */
export const PLAN_TEMPLATE_VERSION = 5; // 5: ロング走 毎週20km（土日）・平日10kmまでを既定に

const TITLE = { easy: 'イージージョグ', recovery: 'リカバリーラン', long: 'ロング走', threshold: '閾値走', interval: 'インターバル', race: '大会', rest: '休養日' };

function newId() {
  return (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
}

function blockFor(weeksBefore) {
  if (weeksBefore >= 8) return WEEK_BLOCKS[8];
  return WEEK_BLOCKS[weeksBefore];
}

/** 指定日が大会の何週前（月曜始まりの週単位）か */
export function weeksBeforeRace(date, raceDate) {
  return Math.round(diffDays(weekStart(date), weekStart(raceDate)) / 7);
}

export function phaseFor(date, raceDate) {
  if (date > raceDate) return '大会後';
  const w = weeksBeforeRace(date, raceDate);
  return w === 0 ? '大会週' : blockFor(w).phase;
}

/** 大会当日のペース配分（イーブンペース。5km ごとの通過タイム） */
export function raceDayDetail(racePaceSec) {
  const at = (km) => { const t = Math.round(racePaceSec * km); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const s = t % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`; };
  return `本番。目標ペース ${fmtPace(racePaceSec)}/km の一定ペース。通過の目安: 5km ${at(5)}・10km ${at(10)}・15km ${at(15)}・ゴール ${at(21.0975)}。最初の 2km は興奮で速くなりやすいので、目標より少し遅いくらいで。15km から余力があれば上げる`;
}

/**
 * startDate〜raceDate の練習計画を生成する。
 * 休養日は明示的なセッションとして持たない（予定がない日 = 休養日）。
 */
/** ロング走の距離（longKm を決めていれば、強化の週はその距離・回復週は8割。調整期は計画どおり。土日のロング走だけに使う） */
export function longKmFor(weeksBefore, longKm = null) {
  const b = blockFor(weeksBefore);
  if (!longKm || weeksBefore <= 1) return b.long.km;
  return Math.max(b.long.km, b.phase === '回復週' ? Math.round(longKm * 0.8) : longKm);
}

export function generatePlan({ startDate, raceDate, racePaceSec, weekdays, longKm = null, weekdayMaxKm = null }) {
  const zones = paceZones(racePaceSec);
  const sessions = [];
  const push = (date, type, km, title, detail, optional = false) => {
    const dow = dayOfWeek(date);
    const weekday = dow >= 1 && dow <= 5;
    // 平日は走れる距離まで（ポイント練習はアップ・ダウンを短くする）
    const dist = weekday && weekdayMaxKm && type !== 'race' ? Math.min(km, weekdayMaxKm) : km;
    sessions.push({
      id: newId(), date, type, distanceKm: dist, title, detail,
      ...(weekdayMaxKm ? { weekdayMaxKm } : {}), // サッカーで平日に移したときも、この距離まで
      paceRange: zones[type] || null, optional, generated: true, edited: false,
      status: null, skipReason: null, skipNote: '', adjustment: null,
    });
  };

  for (let d = startDate; d <= raceDate; d = addDays(d, 1)) {
    const rel = diffDays(raceDate, d);
    if (rel === 0) { push(d, 'race', 21.1, '大会', raceDayDetail(racePaceSec)); continue; }
    const wb = weeksBeforeRace(d, raceDate);
    if (wb === 0) {
      const s = RACE_WEEK[rel];
      if (s) push(d, s.type, s.km, s.title, s.detail);
      continue;
    }
    const b = blockFor(wb);
    const dow = dayOfWeek(d);
    if (dow === weekdays.quality) {
      push(d, b.quality.type, b.quality.km, b.quality.title ?? TITLE[b.quality.type], b.quality.detail);
      if (b.quality.tt) sessions.at(-1).tt = true; // タイムトライアル（大会ではない）
    }
    else if (dow === weekdays.easy1) push(d, 'easy', b.easy1, TITLE.easy, 'ゆっくり会話できるペース');
    else if (dow === weekdays.easy2) push(d, 'easy', b.easy2, TITLE.easy, 'ゆっくり。ラスト流し3本');
    else if (dow === weekdays.long) {
      // 決めた距離（毎週20kmなど）は土日だけ。平日のロング走は計画どおり
      const weekend = dow === 0 || dow === 6;
      const km = weekend ? longKmFor(wb, longKm) : b.long.km;
      push(d, 'long', km, TITLE.long, b.long.detail);
      // 距離を決めたロング走は土日だけ（平日は走る時間がない）。サッカーの週は、平日に移さず試合を代わりにする
      if (longKm && weekend) sessions.at(-1).weekendLong = true;
    }
    else if (dow === weekdays.optional && b.optional > 0) push(d, 'recovery', b.optional, 'リカバリーラン（任意）', '余裕がある週だけ。疲労があれば休養', true);
  }
  return sessions;
}

/**
 * 計画の再生成。過去の予定・記録済み（ステータスあり）・手動編集済みの予定は残し、
 * 今日以降の未着手の自動生成分だけを置き換える。
 */
export function mergeRegeneratedPlan(existing, generated, today) {
  // サッカーのために自動で移した予定（moved）は、ユーザーの編集ではないので作り直す（あとで組み替え直す）
  const keep = existing.filter((s) => s.date < today || s.status || (s.edited && !s.moved) || !s.generated);
  // 残す予定の日付に加え、サッカーなどで移動した予定の「元の日付」にも新しい予定を入れない
  const keptDates = new Set(keep.filter((s) => s.date >= today).flatMap((s) => [s.date, s.moved?.from].filter(Boolean)));
  const fresh = generated.filter((s) => s.date >= today && !keptDates.has(s.date));
  return [...keep, ...fresh].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function sessionsOn(sessions, date) {
  return sessions.filter((s) => s.date === date);
}

/** セッションに実際に適用される内容（調整が適用されていればそちら） */
export function effectiveSession(s) {
  if (!s) return null;
  return s.adjustment?.applied ? { ...s, ...s.adjustment.to } : s;
}

/**
 * 予定と実績の照合でステータスを求める。
 * 明示的なステータス（完了/中止など）を優先し、なければ同日のラン記録から推定する。
 * 返り値: 'done' | 'partial' | 'skipped' | 'missed' | 'planned' | 'rest'
 */
export function sessionStatus(session, runsOnDate, today) {
  const s = effectiveSession(session);
  if (session.status === 'skipped') return 'skipped';
  if (session.status === 'done') return 'done';
  if (s.type === 'rest') return 'rest';
  if (s.type === 'soccer') return session.date < today ? 'done' : 'planned';
  const km = runsOnDate.reduce((a, r) => a + (r.distanceKm || 0), 0);
  if (km > 0) return km >= s.distanceKm * 0.8 ? 'done' : 'partial';
  if (session.date < today) return session.optional ? 'rest' : 'missed';
  return 'planned';
}

export const STATUS_LABELS = Object.freeze({
  done: { label: '完了', icon: 'done' },
  partial: { label: '一部', icon: 'partial' },
  skipped: { label: '中止', icon: 'pause' },
  missed: { label: '未実施', icon: 'missed' },
  planned: { label: '予定', icon: '' },
  rest: { label: '休養', icon: '' },
});

/** 週の予定と実績の比較 */
export function weekPlanSummary(sessions, runs, anyDate, today) {
  const from = weekStart(anyDate);
  const to = addDays(from, 6);
  const ss = sessions.filter((s) => s.date >= from && s.date <= to);
  const rs = runs.filter((r) => r.date >= from && r.date <= to);
  const core = ss.map(effectiveSession).filter((s) => !s.optional && s.type !== 'rest' && s.type !== 'soccer');
  const targetKm = round1(core.reduce((a, s) => a + (s.distanceKm || 0), 0));
  const actualKm = round1(rs.reduce((a, r) => a + (r.distanceKm || 0), 0));
  const statuses = ss.map((s) => sessionStatus(s, rs.filter((r) => r.date === s.date), today));
  return {
    from, to, targetKm, actualKm,
    plannedRuns: core.length,
    optionalRuns: ss.filter((s) => s.optional).length,
    actualRuns: rs.length,
    pct: targetKm > 0 ? Math.round((actualKm / targetKm) * 100) : null,
    done: statuses.filter((x) => x === 'done').length,
    skipped: statuses.filter((x) => x === 'skipped' || x === 'missed').length,
  };
}

export function typeLabel(type) {
  return PLAN_TYPES[type]?.label ?? type;
}

// ---------------- 週ごとの距離を、実際に走った量に合わせる ----------------
export const START_WEEK_KM = 18; // 走り始め（記録が少ない）ときの週の上限
const MIN_KM = { easy: 3, recovery: 3, long: 6, threshold: 5, interval: 5, other: 3 };
const half = (v) => Math.round(v * 2) / 2;

/**
 * その週に走ってよい距離の上限。前の週の実績と、直近3週の平均の大きいほうの 1.2 倍。
 * 急に距離を増やすと故障しやすいため（目安は前週比 +10〜20%）。
 */
export function weeklyVolumeCap(runs, ws, { lighter = false, factor = 1.2, maxStepKm = Infinity } = {}) {
  const sum = (from, to) => runs.filter((r) => r.date >= from && r.date <= to).reduce((a, r) => a + (r.distanceKm || 0), 0);
  const prev = sum(addDays(ws, -7), addDays(ws, -1));
  const avg3 = sum(addDays(ws, -21), addDays(ws, -1)) / 3;
  const base = Math.max(prev, avg3);
  let cap = Math.max(START_WEEK_KM, Math.round(Math.min(base * factor, base + maxStepKm)));
  // 回復週・調整期は、前の週の実績より軽く（8割まで）
  if (lighter && prev > 0) cap = Math.min(cap, Math.max(START_WEEK_KM, Math.round(prev * 0.8)));
  return { cap, prev: Math.round(prev * 10) / 10, base: Math.round(base * 10) / 10 };
}

/**
 * 週 ws の予定の距離を上限 cap に収める（自動生成・未編集・未着手の予定だけ）。
 * 全体を同じ割合で縮め、短くなりすぎないよう種類ごとの下限を守る。上限を下回るときは何もしない。
 * タイムトライアル・大会・サッカーは変えない。距離を減らす週は任意のランを外す。
 */
export function fitWeekToCap(sessions, ws, cap, today = null, { keepTypes = [] } = {}) {
  const we = addDays(ws, 6);
  // 今日より前の予定は、もう走った（または過ぎた）ので変えない
  const past = (s) => today != null && s.date < today;
  const inWeek = sessions.filter((s) => s.date >= ws && s.date <= we);
  const core = inWeek.filter((s) => !s.optional && !['rest', 'soccer'].includes(s.type)).reduce((a, s) => a + (s.distanceKm || 0), 0);
  if (core <= cap) return { sessions, changed: 0, core, cap };
  // サッカーのために自動で移した予定（moved）は、ユーザーの編集ではないので縮めてよい
  const userEdited = (s) => s.edited && !s.moved;
  const fixedTypes = ['race', 'rest', 'soccer', ...keepTypes]; // keepTypes: 自分で決めた距離（ロング走など）は縮めない
  const fixed = inWeek.filter((s) => !s.optional && (fixedTypes.includes(s.type) || s.status || userEdited(s) || !s.generated || past(s))).reduce((a, s) => a + (s.distanceKm || 0), 0);
  const scalable = core - fixed;
  const factor = scalable > 0 ? Math.max(0.3, (cap - fixed) / scalable) : 1;
  let changed = 0;
  const out = [];
  for (const s of sessions) {
    if (s.date < ws || s.date > we) { out.push(s); continue; }
    const editable = s.generated && !userEdited(s) && !s.status && !past(s) && !fixedTypes.includes(s.type);
    if (!editable) { out.push(s); continue; }
    if (s.optional) { changed++; continue; } // 増やしている途中の週は任意のランなし
    const km = Math.max(MIN_KM[s.type] ?? 3, half(s.distanceKm * factor));
    if (km < s.distanceKm) { out.push({ ...s, distanceKm: km, scaledFrom: s.distanceKm }); changed++; } else out.push(s);
  }
  return { sessions: out, changed, core, cap };
}
