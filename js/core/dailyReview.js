// 1日の振り返りを AI（ChatGPT・Claude など）にしてもらう（純粋関数）
//
// 1. buildDailyReviewPrompt: その日のすべて（目標・体重・練習の予定と実績・筋トレ・ストレッチ・歩数・食事・体調・今週・明日の予定）を
//    まとめて、「総合点（100点満点）・項目ごとの点・よかった点・改善点・明日やること」を頼む文を作る
// 2. parseDailyReviewReply: AI の答え（説明文のあとに JSON）から、点数と改善点を読み取る

import { buildDashboard } from './summary.js';
import { sessionsOn, effectiveSession, weekPlanSummary } from './plan.js';
import { addDays, diffDays, formatMD } from './date.js';
import { RUN_TYPES, PLAN_TYPES } from './config.js';
import { MEAL_SLOTS } from './meals.js';
import { ROUTINES, stretchDay } from './stretch.js';
import { strengthPlanOn } from './strengthPlan.js';
import { extractJson } from './mealImport.js';

/** 項目ごとの点（AI に付けてもらう） */
export const REVIEW_AREAS = Object.freeze([
  { key: 'training', label: '練習' },
  { key: 'nutrition', label: '食事' },
  { key: 'recovery', label: '回復' },
  { key: 'weight', label: '体重' },
]);

