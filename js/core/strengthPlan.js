// 時期に合わせた筋トレの予定（純粋関数）
//
// 方針（ランナー・サッカー向けの自宅筋トレ）:
// - 基礎期: フォームを覚えながら回数多め（脚・お尻 ＋ 股関節・体幹）
// - 強化期: 片脚種目で強く（ブルガリアン・片脚RDL・ノルディック）。故障予防の効果が大きい時期
// - 回復週・特異期: 量を減らして維持
// - 調整期: 軽く1回だけ。大会週はなし（ストレッチのみ）
// - 脚の筋トレ（A）は「ポイント練習の日の後」に入れて、楽な日を楽なまま保つ。
//   ポイント練習・ロング走・試合の前日には脚の筋トレを入れない
// - 軽い筋トレ（B: 股関節・体幹）は休養日に
// - 減量のための全身サーキット（C）を週1回（大会の3週前まで）。脚はAで鍛えるので、上半身・体幹が中心で脚は軽め。
//   筋肉を落とさずに脂肪を減らし、消費カロリーも増やす。休養日かジョグの日に
// 予定はその週の練習予定から毎回計算する（保存しない）。

import { addDays, weekStart } from './date.js';
import { phaseFor, effectiveSession } from './plan.js';
import { EXERCISE_BY_ID } from './strength.js';

const items = (list) => list.map(([id, sets, reps]) => {
  const e = EXERCISE_BY_ID[id];
  return { exerciseId: id, name: e.name, category: e.category, unit: e.unit, sets, reps };
});

/**
 * 進め方。
 * - sets: 1種目ずつ、決めたセット数を終えてから次の種目へ（上から順に。難しい・脚に負担の大きい種目を元気なうちに、体幹は最後）
 * - circuit: 上から順に1回ずつ休まず続けて1周。1分休んで、セット数＝周回数だけくり返す
 */
export const FORMATS = Object.freeze({
  sets: { label: '上から順に1種目ずつ', rest: 'セットの間は、脚・お尻の種目は60〜90秒、体幹・股関節の種目は30〜45秒休む。全部のセットを終えてから次の種目へ' },
  circuit: { label: 'サーキット（上から順に1周）', rest: '種目の間は休まず（息を整える10秒まで）。1周したら1分休み、セット数の分だけ周回する' },
});

