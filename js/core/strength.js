// 自宅筋トレ（ランニング・サッカー向け）の定義と集計（純粋関数）
import { addDays, weekStart } from './date.js';

export const STRENGTH_CATEGORIES = Object.freeze({
  lower: '下半身',
  hip: 'お尻・股関節',
  hamstring: 'ハムストリングス',
  core: '体幹',
  upper: '上半身',
});

// unit: reps（回）/ sec（秒）/ equip: 道具が必要な種目（メニューには入れない。ヨガマットだけでできる種目で組む）
export const EXERCISES = Object.freeze([
  { id: 'squat', name: 'スクワット', category: 'lower', unit: 'reps' },
  { id: 'bulgarian', name: 'ブルガリアンスクワット', category: 'lower', unit: 'reps', equip: '椅子・ソファ' },
  { id: 'splitsquat', name: 'スプリットスクワット', category: 'lower', unit: 'reps' },
  { id: 'lunge', name: 'ランジ', category: 'lower', unit: 'reps' },
  { id: 'stepup', name: 'ステップアップ', category: 'lower', unit: 'reps', equip: '段差・台' },
  { id: 'calf', name: 'カーフレイズ', category: 'lower', unit: 'reps' },
  { id: 'hipbridge', name: 'ヒップリフト', category: 'hip', unit: 'reps' },
  { id: 'slhipbridge', name: '片脚ヒップリフト', category: 'hip', unit: 'reps' },
  { id: 'clamshell', name: 'クラムシェル', category: 'hip', unit: 'reps' },
  { id: 'monsterwalk', name: 'モンスターウォーク', category: 'hip', unit: 'reps' },
  { id: 'copenhagen', name: 'コペンハーゲンプランク', category: 'hip', unit: 'sec', equip: '椅子・ソファ' },
  { id: 'adductor', name: '内もも上げ（横向き）', category: 'hip', unit: 'reps' },
  { id: 'nordic', name: 'ノルディックハムストリング', category: 'hamstring', unit: 'reps', equip: '足を固定するソファ・ベッド' },
  { id: 'slrdl', name: '片脚ルーマニアンデッドリフト', category: 'hamstring', unit: 'reps' },
  { id: 'legcurl', name: 'スライディングレッグカール', category: 'hamstring', unit: 'reps', equip: 'すべる床とタオル' },
  { id: 'plank', name: 'プランク', category: 'core', unit: 'sec' },
  { id: 'sideplank', name: 'サイドプランク', category: 'core', unit: 'sec' },
  { id: 'deadbug', name: 'デッドバグ', category: 'core', unit: 'reps' },
  { id: 'birddog', name: 'バードドッグ', category: 'core', unit: 'reps' },
  { id: 'mountainclimber', name: 'マウンテンクライマー', category: 'core', unit: 'sec' },
  { id: 'pushup', name: 'プッシュアップ', category: 'upper', unit: 'reps' },
  { id: 'invrow', name: '斜め懸垂（インバーテッドロウ）', category: 'upper', unit: 'reps', equip: '丈夫なテーブル' },
  { id: 'pronerow', name: 'うつ伏せ腕引き（プローンロウ）', category: 'upper', unit: 'reps' },
  { id: 'pikepushup', name: 'パイクプッシュアップ', category: 'upper', unit: 'reps' },
]);

/** 左右それぞれ行う種目 */
export const UNILATERAL = Object.freeze(new Set(['bulgarian', 'splitsquat', 'lunge', 'stepup', 'slhipbridge', 'slrdl', 'clamshell', 'copenhagen', 'adductor', 'sideplank']));

/** ヨガマットだけでできる種目 */
export const MAT_ONLY = (id) => !EXERCISE_BY_ID[id]?.equip;

export const EXERCISE_BY_ID = Object.freeze(Object.fromEntries(EXERCISES.map((e) => [e.id, e])));

// よく使う組み合わせ（ワンタップで入力）。ヨガマットだけでできる種目で
export const TEMPLATES = Object.freeze([
  { id: 'runner', name: 'ランナー基本', items: [['squat', 3, 15], ['hipbridge', 3, 15], ['calf', 3, 20], ['slrdl', 3, 8], ['plank', 3, 45]] },
  { id: 'hip', name: 'お尻・股関節', items: [['slhipbridge', 3, 12], ['clamshell', 3, 15], ['monsterwalk', 3, 15], ['adductor', 3, 15]] },
  { id: 'soccer', name: 'サッカー強化', items: [['splitsquat', 3, 10], ['slrdl', 3, 10], ['slhipbridge', 3, 12], ['adductor', 3, 15], ['sideplank', 3, 30]] },
  { id: 'core', name: '体幹・上半身', items: [['plank', 3, 45], ['sideplank', 3, 30], ['deadbug', 3, 12], ['pushup', 3, 15], ['pronerow', 3, 12]] },
].map((t) => ({ ...t, items: t.items.map(([id, sets, reps]) => ({ exerciseId: id, name: EXERCISE_BY_ID[id].name, category: EXERCISE_BY_ID[id].category, unit: EXERCISE_BY_ID[id].unit, sets, reps })) })));

export const WEEKLY_STRENGTH_TARGET = 2;

/** 週（月曜始まり）の回数・セット数・部位 */
export function strengthWeekSummary(sessions, anyDate) {
  const from = weekStart(anyDate);
  const to = addDays(from, 6);
  const ss = sessions.filter((s) => s.date >= from && s.date <= to);
  const cats = new Set(ss.flatMap((s) => s.items.map((i) => i.category)));
  return { from, to, count: ss.length, sets: ss.reduce((a, s) => a + s.items.reduce((b, i) => b + (i.sets || 0), 0), 0), categories: [...cats] };
}

/** 部位ごとの最終実施日（days 日以内） */
export function categoryLastDone(sessions, today, days = 14) {
  const from = addDays(today, -(days - 1));
  const last = Object.fromEntries(Object.keys(STRENGTH_CATEGORIES).map((k) => [k, null]));
  for (const s of sessions) {
    if (s.date < from || s.date > today) continue;
    for (const i of s.items) if (!last[i.category] || last[i.category] < s.date) last[i.category] = s.date;
  }
  return last;
}

/** 筋トレについての提案 */
export function strengthAdvice(sessions, today, target = WEEKLY_STRENGTH_TARGET) {
  const out = [];
  const week = strengthWeekSummary(sessions, today);
  if (target > 0 && week.count < target) out.push({ tone: 'muted', text: `今週の筋トレ ${week.count}/${target}回。予定の日に20〜30分で十分です。` });
  const last = categoryLastDone(sessions, today);
  const missing = ['hamstring', 'hip'].filter((c) => !last[c]).map((c) => STRENGTH_CATEGORIES[c]);
  if (missing.length && sessions.length) out.push({ tone: 'warn', text: `${missing.join('・')}を2週間やっていません。肉離れ・膝や股関節の痛みの予防に効果的です。` });
  return out;
}

/** 前回の内容（「前回と同じ」用） */
export function lastSession(sessions, beforeOrOn) {
  return [...sessions].filter((s) => s.date <= beforeOrOn).sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;
}