const pace = (sec) => (sec ? `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}` : '-');
const range = (r, f = (v) => v) => (r ? `${f(r[0])}〜${f(r[1])}` : '-');
const hms = (sec) => {
  if (!sec) return '-';
  const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = Math.round(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const r1 = (v) => Math.round(v * 10) / 10;
const typeLabel = (t) => PLAN_TYPES[t]?.label ?? RUN_TYPES[t]?.label ?? t;

/** 減量計画の区切り（次の2つ） */
function milestoneText(ms, date) {
  if (!ms?.length) return '-';
  const next = ms.filter((m) => m.date > date).slice(0, 2);
  const start = ms[0];
  return [`${start.date} に ${start.weight}kg から`, ...next.map((m) => `${m.date} に ${m.weight}kg`)].join(' → ');
}

function sessionText(s, raceDate) {
  if (!s) return '休養日';
  const e = effectiveSession(s);
  if (e.type === 'rest') return '休養日';
  if (e.type === 'soccer') return `サッカー（${e.title ?? '試合'}）`;
  const st = s.status === 'skipped' ? '（中止）' : '';
  return `${e.title ?? typeLabel(e.type)}${e.distanceKm ? ` ${e.distanceKm}km` : ''}${st}`;
}

/**
 * AI に送る文
 * @param {object} state
 * @param {string} date 振り返る日
 */
export function buildDailyReviewPrompt(state, date) {
  const s = state.settings;
  const d = buildDashboard(state, date);
  const L = [];
  const add = (...x) => L.push(...x);

  // 目標
  const dtr = diffDays(date, s.race.date);
  add('【目標】',
    `- ハーフマラソン ${s.race.date}（あと${dtr}日・${d.race.phase ?? ''}）。目標タイム ${hms(s.race.targetTimeSec)}`,
    `- 減量: 目標体重 ${d.weight.target}kg。計画: ${milestoneText(s.weightPlan?.milestones, date)}`,
    '- 優先順位: 減量 > ランの記録 > サッカー > ケガの予防');

  // 体重
  const w = d.weight;
  add('', '【体重】',
    `- 今朝: ${w.todayWeight != null ? `${w.todayWeight}kg` : '未記録'} / 7日平均: ${w.avg7 ? `${r1(w.avg7.avg)}kg` : '-'} / 先週比: ${w.weekChange != null ? `${w.weekChange > 0 ? '+' : ''}${w.weekChange}kg` : '-'}`,
    `- 計画では今日 ${w.planned != null ? `${r1(w.planned)}kg` : '-'}（計画との差 ${w.vsPlan != null ? `${w.vsPlan > 0 ? '+' : ''}${w.vsPlan}kg` : '-'}）/ 最近の減り方 ${w.trend ? `${r1(w.trend.pctPerWeek)}%/週` : '-'}`);

  // 練習
  const tr = d.training;
  const hrEasy = d.tz?.hr?.easy;
  add('', '【練習】', `- 予定: ${sessionText(tr.session, s.race.date)}`);
  if (d.workout?.length) add(...d.workout.map((x) => `  - ${x.text}${x.pace ? `（${range(x.pace, pace)}/km${x.hr ? `・心拍${range(x.hr)}` : ''}）` : ''}`));
  if (tr.runsToday.length) {
    add(...tr.runsToday.map((r) => `- 実績: ${typeLabel(r.type)} ${r.distanceKm}km ${hms(r.durationSec)}（${pace(r.distanceKm ? r.durationSec / r.distanceKm : null)}/km）${r.avgHr ? ` 平均心拍${r.avgHr}` : ''}${r.maxHr ? ` 最大${r.maxHr}` : ''}${r.rpe ? ` きつさ${r.rpe}/10` : ''}${r.note ? `（${r.note}）` : ''}`));
  } else add('- 実績: ランなし');
  if (hrEasy) add(`- 心拍の目安: ジョグ ${range(hrEasy)}（ジョグはこれを超えないのが目標）`);
  if (d.tooHard?.length) add(`- 注意: 最近のジョグで心拍が目安より高い日あり（${d.tooHard.length}回）`);

  // 筋トレ
  const plan = strengthPlanOn(state.planSessions, date, s.race.date);
  const done = state.strength.filter((x) => x.date === date);
  add('', '【筋トレ】', `- 予定: ${plan ? `${plan.title}（約${plan.minutes}分）` : 'なし'}`);
  if (done.length) add(...done.map((x) => `- 実績: ${x.items.map((i) => `${i.name} ${i.sets}×${i.reps}${i.unit === 'sec' ? '秒' : ''}`).join('、')}`));
  else add('- 実績: なし');

  // ストレッチ・歩数
  const log = new Set(state.stretchLog?.[date] ?? []);
  const sd = stretchDay(state.stretchLog, date, tr.effective?.type ?? 'rest', { ranToday: tr.runsToday.length > 0 });
  add('', '【ストレッチ・活動】',
    `- ストレッチ: ${sd.ids.map((id) => `${ROUTINES[id].title}${log.has(id) ? '（済）' : '（未）'}`).join('、') || '-'}`,
    `- 歩数: ${d.steps.today?.steps != null ? `${d.steps.today.steps.toLocaleString()}歩` : '未取得'}（7日平均 ${d.steps.avg7 != null ? `${d.steps.avg7.toLocaleString()}歩` : '-'}）`);

  // 食事
  const n = d.nutrition;
  const t = n.targets;
  add('', '【食事】（目標はその日の練習と体重から計算。記録は推定値なので、カロリー・脂質・塩分は多め、たんぱく質は少なめに数えている）',
    `- 目標: ${range(t.ranges.kcal)}kcal / たんぱく質 ${range(t.ranges.protein)}g / 脂質 ${range(t.ranges.fat)}g / 炭水化物 ${range(t.ranges.carbs)}g / 塩分 ${t.ranges.salt?.[1] ?? t.saltMaxG ?? '-'}g以下`,
    `- 実績: ${Math.round(n.totals.kcal)}kcal / たんぱく質 ${r1(n.totals.protein)}g / 脂質 ${r1(n.totals.fat)}g / 炭水化物 ${r1(n.totals.carbs)}g / 塩分 ${r1(n.totals.salt)}g${n.complete ? '' : '（夕食が未記録）'}`);
  if (n.meals.length) {
    for (const [slot, label] of Object.entries(MEAL_SLOTS)) {
      const ms = n.meals.filter((m) => m.slot === slot);
      if (ms.length) add(`- ${label}: ${ms.map((m) => `${m.name}${m.amount ? `（${m.amount}）` : ''}`).join('、')}`);
    }
  } else add('- 食べたもの: 記録なし');

  // 体調
  const rc = state.recovery?.[date] ?? {};
  const g = d.garminToday ?? {};
  const rcText = [
    rc.sleepHours != null || g.sleepHours != null ? `睡眠 ${rc.sleepHours ?? g.sleepHours}時間${rc.sleepQuality ? `（質${rc.sleepQuality}/5）` : ''}` : null,
    rc.fatigue ? `疲労 ${rc.fatigue}/5` : null,
    rc.soreness ? `筋肉痛 ${rc.soreness}/5` : null,
    rc.painLevel ? `痛み ${rc.painLevel}/10（${rc.painLocation ?? '場所不明'}）` : rc.painLevel === 0 ? '痛みなし' : null,
    g.restingHr ? `安静時心拍 ${g.restingHr}` : null,
    g.bodyBatteryHigh ? `Body Battery 最高${g.bodyBatteryHigh}` : null,
    g.stressAvg ? `ストレス平均 ${g.stressAvg}` : null,
    rc.note ? `メモ: ${rc.note}` : null,
  ].filter(Boolean);
  add('', '【体調】', `- ${rcText.join(' / ') || '記録なし'}`);
  if (d.readiness?.reasons?.length) add(...d.readiness.reasons.slice(0, 3).map((m) => `- アプリの判定: ${typeof m === 'string' ? m : m.text ?? m.label ?? ''}`));

  // 今週と明日
  const wk = weekPlanSummary(state.planSessions, state.runs, date, date);
  const tmr = sessionsOn(state.planSessions, addDays(date, 1));
  const tPlan = strengthPlanOn(state.planSessions, addDays(date, 1), s.race.date);
  add('', '【今週・明日】',
    `- 今週のラン: ${r1(wk.actualKm ?? 0)} / ${r1(wk.targetKm ?? 0)}km、筋トレ ${d.strength.week?.count ?? 0} / ${d.strength.target}回`,
    `- 明日（${formatMD(addDays(date, 1))}）: ${sessionText(tmr.find((x) => !x.optional) ?? tmr[0] ?? null, s.race.date)}${tPlan ? ` ＋ ${tPlan.title}` : ''}`);

  // 直近の振り返り（同じ指摘をくり返さないように）
  const prev = state.dailyReviews?.[addDays(date, -1)];
  if (prev) add('', `【昨日の振り返り】${prev.score}点。改善点: ${(prev.improve ?? []).join(' / ')}`);

  return `あなたはランニングコーチ兼管理栄養士です。下の1日の記録を全部見て、今日を評価してください。
私は${s.body?.heightCm ?? s.body?.height ? `身長${s.body.heightCm ?? s.body.height}cmの` : ''}市民ランナーで、ハーフマラソンの記録更新と減量を同時に目指しています${state.planSessions.some((x) => x.type === 'soccer') ? '（サッカーもしています）' : ''}。

書いてほしいこと（日本語・やさしい言葉で短く）:
1. 総合点（100点満点）と、項目ごとの点（練習・食事・回復・体重、各100点満点）。目標に対して厳しめに
2. よかった点（2〜3個）
3. 改善点（2〜3個。具体的に、明日からできること）
4. 明日いちばん大事なこと（1つ）

最後に、アプリに取り込むため、次の形の JSON を \`\`\`json のコードブロックで付けてください（値は上の評価と同じ）:
{"date":"${date}","score":75,"scores":{"training":80,"nutrition":70,"recovery":75,"weight":70},"summary":"1〜2文のまとめ","good":["…"],"improve":["…"],"tomorrow":"…"}

${L.join('\n')}`;
}

const clampScore = (v) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').match(/\d+(\.\d+)?/)?.[0]);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};
const strs = (v, max = 3, len = 140) => (Array.isArray(v) ? v : v ? [v] : [])
  .map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, max).map((x) => x.slice(0, len));

/**
 * AI の答えを読む
 * @returns {{ ok: true, review: object } | { ok: false, error: string }}
 */
export function parseDailyReviewReply(text, { defaultDate, today }) {
  const json = extractJson(text);
  if (!json || typeof json !== 'object') return { ok: false, error: '答えの中に JSON が見つかりませんでした。AI の答えを最後まで全部コピーして貼り付けてください' };
  const score = clampScore(json.score ?? json.total ?? json.totalScore ?? json['総合点']);
  if (score == null) return { ok: false, error: '総合点（score）が読み取れませんでした' };
  let date = typeof json.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(json.date) ? json.date : defaultDate;
  if (today && date > today) date = defaultDate;
  const sc = json.scores && typeof json.scores === 'object' ? json.scores : {};
  const scores = Object.fromEntries(REVIEW_AREAS.map(({ key, label }) => [key, clampScore(sc[key] ?? sc[label])]).filter(([, v]) => v != null));
  return {
    ok: true,
    review: {
      date, score, scores,
      summary: String(json.summary ?? '').trim().slice(0, 300),
      good: strs(json.good),
      improve: strs(json.improve ?? json.improvements),
      tomorrow: String(json.tomorrow ?? '').trim().slice(0, 160),
    },
  };
}

/** 点数の色分け */
export function scoreTone(score) {
  return score >= 80 ? 'good' : score >= 60 ? 'ok' : 'warn';
}
