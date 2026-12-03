// 1日の振り返りを AI（ChatGPT・Claude など）にしてもらう（純粋関数）
//
// buildDailyReviewPrompt: その日のすべて（目標・体重・練習の予定と実績・筋トレ・ストレッチ・歩数・食事・体調・今週・明日の予定）を
// まとめて、「総合点（100点満点）・項目ごとの点・よかった点・改善点・明日のミッション」を、絵文字とバーで楽しく見せてもらう文を作る。
// 点数は AI の答えの中で見る（アプリには取り込まない）

import { buildDashboard } from './summary.js';
import { sessionsOn, effectiveSession, weekPlanSummary } from './plan.js';
import { addDays, diffDays, formatMD } from './date.js';
import { RUN_TYPES, PLAN_TYPES } from './config.js';
import { MEAL_SLOTS } from './meals.js';
import { ROUTINES, stretchDay } from './stretch.js';
import { strengthPlanOn } from './strengthPlan.js';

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

/** その日に何か記録があるか */
export function hasDayData(state, date) {
  return Boolean(state.weights?.[date] || state.recovery?.[date] || state.stretchLog?.[date]?.length
    || state.runs?.some((r) => r.date === date) || state.meals?.some((m) => m.date === date) || state.strength?.some((x) => x.date === date));
}

/**
 * まだ AI に送っていない日（点数を出していない日）。振り返る日より前で、最後に送った日より後、記録がある日だけ。古い順。
 * @param {object} state reviewLog: { 'YYYY-MM-DD': 送った時刻 }
 * @param {string} date 振り返る日
 * @param {number} [max] さかのぼる日数
 */
export function pendingReviewDates(state, date, max = 6) {
  const out = [];
  for (let i = 1; i <= max; i++) {
    const d = addDays(date, -i);
    if (state.reviewLog?.[d]) break;
    if (hasDayData(state, d)) out.push(d);
  }
  return out.reverse();
}

/** 1日分の記録（体重・練習・筋トレ・ストレッチ・歩数・食事・体調）。brief: まとめて送る前の日は、練習の流れと食べたものの一覧を省く（文を短く） */
function dayLines(state, date, { brief = false } = {}) {
  const s = state.settings;
  const d = buildDashboard(state, date);
  const L = [];
  const add = (...x) => L.push(...x);

  // 体重
  const w = d.weight;
  add('【体重】',
    `- 今朝: ${w.todayWeight != null ? `${w.todayWeight}kg` : '未記録'} / 7日平均: ${w.avg7 ? `${r1(w.avg7.avg)}kg` : '-'} / 先週比: ${w.weekChange != null ? `${w.weekChange > 0 ? '+' : ''}${w.weekChange}kg` : '-'}`,
    `- 計画では今日 ${w.planned != null ? `${r1(w.planned)}kg` : '-'}（計画との差 ${w.vsPlan != null ? `${w.vsPlan > 0 ? '+' : ''}${w.vsPlan}kg` : '-'}）/ 最近の減り方 ${w.trend ? `${r1(w.trend.pctPerWeek)}%/週` : '-'}`);

  // 練習
  const tr = d.training;
  const hrEasy = d.tz?.hr?.easy;
  add('', '【練習】', `- 予定: ${sessionText(tr.session, s.race.date)}`);
  if (d.workout?.length && !brief) add(...d.workout.map((x) => `  - ${x.text}${x.pace ? `（${range(x.pace, pace)}/km${x.hr ? `・心拍${range(x.hr)}` : ''}）` : ''}`));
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
  add('', '【食事】（目標はその日の練習・歩数・体重から計算。記録は推定値なので、カロリー・脂質・塩分は多め、たんぱく質は少なめに数えている）',
    `- 目標: ${range(t.ranges.kcal)}kcal / たんぱく質 ${range(t.ranges.protein)}g / 脂質 ${range(t.ranges.fat)}g / 炭水化物 ${range(t.ranges.carbs)}g / 塩分 ${t.ranges.salt?.[1] ?? t.saltMaxG ?? '-'}g以下`,
    ...(t.stepsKcal ? [`- 歩数による目標の調整: ${t.stepsKcal > 0 ? '+' : ''}${t.stepsKcal}kcal（${t.steps?.toLocaleString()}歩）`] : []),
    `- 実績: ${Math.round(n.totals.kcal)}kcal / たんぱく質 ${r1(n.totals.protein)}g / 脂質 ${r1(n.totals.fat)}g / 炭水化物 ${r1(n.totals.carbs)}g / 塩分 ${r1(n.totals.salt)}g${n.complete ? '' : '（夕食が未記録）'}`);
  if (n.meals.length && !brief) {
    for (const [slot, label] of Object.entries(MEAL_SLOTS)) {
      const ms = n.meals.filter((m) => m.slot === slot);
      if (ms.length) add(`- ${label}: ${ms.map((m) => `${m.name}${m.amount ? `（${m.amount}）` : ''}`).join('、')}`);
    }
  } else if (!n.meals.length) add('- 食べたもの: 記録なし');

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
  return { lines: L, d };
}

