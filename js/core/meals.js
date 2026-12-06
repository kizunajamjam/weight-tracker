// 食事・栄養の計算ロジック（純粋関数）
import { addDays } from './date.js';

export const MEAL_SLOTS = Object.freeze({ breakfast: '朝食', lunch: '昼食', dinner: '夕食', snack: '間食' });

/** 作り置きの弁当など、先の日の食事を何日先まで入れておけるか */
export const MEAL_AHEAD_DAYS = 7;

export const NUTRIENTS = Object.freeze([
  { key: 'kcal', label: 'カロリー', unit: 'kcal', digits: 0 },
  { key: 'protein', label: 'タンパク質', unit: 'g', digits: 1 },
  { key: 'fat', label: '脂質', unit: 'g', digits: 1 },
  { key: 'carbs', label: '炭水化物', unit: 'g', digits: 1 },
  { key: 'salt', label: '食塩相当量', unit: 'g', digits: 1 },
]);

/**
 * よく食べるメニューの初期登録（目安値。日本食品標準成分表をもとにした概算）。
 * 商品や量によって違うため、ユーザーが編集・削除できる。
 */
export const DEFAULT_PRESETS = Object.freeze([
  { key: 'soy', name: 'ソイプロテイン', amount: '20g', kcal: 76, protein: 15.6, fat: 0.8, carbs: 1.2, salt: 0.3, slots: ['breakfast', 'dinner'] },
  { key: 'rice', name: 'ごはん', amount: '150g', kcal: 234, protein: 3.8, fat: 0.5, carbs: 55.7, salt: 0 },
  { key: 'chicken', name: '鶏むね肉（皮なし）', amount: '100g', kcal: 105, protein: 23.3, fat: 1.9, carbs: 0.1, salt: 0.1 },
  { key: 'egg', name: '卵', amount: '1個', kcal: 71, protein: 6.1, fat: 5.1, carbs: 0.2, salt: 0.2 },
  { key: 'natto', name: '納豆', amount: '1パック', kcal: 76, protein: 6.6, fat: 4.0, carbs: 4.8, salt: 0 },
  { key: 'banana', name: 'バナナ', amount: '1本', kcal: 93, protein: 1.1, fat: 0.2, carbs: 22.5, salt: 0 },
  { key: 'oatmeal', name: 'オートミール', amount: '30g', kcal: 105, protein: 4.1, fat: 1.7, carbs: 20.7, salt: 0 },
  { key: 'milk', name: '牛乳', amount: '200ml', kcal: 126, protein: 6.8, fat: 7.8, carbs: 9.9, salt: 0.2 },
]);

const r1 = (v) => Math.round(v * 10) / 10;

/**
 * 推定の食事（AI・手入力。登録メニューから入れたもの以外）の見積もりを、悲観的にする倍率。
 * 推定はぶれるので、気をつけたいもの（食塩・脂質・カロリー）は多めに、
 * 足りているか確かめたいもの（タンパク質・炭水化物）は少なめに数える
 */
export const CONSERVATIVE = Object.freeze({ kcal: 1.1, protein: 0.9, fat: 1.1, carbs: 0.95, salt: 1.2 });

/** 合計に使う値（推定の食事は悲観的に）。登録メニューの値はそのまま */
export function countedNutrients(meal, conservative = true) {
  if (!conservative || meal.presetId) return meal;
  const out = { ...meal, adjusted: true };
  for (const n of NUTRIENTS) {
    const v = (Number(meal[n.key]) || 0) * CONSERVATIVE[n.key];
    out[n.key] = n.digits === 0 ? Math.round(v) : r1(v);
  }
  return out;
}

export function emptyTotals() {
  return { kcal: 0, protein: 0, fat: 0, carbs: 0, salt: 0 };
}

/** 栄養素の合計（kcal は整数、他は小数1桁） */
export function sumNutrients(items) {
  const t = emptyTotals();
  for (const m of items) for (const n of NUTRIENTS) t[n.key] += Number(m[n.key]) || 0;
  for (const n of NUTRIENTS) t[n.key] = n.digits === 0 ? Math.round(t[n.key]) : r1(t[n.key]);
  return t;
}

export function mealsOn(meals, date) {
  return meals.filter((m) => m.date === date);
}

export function mealsBySlot(meals, date) {
  const out = Object.fromEntries(Object.keys(MEAL_SLOTS).map((k) => [k, []]));
  for (const m of mealsOn(meals, date)) (out[m.slot] ??= []).push(m);
  return out;
}

/** プリセットを倍率つきで食事データに変換 */
export function scaleNutrients(src, factor = 1) {
  const out = {};
  for (const n of NUTRIENTS) out[n.key] = n.digits === 0 ? Math.round((Number(src[n.key]) || 0) * factor) : r1((Number(src[n.key]) || 0) * factor);
  return out;
}

export function amountLabel(amount, factor) {
  if (!factor || factor === 1) return amount || '';
  return `${amount ? `${amount} ` : ''}×${factor}`;
}