// どのメニューも、ヨガマットだけでできる種目（椅子・机・段差などはいらない）
const MENUS = {
  baseA: { key: 'baseA', format: 'sets', title: '筋トレA（脚・お尻）', minutes: 30, note: 'スプリットスクワットと片脚RDLは、初めての週は2セットでOK。翌日に強い筋肉痛が出ない範囲で', items: items([['splitsquat', 3, 8], ['slrdl', 3, 6], ['hipbridge', 3, 15], ['calf', 3, 20], ['plank', 2, 40]]) },
  baseB: { key: 'baseB', format: 'sets', title: '筋トレB（股関節・体幹）', minutes: 15, note: '膝・股関節の痛みの予防に', items: items([['clamshell', 2, 15], ['monsterwalk', 2, 15], ['sideplank', 2, 30], ['deadbug', 2, 10]]) },
  buildA: { key: 'buildA', format: 'sets', title: '筋トレA（片脚で強く）', minutes: 30, note: '片脚ずつ。ゆっくり下ろす。カーフは片脚で', items: items([['splitsquat', 3, 8], ['slrdl', 3, 8], ['slhipbridge', 2, 10], ['calf', 3, 15], ['adductor', 2, 12]]) },
  buildB: { key: 'buildB', format: 'sets', title: '筋トレB（体幹・上半身）', minutes: 20, note: '後半に腕振りとフォームが崩れないように', items: items([['pushup', 3, 12], ['birddog', 2, 10], ['plank', 3, 45], ['sideplank', 3, 30]]) },
  easyA: { key: 'easyA', format: 'sets', title: '筋トレA（軽め）', minutes: 20, note: '回復週なので2セットまで', items: items([['splitsquat', 2, 10], ['slrdl', 2, 8], ['calf', 2, 15], ['adductor', 2, 12]]) },
  peakA: { key: 'peakA', format: 'sets', title: '筋トレA（維持）', minutes: 20, note: '量は減らして強さを保つ。疲れていれば省略してOK', items: items([['splitsquat', 2, 10], ['slrdl', 2, 8], ['calf', 2, 15], ['sideplank', 2, 30]]) },
  peakB: { key: 'peakB', format: 'sets', title: '筋トレB（体幹）', minutes: 10, note: '軽く', items: items([['plank', 2, 40], ['deadbug', 2, 10]]) },
  circuitC: { key: 'circuitC', format: 'circuit', title: '筋トレC（減量サーキット）', minutes: 25, note: '息が上がるテンポで。脚は軽めなので、翌日のランに疲れを残しにくい', items: items([['squat', 3, 15], ['pushup', 3, 12], ['pronerow', 3, 12], ['lunge', 3, 10], ['pikepushup', 3, 8], ['mountainclimber', 3, 30]]) },
  circuitLight: { key: 'circuitLight', format: 'circuit', title: '筋トレC（減量サーキット・軽め）', minutes: 15, note: '疲れを残さないよう2周まで', items: items([['squat', 2, 12], ['pushup', 2, 10], ['pronerow', 2, 10], ['mountainclimber', 2, 30]]) },
  // 筋トレだけの日（ランのない休養日）の強化版（＋）。時間は増やさず、きつさを上げる:
  //   A＋: 回数を増やし（スプリットスクワット・片脚RDL のセット数は同じ）、休憩を短く。最後にマウンテンクライマーで息を上げる
  //   B＋・C＋: 45秒運動・15秒休憩のサーキット（息が上がる。消費カロリーも多い）
  baseAPlus: { key: 'baseAPlus', format: 'sets', title: '筋トレA＋（脚・お尻／休憩短め）', minutes: 30, note: '走らない日なので強め。休憩を短くして回数を増やす。時間は通常と同じくらい', rest: { legs: 45, other: 20, next: 30 }, items: items([['splitsquat', 3, 10], ['slrdl', 3, 8], ['slhipbridge', 3, 10], ['calf', 3, 20], ['mountainclimber', 3, 30]]) },
  buildAPlus: { key: 'buildAPlus', format: 'sets', title: '筋トレA＋（片脚で強く／休憩短め）', minutes: 30, note: '走らない日なので強め。休憩を短くして回数を増やす。時間は通常と同じくらい', rest: { legs: 45, other: 20, next: 30 }, items: items([['splitsquat', 3, 10], ['slrdl', 3, 10], ['slhipbridge', 2, 12], ['calf', 3, 20], ['adductor', 2, 12]]) },
  baseBPlus: { key: 'baseBPlus', format: 'circuit', interval: '45-15', title: '筋トレB＋（股関節・上半身サーキット）', minutes: 22, note: '走らない日なので強め。45秒運動・15秒休憩で休まず回す', items: items([['slhipbridge', 3, 12], ['pushup', 3, 12], ['pronerow', 3, 12], ['adductor', 3, 12], ['mountainclimber', 3, 30]]) },
  buildBPlus: { key: 'buildBPlus', format: 'circuit', interval: '45-15', title: '筋トレB＋（体幹・上半身サーキット）', minutes: 25, note: '走らない日なので強め。45秒運動・15秒休憩で休まず回す', items: items([['slhipbridge', 3, 12], ['pushup', 3, 15], ['pronerow', 3, 12], ['pikepushup', 3, 8], ['adductor', 3, 12], ['mountainclimber', 3, 30]]) },
  peakBPlus: { key: 'peakBPlus', format: 'circuit', interval: '40-20', title: '筋トレB＋（体幹・上半身サーキット）', minutes: 10, note: '走らない日なので少し強め。大会が近いので2周まで', items: items([['pushup', 2, 12], ['pronerow', 2, 12], ['plank', 2, 40], ['mountainclimber', 2, 30]]) },
  circuitCPlus: { key: 'circuitCPlus', format: 'circuit', interval: '45-15', title: '筋トレC＋（減量サーキット・きつめ）', minutes: 22, note: '走らない日なので45秒運動・15秒休憩。時間は同じで、きつさを上げる', items: items([['squat', 3, 15], ['pushup', 3, 12], ['pronerow', 3, 12], ['lunge', 3, 10], ['pikepushup', 3, 8], ['mountainclimber', 3, 30]]) },
  taperA: { key: 'taperA', format: 'sets', title: '筋トレ（ごく軽め）', minutes: 10, note: '筋肉痛が出ない軽さで', items: items([['hipbridge', 2, 12], ['calf', 2, 15], ['plank', 2, 30]]) },
};