/** 目標（大会・減量・優先順位） */
function goalLines(state, date, d) {
  const s = state.settings;
  return ['【目標】',
    `- ハーフマラソン ${s.race.date}（あと${diffDays(date, s.race.date)}日・${d.race.phase ?? ''}）。目標タイム ${hms(s.race.targetTimeSec)}`,
    `- 減量: 目標体重 ${d.weight.target}kg。計画: ${milestoneText(s.weightPlan?.milestones, date)}`,
    '- 優先順位: 減量 > ランの記録 > サッカー > ケガの予防'];
}

const aboutMe = (state) => `私は${state.settings.body?.heightCm ?? state.settings.body?.height ? `身長${state.settings.body.heightCm ?? state.settings.body.height}cmの` : ''}市民ランナーで、ハーフマラソンの記録更新と減量を同時に目指しています${state.planSessions.some((x) => x.type === 'soccer') ? '（サッカーもしています）' : ''}。`;

/** 今日まだやっていないこと（練習・筋トレ・ストレッチ・食事・体調の記録） */
export function remainingToday(state, date) {
  const d = buildDashboard(state, date);
  const tr = d.training;
  const out = [];
  const e = tr.effective;
  if (e && !['rest', 'soccer'].includes(e.type) && tr.session?.status !== 'skipped' && !tr.runsToday.length) out.push(`ラン: ${sessionText(tr.session, state.settings.race.date)}`);
  const plan = strengthPlanOn(state.planSessions, date, state.settings.race.date);
  if (plan && !state.strength.some((x) => x.date === date)) out.push(`筋トレ: ${plan.title}（約${plan.minutes}分）`);
  const log = new Set(state.stretchLog?.[date] ?? []);
  const sd = stretchDay(state.stretchLog, date, e?.type ?? 'rest', { ranToday: tr.runsToday.length > 0 });
  const st = sd.ids.filter((id) => !log.has(id));
  if (st.length) out.push(`ストレッチ: ${st.map((id) => `${ROUTINES[id].title}（${ROUTINES[id].minutes ?? '-'}分）`).join('、')}`);
  const slots = new Set(d.nutrition.meals.map((m) => m.slot));
  const meals = ['breakfast', 'lunch', 'dinner'].filter((k) => !slots.has(k)).map((k) => MEAL_SLOTS[k]);
  if (meals.length) out.push(`食事の記録がまだ: ${meals.join('・')}`);
  if (!state.weights?.[date]) out.push('今朝の体重がまだ');
  return out;
}