/** よく使う順（同数なら名前順） */
export function sortPresets(presets) {
  return [...presets].sort((a, b) => (b.uses || 0) - (a.uses || 0) || a.name.localeCompare(b.name, 'ja'));
}

export const INTAKE_STATUS = Object.freeze({
  ok: { label: '適正', tone: 'good' },
  low: { label: '不足', tone: 'warn' },
  high: { label: '過剰', tone: 'danger' },
  pending: { label: 'あと', tone: 'muted' },
});

/**
 * 目標と実績の比較。
 * - タンパク質・炭水化物は「下限」として不足を重視（走力・筋量の維持）
 * - 脂質・食塩は「上限」として過剰を重視
 * - カロリーは ±10〜15% を適正とする
 * complete=false（その日がまだ終わっていない）の場合、不足は「あと◯g」と表示する。
 */
export function evaluateIntake(totals, targets, { complete = false } = {}) {
  const t = { kcal: targets.kcal, protein: targets.protein, fat: targets.fat, carbs: targets.carbs, salt: targets.saltMaxG };
  const res = {};
  const round = (n, v) => (n.digits === 0 ? Math.round(v) : r1(v));
  for (const n of NUTRIENTS) {
    const actual = totals[n.key];
    const target = t[n.key];
    // レンジ（なければ従来の割合で作る）
    const FALLBACK = { kcal: [0.85, 1.12], protein: [0.9, 1.5], fat: [0, 1.15], carbs: [0.85, 1.35], salt: [0, 1] };
    const [min, max] = targets.ranges?.[n.key] ?? FALLBACK[n.key].map((f) => target * f);
    const pct = target > 0 ? Math.round((actual / target) * 100) : null;
    let status = 'ok';
    if (actual < min) status = 'low';
    // タンパク質は多めでも問題ないので「過剰」にしない
    else if (actual > max && n.key !== 'protein') status = 'high';
    if (status === 'low' && !complete) status = 'pending';
    res[n.key] = {
      ...n, actual, target, min: round(n, min), max: round(n, max), pct, status,
      remaining: round(n, min - actual),      // 下限まであと
      toMax: round(n, max - actual),          // 上限まであと
      over: round(n, actual - max),           // 上限を超えた量
    };
  }
  return res;
}

/** 評価から、何をどうすればよいかの短いアドバイスを作る */
export function intakeAdvice(ev, dayType, { complete = false } = {}) {
  const out = [];
  if (ev.protein.status === 'low') out.push({ tone: 'warn', text: `タンパク質が目安（${ev.protein.min}〜${ev.protein.max}g）より ${ev.protein.remaining}g 少なめでした。ソイプロテインや鶏むね肉・卵・納豆などで補いましょう。` });
  if (ev.carbs.status === 'low') out.push({ tone: 'warn', text: `炭水化物が目安（${ev.carbs.min}〜${ev.carbs.max}g）より ${ev.carbs.remaining}g 少なめでした。${dayType === 'rest' ? '' : '練習日は特に、'}不足すると疲労回復と走力が落ちます。ごはん・バナナ・オートミールなどを追加しましょう。` });
  if (ev.kcal.status === 'low') out.push({ tone: 'warn', text: `カロリーが目安（${ev.kcal.min.toLocaleString()}〜${ev.kcal.max.toLocaleString()}kcal）より少なめです。減らしすぎは筋量低下・怪我の原因になります。` });
  if (ev.fat.status === 'high') out.push({ tone: 'danger', text: `脂質が目安の上限（${ev.fat.max}g）より ${ev.fat.over}g 多めです。揚げ物・脂身・ドレッシングを控えると減らしやすくなります。` });
  if (ev.fat.status === 'low') out.push({ tone: 'warn', text: `脂質が目安（${ev.fat.min}〜${ev.fat.max}g）より ${ev.fat.remaining}g 少なめでした。少なすぎるとホルモンや体調に響きます。卵・魚・ナッツ・オリーブオイルなどで少し足しましょう。` });
  if (ev.salt.status === 'high') out.push({ tone: 'danger', text: `食塩が上限（${ev.salt.max}g）より ${ev.salt.over}g 多めです。汁物・麺類のスープ・加工食品に注意しましょう。` });
  if (ev.kcal.status === 'high') out.push({ tone: 'danger', text: `カロリーが目安の上限（${ev.kcal.max.toLocaleString()}kcal）を ${ev.kcal.over}kcal 超えています。間食や脂質の多い食品を見直しましょう。` });
  if (!out.length && complete) out.push({ tone: 'good', text: '目標どおりの食事ができました。' });
  return out;
}

/** 期間内の日ごとの合計（記録がある日のみ） */
export function dailyTotals(meals, from, to) {
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const ms = mealsOn(meals, d);
    if (ms.length) days.push({ date: d, ...sumNutrients(ms), count: ms.length });
  }
  return days;
}

/** 記録がある日の平均 */
export function averageTotals(days) {
  if (!days.length) return null;
  const s = sumNutrients(days);
  for (const n of NUTRIENTS) s[n.key] = n.digits === 0 ? Math.round(s[n.key] / days.length) : r1(s[n.key] / days.length);
  return { ...s, days: days.length };
}