/**
 * slot: 週の中の役割（A: 脚 / B: 股関節・体幹 / C: 減量サーキット）。plus: 筋トレだけの日の強化版
 * rest: セット間の休憩（秒）の上書き { legs, other, next } / interval: ガイドの標準のインターバル（INTERVAL_PRESETS の key）
 */
const BASE_MENUS = Object.fromEntries(Object.entries(MENUS).map(([k, m]) => [k, Object.freeze({
  ...m, slot: k.startsWith('circuit') ? 'C' : /B(Plus)?$/.test(k) ? 'B' : 'A', plus: k.endsWith('Plus'),
})]));

// ---- 足をかばう日（足裏・足首・すね・ふくらはぎ・アキレス腱の痛み）のメニュー ----
// 立つ種目・つま先で支える種目を、寝て（膝をついて）できる種目に替える
const FOOT_ALT = {
  splitsquat: ['slhipbridge', 'hipbridge'], squat: ['hipbridge', 'slhipbridge'], bulgarian: ['slhipbridge', 'hipbridge'], stepup: ['slhipbridge', 'hipbridge'],
  lunge: ['adductor', 'clamshell', 'hipbridge'], slrdl: ['hipbridge', 'slhipbridge', 'clamshell'],
  calf: ['clamshell', 'adductor', 'deadbug'], monsterwalk: ['clamshell', 'adductor'], copenhagen: ['adductor', 'clamshell'],
  mountainclimber: ['deadbug', 'birddog'], pikepushup: ['birddog', 'pronerow', 'deadbug'],
};
const FOOT_ALT_REPS = { slhipbridge: 10, hipbridge: 15, clamshell: 15, adductor: 12, deadbug: 10, birddog: 10, pronerow: 12 };
// 種目はそのままで、膝をついてやる（つま先を立てると足の裏が伸ばされるため）
const FOOT_KNEE = new Set(['pushup', 'plank', 'sideplank']);
export const FOOT_PAIN_AREAS = Object.freeze(['foot', 'shin', 'calf', 'achilles']);

/** メニューを、足をかばう形にする（key は 元のkey + 'Foot'） */
function footSafeOf(m) {
  const used = new Set(m.items.map((i) => i.exerciseId).filter((id) => !FOOT_ALT[id]));
  const list = [];
  for (const it of m.items) {
    const alts = FOOT_ALT[it.exerciseId];
    if (!alts) { list.push(FOOT_KNEE.has(it.exerciseId) ? { ...it, name: `${it.name}（膝つき）` } : it); continue; }
    const alt = alts.find((id) => !used.has(id));
    if (!alt) continue; // 替えがない（もう入っている）なら外す
    used.add(alt);
    const e = EXERCISE_BY_ID[alt];
    list.push({ exerciseId: alt, name: e.name, category: e.category, unit: e.unit, sets: it.sets, reps: FOOT_ALT_REPS[alt] ?? it.reps });
  }
  return Object.freeze({
    ...m, key: `${m.key}Foot`, foot: true, items: list,
    title: `${m.title.replace(/（.*）$/, '')}（足をかばう）`,
    note: '足の痛みがある日用。立つ種目・つま先で支える種目を、寝てできる種目に替えています。プッシュアップ・プランクは膝をついて。痛みが出る種目は飛ばす',
  });
}