/** 目標まであとどれだけ食べられるか（範囲） */
function leftText(r, total, unit, { upperOnly = false } = {}) {
  if (!r) return '-';
  const lo = Math.max(0, Math.round(r[0] - total));
  const hi = Math.max(0, Math.round(r[1] - total));
  if (upperOnly) return hi > 0 ? `あと${hi}${unit}まで` : `上限をこえています（+${Math.round(total - r[1])}${unit}）`;
  return hi <= 0 ? `目標をこえています（+${Math.round(total - r[1])}${unit}）` : `あと${lo}〜${hi}${unit}`;
}

/**
 * 「今からどうする？」を AI に聞く文: 今の時刻までの記録と、まだのこと・残りの食事量を送って、寝るまでにやると良いことを時刻つきで聞く
 * @param {object} state
 * @param {string} date その日
 * @param {{ hour: number, minute?: number }} now 今の時刻（0〜4時は前の日の夜の続き）
 */
export function buildNowAdvicePrompt(state, date, { hour, minute = 0 }) {
  const { lines, d } = dayLines(state, date);
  const t = d.nutrition.targets;
  const tot = d.nutrition.totals;
  const h = hour < 5 ? hour + 24 : hour; // 夜中は「24時・25時…」として扱う
  const clock = `${hour}:${String(minute).padStart(2, '0')}`;
  const timeOfDay = h < 10 ? '朝' : h < 14 ? '昼' : h < 18 ? '夕方' : h < 22 ? '夜' : '寝る前の遅い時間';
  const rest = remainingToday(state, date);
  const tmr = sessionsOn(state.planSessions, addDays(date, 1));
  const tPlan = strengthPlanOn(state.planSessions, addDays(date, 1), state.settings.race.date);

  const L = [...goalLines(state, date, d), '',
    `===== ${formatMD(date)} の今（${clock}）までの記録 =====`, ...lines, '',
    '【まだのこと】', ...(rest.length ? rest.map((x) => `- ${x}`) : ['- 予定はすべて済み']), '',
    '【今日このあと食べられる量（目標の範囲まで）】',
    `- カロリー ${leftText(t.ranges.kcal, tot.kcal, 'kcal')} / たんぱく質 ${leftText(t.ranges.protein, tot.protein, 'g')} / 脂質 ${leftText(t.ranges.fat, tot.fat, 'g', { upperOnly: true })} / 炭水化物 ${leftText(t.ranges.carbs, tot.carbs, 'g')} / 塩分 ${leftText([0, t.ranges.salt?.[1] ?? t.saltMaxG ?? 0], tot.salt, 'g', { upperOnly: true })}`, '',
    '【明日】',
    `- ${formatMD(addDays(date, 1))}: ${sessionText(tmr.find((x) => !x.optional) ?? tmr[0] ?? null, state.settings.race.date)}${tPlan ? ` ＋ ${tPlan.title}` : ''}`];

  return `あなたはランニングコーチ兼管理栄養士です。今は ${formatMD(date)} の ${clock}（${timeOfDay}）です。
${aboutMe(state)}
下の「今までの記録」を見て、今から寝るまでに何をすれば今日がさらに良くなるかを教えてください。

大事なこと:
- 今の時刻から考えて、現実的にできることだけ。時刻（〜時ごろ）をつけて、時間の順に
- 夜遅いときは、激しい運動・重い食事・カフェインを避け、睡眠を優先（寝る2〜3時間前からは軽めに）。もう遅ければ「今日は寝るのがいちばん」と言ってOK
- 食事は「このあと食べられる量」におさまる、コンビニや家で用意できる具体的なメニューと量で
- 体調（痛み・疲れ・睡眠）が悪いときは、予定を減らす・休む提案を優先
- 明日の予定に向けた準備（食事・睡眠・ストレッチ）も入れる
- 食事の記録がまだの分は、まだ食べていないのか、記録し忘れなのか分からない。過ぎた時間の食事は記録し忘れかもしれないので、決めつけずにひとこと確認して

日本語・やさしい言葉で、短く。次の形で、絵文字を使って見やすく書いてください:

## 🕒 ${clock} からのプラン
今日のここまで: ○○点 → このプランをやれば ○○点 見込み（100点満点・目標に対して厳しめに）

### ⏰ これからやること（時間の順に、3〜5個）
| 時刻 | やること | ひとこと |
|---|---|---|
| ○:○○ | … | … |

### 🍽️ 次の食事のおすすめ（量つき。もう食べなくてよければそう書く）
### 🙅 今日はやめておくこと（1〜2個）
### 🌙 寝る前のひとこと（1行）

${L.join('\n')}`;
}

