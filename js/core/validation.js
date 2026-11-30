// 入力データのバリデーション（純粋関数）
// 戻り値: { ok: boolean, errors: { field: message }, value: 正規化済みデータ }
import { isValidDateStr } from './date.js';
import { RUN_TYPES, PLAN_TYPES, PAIN_LOCATIONS, SKIP_REASONS } from './config.js';

const num = (v) => (v === '' || v == null ? null : typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.')));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const int = (v) => { const n = num(v); return n == null ? null : n; };

function result(errors, value) {
  return { ok: Object.keys(errors).length === 0, errors, value };
}

// 既存アプリの入力範囲（20〜300kg）に合わせる
export const WEIGHT_MIN = 20;
export const WEIGHT_MAX = 300;

export function validateWeight({ date, weight }, { today } = {}) {
  const errors = {};
  if (!isValidDateStr(date)) errors.date = '日付が正しくありません';
  else if (today && date > today) errors.date = '未来の日付には記録できません';
  const w = num(weight);
  if (w == null) errors.weight = '体重を入力してください';
  else if (!isNum(w) || w < WEIGHT_MIN || w > WEIGHT_MAX) errors.weight = `${WEIGHT_MIN}〜${WEIGHT_MAX}kg の範囲で入力してください`;
  return result(errors, { date, weight: isNum(w) ? Math.round(w * 10) / 10 : null });
}

export function validateRun(input, { today } = {}) {
  const errors = {};
  const v = {
    date: input.date,
    type: input.type,
    distanceKm: num(input.distanceKm),
    durationSec: int(input.durationSec),
    avgHr: int(input.avgHr),
    maxHr: int(input.maxHr),
    rpe: int(input.rpe),
    fatigue: int(input.fatigue),
    painLevel: int(input.painLevel) ?? 0,
    painLocation: input.painLocation || null,
    note: (input.note ?? '').toString().trim(),
    planSessionId: input.planSessionId || null,
    source: input.source || 'manual',
    externalId: input.externalId || null,
  };
  if (!isValidDateStr(v.date)) errors.date = '日付が正しくありません';
  else if (today && v.date > today) errors.date = '未来の日付には記録できません';
  if (!RUN_TYPES[v.type]) errors.type = '種類を選択してください';
  if (v.distanceKm == null) errors.distanceKm = '距離を入力してください';
  else if (!isNum(v.distanceKm) || v.distanceKm <= 0 || v.distanceKm > 100) errors.distanceKm = '0〜100km の範囲で入力してください';
  if (v.durationSec == null) errors.durationSec = '時間を入力してください';
  else if (!isNum(v.durationSec) || v.durationSec < 60 || v.durationSec > 12 * 3600) errors.durationSec = '1分〜12時間の範囲で入力してください';
  if (!errors.distanceKm && !errors.durationSec) {
    const pace = v.durationSec / v.distanceKm;
    if (pace < 150) errors.durationSec = 'ペースが速すぎます（2:30/km 未満）。距離と時間を確認してください';
    else if (pace > 20 * 60) errors.durationSec = 'ペースが遅すぎます（20:00/km 超）。距離と時間を確認してください';
  }
  if (v.avgHr != null && (!Number.isInteger(v.avgHr) || v.avgHr < 40 || v.avgHr > 230)) errors.avgHr = '40〜230 の整数で入力してください';
  if (v.maxHr != null && (!Number.isInteger(v.maxHr) || v.maxHr < 40 || v.maxHr > 230)) errors.maxHr = '40〜230 の整数で入力してください';
  if (!errors.avgHr && !errors.maxHr && v.avgHr != null && v.maxHr != null && v.maxHr < v.avgHr) errors.maxHr = '最大心拍は平均心拍以上にしてください';
  if (v.rpe != null && (!Number.isInteger(v.rpe) || v.rpe < 1 || v.rpe > 10)) errors.rpe = '1〜10 で選択してください';
  if (v.fatigue != null && (!Number.isInteger(v.fatigue) || v.fatigue < 1 || v.fatigue > 5)) errors.fatigue = '1〜5 で選択してください';
  if (!Number.isInteger(v.painLevel) || v.painLevel < 0 || v.painLevel > 3) errors.painLevel = '0〜3 で選択してください';
  if (v.painLevel > 0 && v.painLocation && !PAIN_LOCATIONS[v.painLocation]) errors.painLocation = '部位を選択してください';
  if (v.painLevel === 0) v.painLocation = null;
  if (v.note.length > 500) errors.note = 'メモは500文字以内にしてください';
  if (isNum(v.distanceKm)) v.distanceKm = Math.round(v.distanceKm * 100) / 100;
  return result(errors, v);
}

export function validatePlanSession(input) {
  const errors = {};
  const v = {
    date: input.date,
    type: input.type,
    distanceKm: input.type === 'rest' ? 0 : num(input.distanceKm),
    title: (input.title ?? '').toString().trim(),
    detail: (input.detail ?? '').toString().trim(),
    optional: !!input.optional,
  };
  if (!isValidDateStr(v.date)) errors.date = '日付が正しくありません';
  if (!PLAN_TYPES[v.type]) errors.type = '種類を選択してください';
  if (v.type !== 'rest') {
    if (v.distanceKm == null) errors.distanceKm = '距離を入力してください';
    else if (!isNum(v.distanceKm) || v.distanceKm <= 0 || v.distanceKm > 60) errors.distanceKm = '0〜60km の範囲で入力してください';
  }
  if (v.title.length > 40) errors.title = '40文字以内にしてください';
  if (v.detail.length > 200) errors.detail = '200文字以内にしてください';
  if (!v.title) v.title = PLAN_TYPES[v.type]?.label ?? '';
  return result(errors, v);
}

export function validateSkip({ reason, note }) {
  const errors = {};
  if (!SKIP_REASONS[reason]) errors.reason = '理由を選択してください';
  const n = (note ?? '').toString().trim();
  if (n.length > 200) errors.note = '200文字以内にしてください';
  return result(errors, { reason, note: n });
}

export function validateMilestones(milestones) {
  const errors = {};
  if (!Array.isArray(milestones) || milestones.length < 2) {
    errors.milestones = '開始点と目標点の2つ以上が必要です';
    return result(errors, milestones);
  }
  const sorted = [...milestones].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i];
    if (!isValidDateStr(m.date)) { errors.milestones = '日付が正しくありません'; break; }
    const w = num(m.weight);
    if (!isNum(w) || w < WEIGHT_MIN || w > WEIGHT_MAX) { errors.milestones = '体重が正しくありません'; break; }
    if (i > 0 && sorted[i - 1].date === m.date) { errors.milestones = '同じ日付が重複しています'; break; }
  }
  return result(errors, sorted.map((m) => ({ date: m.date, weight: Math.round(num(m.weight) * 10) / 10 })));
}

// 身長・目標体重は既存の「目標設定」で管理するため、ここでは大会と栄養の設定のみ検証する
export function validateSettings({ raceDate, targetTimeSec, deficitKcal }) {
  const errors = {};
  if (!isValidDateStr(raceDate)) errors.raceDate = '日付が正しくありません';
  const t = num(targetTimeSec);
  if (!isNum(t) || t < 50 * 60 || t > 4 * 3600) errors.targetTimeSec = '50分〜4時間の範囲で入力してください';
  const d = num(deficitKcal);
  if (!isNum(d) || d < 0 || d > 1000) errors.deficitKcal = '0〜1000kcal の範囲で入力してください';
  return result(errors, { raceDate, targetTimeSec: t, deficitKcal: d });
}