export const STRENGTH_MENUS = Object.freeze({
  ...BASE_MENUS,
  ...Object.fromEntries(Object.values(BASE_MENUS).map((m) => { const f = footSafeOf(m); return [f.key, f]; })),
});

/** 足をかばうメニュー（もう足をかばう形ならそのまま） */
export function footSafeMenu(menu) {
  return menu && !menu.foot ? STRENGTH_MENUS[`${menu.key}Foot`] ?? menu : menu;
}

const PHASE_MENUS = {
  基礎期: ['baseA', 'baseB', 'circuitC'],
  強化期: ['buildA', 'buildB', 'circuitC'],
  回復週: ['easyA', 'baseB', 'circuitLight'],
  特異期: ['peakA', 'peakB', 'circuitLight'],
  調整期: ['taperA'],
};

// 筋トレだけの日（休養日）に置いたときの強化版。回復週・調整期は強くしない
const REST_DAY_PLUS = { baseA: 'baseAPlus', buildA: 'buildAPlus', baseB: 'baseBPlus', buildB: 'buildBPlus', peakB: 'peakBPlus', circuitC: 'circuitCPlus' };

const HARD = new Set(['interval', 'threshold', 'long', 'race', 'soccer']);
const QUALITY = new Set(['interval', 'threshold']);

/**
 * その週の筋トレの予定。[{ date, menu }]
 * @param {Array} planSessions
 * @param {string} anyDate
 * @param {string} raceDate
 */