/**
 * AI に送る文
 * @param {object} state
 * @param {string} date 振り返る日
 * @param {{ extraDates?: string[] }} [opt] extraDates: まだ点数を出していない日（まとめて評価してもらう）
 */
export function buildDailyReviewPrompt(state, date, { extraDates = [] } = {}) {
  const s = state.settings;
  const { lines, d } = dayLines(state, date);
  const L = [];
  const add = (...x) => L.push(...x);

  add(...goalLines(state, date, d));

  for (const x of extraDates) add('', `===== ${formatMD(x)} の記録（まだ評価していない日） =====`, ...dayLines(state, x, { brief: true }).lines);
  add('', `===== ${formatMD(date)}${extraDates.length ? '（今日）' : ''} の記録 =====`, ...lines);

  // 今週と明日
  const wk = weekPlanSummary(state.planSessions, state.runs, date, date);
  const tmr = sessionsOn(state.planSessions, addDays(date, 1));
  const tPlan = strengthPlanOn(state.planSessions, addDays(date, 1), s.race.date);
  add('', '【今週・明日】',
    `- 今週のラン: ${r1(wk.actualKm ?? 0)} / ${r1(wk.targetKm ?? 0)}km、筋トレ ${d.strength.week?.count ?? 0} / ${d.strength.target}回`,
    `- 明日（${formatMD(addDays(date, 1))}）: ${sessionText(tmr.find((x) => !x.optional) ?? tmr[0] ?? null, s.race.date)}${tPlan ? ` ＋ ${tPlan.title}` : ''}`);


  return `あなたはランニングコーチ兼管理栄養士です。下の記録を全部見て、${extraDates.length ? `今日（${formatMD(date)}）と、まだ評価していない日（${extraDates.map(formatMD).join('・')}）` : '今日'}を評価してください。
${aboutMe(state)}

日本語・やさしい言葉で、短く。次の形で、絵文字とバーを使って楽しく見やすく書いてください。総合点（100点満点）と項目ごとの点は、目標に対して厳しめに採点:

## 🏅 今日の点数: ○○点 / 100（ひとこと。例: すばらしい！・いい感じ！・明日ばん回！）
点数に合わせた絵文字をひとつ大きく（90点以上 🎉、80点台 🔥、70点台 😊、60点台 💪、60点未満 🌱）

${extraDates.length ? `### 📅 まだ評価していなかった日（日ごとに採点）
| 日付 | 総合 | 🏃 練習 | 🍚 食事 | 😴 回復 | ⚖️ 体重 | ひとこと |
|---|---|---|---|---|---|---|
${extraDates.map((x) => `| ${formatMD(x)} | ○○ | ○○ | ○○ | ○○ | ○○ | … |`).join('\n')}

` : ''}### 📊 項目ごとの点（今日）
| 項目 | 点 | バー |
|---|---|---|
| 🏃 練習 | ○○ | 🟩🟩🟩🟩🟩🟩🟩⬜⬜⬜ |
| 🍚 食事 | ○○ | … |
| 😴 回復 | ○○ | … |
| ⚖️ 体重 | ○○ | … |
（バーは10マスで1マス10点。80点以上は 🟩、60〜79点は 🟨、60点未満は 🟥、残りは ⬜）

### ✨ よかった点（2〜3個）
### 🔧 改善点（2〜3個。明日からできる具体的なこと${extraDates.length ? '。まとめた日も含めた流れを見て' : ''}）
### 🔥 明日のミッション（いちばん大事なことを1つ、1行で）

${L.join('\n')}`;
}