export function weekStrengthPlan(planSessions, anyDate, raceDate) {
  const ws = weekStart(anyDate);
  const phase = phaseFor(ws, raceDate);
  const keys = PHASE_MENUS[phase] ?? [];
  if (!keys.length) return [];
  const light = phase === '回復週' || phase === '調整期';
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const typesOn = (d) => planSessions.filter((s) => s.date === d && !s.optional && s.status !== 'skipped').map((s) => effectiveSession(s).type);
  const has = (d, set) => typesOn(d).some((t) => set.has(t));
  const isRest = (d) => !typesOn(d).some((t) => t !== 'rest');
  const beforeHard = (d) => has(addDays(d, 1), HARD);
  const afterSoccer = (d) => typesOn(addDays(d, -1)).includes('soccer');

  // A（脚）: ポイント練習の日 → 翌日がきつくない楽なジョグの日 → 翌日がきつくない休養日
  const okA = (d) => !beforeHard(d) && !afterSoccer(d) && !has(d, new Set(['long', 'race', 'soccer']));
  const aDay = days.find((d) => has(d, QUALITY) && okA(d))
    ?? days.find((d) => !isRest(d) && !has(d, HARD) && okA(d))
    ?? days.find((d) => isRest(d) && okA(d));
  const out = [];
  // 筋トレだけの日なら強化版（回復週は強くしない）
  const pick = (key, d) => STRENGTH_MENUS[(isRest(d) && !light && REST_DAY_PLUS[key]) || key];
  if (aDay) out.push({ date: aDay, menu: pick(keys[0], aDay) });
  // B（軽い）: A と連続しない休養日 → 楽なジョグの日。試合・大会の前日と当日は避ける
  if (keys[1]) {
    const far = (d) => !aDay || Math.abs((Date.parse(d) - Date.parse(aDay)) / 864e5) >= 2;
    const okB = (d) => far(d) && !has(d, new Set(['soccer', 'race', 'long'])) && !has(addDays(d, 1), new Set(['soccer', 'race']));
    const bDay = days.find((d) => isRest(d) && okB(d)) ?? days.find((d) => !has(d, HARD) && okB(d));
    if (bDay) out.push({ date: bDay, menu: pick(keys[1], bDay) });
  }
  // C（減量サーキット）: A・B と別の日。ロング走・試合・大会の日と、試合・大会の前日は避ける。休養日 → ジョグの日
  if (keys[2]) {
    const used = new Set(out.map((x) => x.date));
    const okC = (d) => !used.has(d) && !has(d, new Set(['long', 'race', 'soccer'])) && !typesOn(addDays(d, 1)).includes('soccer') && addDays(d, 1) !== raceDate;
    // 脚も少し使うので、なるべく翌日がきつい練習でない日（ロング走の翌日の休養日など）に
    // 週の後ろから探す（ロング走の翌日の休養日が第一候補。疲れを持ち越しにくい）
    const rev = [...days].reverse();
    const cDay = rev.find((d) => isRest(d) && okC(d) && !beforeHard(d)) ?? rev.find((d) => !has(d, HARD) && okC(d) && !beforeHard(d))
      ?? rev.find((d) => isRest(d) && okC(d)) ?? rev.find((d) => !has(d, HARD) && okC(d));
    if (cDay) out.push({ date: cDay, menu: pick(keys[2], cDay) });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** その日の筋トレの予定（なければ null） */
export function strengthPlanOn(planSessions, date, raceDate) {
  return weekStrengthPlan(planSessions, date, raceDate).find((x) => x.date === date)?.menu ?? null;
}

/** その週の筋トレの目標回数（予定の数） */
export function strengthTargetFor(planSessions, date, raceDate) {
  return weekStrengthPlan(planSessions, date, raceDate).length;
}

/**
 * 予定のメニューの、種目ごとの進み具合（セットごとに数える）。
 * 返り値: { items: [{ exerciseId, count, target, done }], done: 完了した種目の数 }
 * 記録に途中の印（partial）がない種目は、セット数にかかわらず完了とみなす（音声ガイドで2セットにした日など）
 */
export function menuProgress(menu, record) {
  const rec = new Map((record?.items ?? []).map((i) => [i.exerciseId, i]));
  const items = menu.items.map((it) => {
    const r = rec.get(it.exerciseId);
    const count = r ? r.sets : 0;
    return { exerciseId: it.exerciseId, count, target: it.sets, done: Boolean(r && !r.partial) };
  });
  return { items, done: items.filter((i) => i.done).length };
}

/**
 * 足（足裏・足首・すね・ふくらはぎ・アキレス腱）の痛みの記録が、今日か昨日にあるか。
 * 体調の記録（recovery）と、ランの記録の痛みを見る
 */
export function lowerLegPain(state, today) {
  const yest = addDays(today, -1);
  const hit = (x) => (x?.painLevel ?? 0) > 0 && FOOT_PAIN_AREAS.includes(x.painLocation);
  // 体調の記録は、今日の分があれば今日の分（「痛みなし」にすれば戻る）、なければ昨日の分を見る
  const todayLog = state.recovery?.[today];
  if (todayLog && todayLog.painLevel != null) return hit(todayLog) || (state.runs ?? []).some((r) => r.date === today && hit(r));
  const runs = (state.runs ?? []).filter((r) => r.date === today || r.date === yest);
  return hit(state.recovery?.[yest]) || runs.some(hit);
}

/**
 * 今日の筋トレ（足の痛みがあれば、足をかばう形に）。
 * 筋トレの予定がない日でも、足が痛くてランを休む日なら、その時期の B（股関節・体幹）を足をかばう形で出す
 * @returns {{ menu: object|null, footPain: boolean }}
 */
export function strengthToday(state, today) {
  const raceDate = state.settings.race.date;
  const planned = strengthPlanOn(state.planSessions, today, raceDate);
  if (!lowerLegPain(state, today)) return { menu: planned, footPain: false };
  if (planned) return { menu: footSafeMenu(planned), footPain: true };
  const runToday = state.planSessions.some((s) => s.date === today && !['rest', 'soccer', 'race'].includes(s.type) && s.status !== 'done');
  const keys = PHASE_MENUS[phaseFor(today, raceDate)] ?? [];
  const key = keys[1] ?? keys[0];
  if (!runToday || !key) return { menu: null, footPain: true };
  const light = ['回復週', '調整期'].includes(phaseFor(today, raceDate));
  return { menu: footSafeMenu(STRENGTH_MENUS[(!light && REST_DAY_PLUS[key]) || key]), footPain: true };
}
