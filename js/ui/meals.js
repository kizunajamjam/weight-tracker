// 食事・栄養画面
import { esc, toneChip, toast, openAi } from './dom.js';
import { icon } from './icons.js';
import { buildMealPrompt, parseMealReply } from '../core/mealImport.js';
import { openMealForm, openQuickAdd, openPresetForm } from './careForms.js';
import { nutritionDay } from '../core/summary.js';
import { MEAL_SLOTS, MEAL_AHEAD_DAYS, NUTRIENTS, INTAKE_STATUS, mealsBySlot, sortPresets, sumNutrients, countedNutrients, CONSERVATIVE } from '../core/meals.js';
import { DAY_TYPE_LABELS, STEP_BASELINE } from '../core/nutrition.js';
import { addDays, formatMD, formatShort } from '../core/date.js';

const ui = { date: null, aiOpen: false, aiText: '', aiReply: '', aiResult: null };

export function renderMeals(root, ctx) {
  const today = ctx.today();
  const last = addDays(today, MEAL_AHEAD_DAYS); // 作り置きの弁当などは先の日にも入れられる
  if (!ui.date || ui.date > last) ui.date = today;
  const ahead = ui.date > today;
  const state = ctx.repo.state;
  const day = nutritionDay(state, ui.date, today);
  const bySlot = mealsBySlot(state.meals, ui.date);
  root.innerHTML = `
    <div class="card">
      <div class="row between">
        <button class="btn btn-ghost btn-sm" data-act="prev" aria-label="前の日">‹</button>
        <div class="center"><strong>${esc(formatMD(ui.date))}</strong>
          <div>${ui.date === today ? '<span class="xsmall muted">今日</span>' : `${ahead ? '<span class="xsmall muted">先の日 · </span>' : ''}<button class="link" data-act="today">今日へ</button>`}</div></div>
        <button class="btn btn-ghost btn-sm" data-act="next" ${ui.date >= last ? 'disabled' : ''} aria-label="次の日">›</button>
      </div>
      ${ahead ? '<div class="xsmall muted mt4 center">先に入れておく食事です。食べなかったらタップして削除してください。次の日も同じなら「＋ 追加」→「前日と同じ」が便利です</div>' : ''}
    </div>
    ${aiCard()}
    ${intakeCard(day, state.settings.nutrition.conservative !== false)}
    ${Object.entries(MEAL_SLOTS).map(([slot, label]) => slotCard(slot, label, bySlot[slot], state.settings.nutrition.conservative !== false)).join('')}
    ${historyCard(ctx, today)}
    ${presetCard(state.mealPresets)}
  `;
  root.oninput = (e) => {
    if (e.target.matches('[data-ai="text"]')) ui.aiText = e.target.value;
    if (e.target.matches('[data-ai="reply"]')) ui.aiReply = e.target.value;
  };
  const aiDetails = root.querySelector('[data-ai-box]');
  aiDetails?.addEventListener('toggle', () => { ui.aiOpen = aiDetails.open; });
  root.onclick = (e) => {
    const el = e.target.closest('[data-act]');
    if (el?.dataset.act?.startsWith('ai-')) { onAi(el.dataset.act, el, root, ctx, today); return; }
    const mealEl = e.target.closest('[data-meal]');
    const presetEl = e.target.closest('[data-preset-edit]');
    if (el) {
      const { act, slot, date } = el.dataset;
      if (act === 'prev') { ui.date = addDays(ui.date, -1); return renderMeals(root, ctx); }
      if (act === 'next') { ui.date = addDays(ui.date, 1); return renderMeals(root, ctx); }
      if (act === 'today') { ui.date = today; return renderMeals(root, ctx); }
      if (act === 'add') return openQuickAdd(ctx, { date: ui.date, slot });
      if (act === 'new-preset') return openPresetForm(ctx, {});
      if (act === 'goto-day') { ui.date = date; return renderMeals(root, ctx); }
      return;
    }
    if (mealEl) { const meal = ctx.repo.state.meals.find((m) => m.id === mealEl.dataset.meal); if (meal) openMealForm(ctx, { meal }); return; }
    if (presetEl) { const preset = ctx.repo.state.mealPresets.find((p) => p.id === presetEl.dataset.presetEdit); if (preset) openPresetForm(ctx, { preset }); }
  };
}

// ---------------- AI で記録（文章 → AI → 貼り付け） ----------------

function aiCard() {
  const r = ui.aiResult;
  const total = r?.meals?.reduce((a, m) => ({ kcal: a.kcal + m.kcal, protein: a.protein + m.protein }), { kcal: 0, protein: 0 });
  return `<details class="card more" data-ai-box ${ui.aiOpen ? 'open' : ''}>
    <summary><strong>${icon('robot')}文章で書いて、AI に計算してもらう</strong></summary>
    <div class="xsmall muted mt8">① 食べたものを書く → ② AI への文をコピーして ChatGPT か Claude に貼る → ③ 返ってきた答えを全部コピーして、下に貼る</div>
    <div class="field mt8"><label>① 食べたもの（${esc(formatMD(ui.date))}・1日分でも1食分でもOK）</label>
      <textarea data-ai="text" rows="3" placeholder="例: 朝 ごはん小盛り・納豆・卵焼き / 昼 コンビニのサラダチキンとおにぎり2個 / 夜 豚の生姜焼き定食">${esc(ui.aiText)}</textarea></div>
    <div class="row wrap">
      <button class="btn btn-primary btn-sm" data-act="ai-copy">${icon('copy')}② AI への文をコピー</button>
      <button class="btn btn-ghost btn-sm" data-act="ai-open" data-target="chatgpt">ChatGPT を開く</button>
      <button class="btn btn-ghost btn-sm" data-act="ai-open" data-target="claude">Claude を開く</button>
    </div>
    <div class="field mt12"><label>③ AI の答え（全部そのまま貼り付けてOK）</label>
      <textarea data-ai="reply" rows="3" placeholder='{"date":"…","meals":[…]} を含む答え'>${esc(ui.aiReply)}</textarea></div>
    <div class="row wrap">
      <button class="btn btn-ghost btn-sm" data-act="ai-paste">${icon('download')}クリップボードから貼り付け</button>
      <button class="btn btn-primary btn-sm" data-act="ai-parse">読み込む</button>
    </div>
    ${r && !r.ok ? `<div class="notice tone-warn">${esc(r.error)}</div>` : ''}
    ${r?.ok ? `<div class="notice tone-ok" style="margin-top:8px"><strong>${esc(formatMD(r.date))} に ${r.meals.length}品</strong>（${total.kcal}kcal · P${Math.round(total.protein * 10) / 10}g）
      ${Object.entries(MEAL_SLOTS).map(([slot, label]) => { const ms = r.meals.filter((m) => m.slot === slot); return ms.length ? `<div class="xsmall mt4"><strong>${esc(label)}</strong>: ${ms.map((m) => `${esc(m.name)}${m.amount ? `（${esc(m.amount)}）` : ''} ${m.kcal}kcal`).join(' / ')}</div>` : ''; }).join('')}
      ${r.skipped.length ? `<div class="xsmall muted mt4">取り込まないもの: ${r.skipped.map((x) => `${esc(x.name)}（${esc(x.reason)}）`).join('、')}</div>` : ''}
      <div class="btn-row">${r.meals.length ? '<button class="btn btn-primary btn-sm" data-act="ai-import">この内容で記録</button>' : ''}<button class="btn btn-ghost btn-sm" data-act="ai-clear">やめる</button></div></div>` : ''}
    <div class="xsmall muted mt8">AI の値は推定です。よく食べるメニューに登録してあるもの（ごはん 150g など）は、登録した値を使います。</div>
  </details>`;
}

function prompt(ctx) {
  return buildMealPrompt({ date: ui.date, text: ui.aiText, presets: ctx.repo.state.mealPresets });
}

async function onAi(act, el, root, ctx, today) {
  if (act === 'ai-copy' || act === 'ai-open') {
    const text = prompt(ctx);
    // タップの直後（await の前）にコピーと新しいタブを始める。待ってからだと iPhone でブロックされる
    const copying = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
    const filled = act === 'ai-open' ? openAi(el.dataset.target, text) : true;
    try { await copying; toast(filled ? 'AI への文をコピーしました。AI に貼り付けて送ってください' : 'AI への文は長いので、AI の入力欄に貼り付けて送ってください（コピー済み）'); } catch { toast('コピーできませんでした'); }
    return;
  }
  if (act === 'ai-paste') {
    try { ui.aiReply = await navigator.clipboard.readText(); } catch { toast('クリップボードを読めませんでした。長押しで貼り付けてください'); return; }
  }
  if (act === 'ai-paste' || act === 'ai-parse') {
    ui.aiResult = parseMealReply(ui.aiReply, { defaultDate: ui.date, today, presets: ctx.repo.state.mealPresets, existing: ctx.repo.state.meals });
    ui.aiOpen = true;
    return renderMeals(root, ctx);
  }
  if (act === 'ai-import' && ui.aiResult?.ok) {
    let n;
    try { n = ctx.repo.importMeals(ui.aiResult.meals); } catch (err) {
      toast(`記録できませんでした: ${Object.values(err.errors ?? {})[0] ?? err.message}`);
      return;
    }
    ui.date = ui.aiResult.date;
    ui.aiText = ''; ui.aiReply = ''; ui.aiResult = null; ui.aiOpen = false;
    toast(`${n}品を記録しました`);
    return renderMeals(root, ctx);
  }
  if (act === 'ai-clear') { ui.aiResult = null; ui.aiReply = ''; return renderMeals(root, ctx); }
}

/** 目標と実績のバー（ホームでも使う） */
export function intakeBars(day, { keys = NUTRIENTS.map((n) => n.key) } = {}) {
  return keys.map((k) => {
    const e = day.evals[k];
    const st = INTAKE_STATUS[e.status];
    const onlyMax = k === 'salt'; // 食塩は上限だけ
    const fmt = (v) => (e.digits === 0 ? Math.round(v).toLocaleString() : v);
    const chip = e.status === 'pending'
      ? toneChip('muted', `あと ${fmt(e.remaining)}〜${fmt(e.toMax)}${e.unit}`)
      : e.status === 'ok' && (onlyMax || k === 'fat') ? toneChip('good', `残り ${fmt(Math.max(0, e.toMax))}${e.unit}`) : toneChip(st.tone, st.label);
    // まだ途中（pending）は落ち着いた灰色。オレンジ（テーマ色）だと「足りない・ダメ」に見えるため使わない
    const color = e.status === 'high' ? 'var(--warn)' : e.status === 'low' ? '#d97706' : e.status === 'ok' ? 'var(--good)' : 'var(--text2)';
    // バーの目盛りは上限の 1.15 倍。目安のレンジを薄い帯で示す
    const scale = (e.max || e.target || 1) * 1.15;
    const pos = (v) => Math.max(0, Math.min(100, (v / scale) * 100));
    return `<div class="nbar">
      <div class="row between"><span class="small"><strong>${e.label}</strong> <span class="muted">${fmt(e.actual)} / ${onlyMax ? `上限 ${fmt(e.max)}` : `${fmt(e.min)}〜${fmt(e.max)}`}${e.unit}</span></span>${chip}</div>
      <div class="prog nrange"><span class="band" style="left:${pos(onlyMax ? 0 : e.min)}%;width:${pos(e.max) - pos(onlyMax ? 0 : e.min)}%"></span><div style="width:${pos(e.actual)}%;background:${color}"></div></div>
    </div>`;
  }).join('');
}

function intakeCard(day, conservativeOn = true) {
  return `<div class="card">
    <div class="card-title">栄養の目標と実績 ${toneChip('muted', DAY_TYPE_LABELS[day.targets.dayType])}</div>
    ${day.tips?.length ? `<div class="notice tone-info" style="margin-top:0">${day.tips.map((t) => `${icon('meal')}${esc(t)}`).join('<br>')}</div>` : ''}
    ${intakeBars(day)}
    ${day.advice.map((a) => `<div class="notice tone-${a.tone}">${esc(a.text)}</div>`).join('')}
    ${!day.meals.length ? '<div class="xsmall muted mt8">下の「＋ 追加」から、よく食べるメニューをタップするだけで記録できます。</div>' : ''}
    ${deficitNote(day.deficit)}
    ${stepsNote(day.targets)}
    ${day.meals.some((m) => !m.presetId) && conservativeOn ? `<div class="xsmall muted mt8">${icon('shield')}推定の食事（「余裕込み」）は悲観的に数えています: 食塩 +${Math.round((CONSERVATIVE.salt - 1) * 100)}%・脂質とカロリー +${Math.round((CONSERVATIVE.fat - 1) * 100)}%・タンパク質 −${Math.round((1 - CONSERVATIVE.protein) * 100)}%・炭水化物 −${Math.round((1 - CONSERVATIVE.carbs) * 100)}%。登録メニューの値はそのまま。</div>` : ''}
    <div class="xsmall muted mt8">目安は体重と${day.targets.dayType === 'rest' ? '休養日' : 'その日の練習内容'}から自動計算。レンジ（薄い帯）に入っていればOK（タンパク質 体重×1.8〜2.4g、脂質 体重×0.6〜1.0g、炭水化物は練習量に応じた下限を確保）。</div>
  </div>`;
}

/** 歩数による目標カロリーの上乗せの説明 */
function stepsNote(t) {
  if (t.steps == null) return '';
  const st = `${t.steps.toLocaleString()}歩`;
  const text = t.stepsKcal > 0 ? `歩数 ${st} の分、目標を +${t.stepsKcal}kcal（${STEP_BASELINE.toLocaleString()}歩より多い分の7割。ランの歩数は除く）`
    : t.stepsKcal < 0 ? `歩数 ${st} が少なかった分、目標を ${t.stepsKcal}kcal`
      : t.stepsBonus ? `歩数 ${st}。${STEP_BASELINE.toLocaleString()}歩（ランの分を除く）より多く歩くと、その分目標カロリーが増えます`
        : `歩数 ${st}。多く歩いた日も目標カロリーは増やしません（設定で変えられます）`;
  return `<div class="xsmall muted mt8">${icon('steps')}${text}。</div>`;
}

/** 減量計画との連動の説明 */
function deficitNote(d) {
  if (!d) return '';
  if (d.kgPerWeek === 0) return `<div class="xsmall muted mt8">${icon('scale')}減量計画は今「維持」の期間なので、カロリーは維持量にしています。</div>`;
  let text = `減量計画（週 ${d.kgPerWeek}kg）に合わせて、1日 約${d.kcal}kcal 控えめにしています`;
  if (d.ahead) text += `。計画より先に減っているので、赤字を半分にしています（計画では今 ${d.planWeight}kg）`;
  else if (d.capped) text += `。計画どおりだと約${d.neededKcal}kcal 必要ですが、練習の質を守るため上限の ${d.kcal}kcal にしています`;
  return `<div class="xsmall muted mt8">${text}。きつい練習の日は少なめ、休養日は多めに配分します。</div>`;
}

function slotCard(slot, label, meals, conservative = true) {
  const counted = meals.map((m) => countedNutrients(m, conservative));
  const t = sumNutrients(counted);
  return `<div class="card">
    <div class="card-title">${esc(label)} ${meals.length ? `<span class="muted">${t.kcal}kcal · P${t.protein}g</span>` : ''}
      <button class="btn btn-ghost btn-sm" data-act="add" data-slot="${slot}">＋ 追加</button></div>
    ${counted.map((m) => `<div class="list-item clickable" data-meal="${esc(m.id)}">
        <div class="main"><div class="title">${esc(m.name)} <span class="muted small">${esc(m.amount)}</span></div>
        <div class="meta">${m.kcal}kcal · P${m.protein} F${m.fat} C${m.carbs} · 塩${m.salt}g${m.adjusted ? ' <span class="chip tone-muted" title="推定なので悲観的に数えています">余裕込み</span>' : ''}</div></div><span class="muted">›</span></div>`).join('') || '<div class="xsmall muted">記録なし</div>'}
  </div>`;
}

function historyCard(ctx, today) {
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, -i);
    const day = nutritionDay(ctx.repo.state, d, today);
    if (!day.meals.length) continue;
    rows.push(day);
  }
  if (!rows.length) return '';
  const cell = (day, k) => {
    const e = day.evals[k];
    const color = e.status === 'high' ? 'var(--warn)' : e.status === 'low' ? '#d97706' : 'inherit';
    return `<td style="color:${color}">${e.digits === 0 ? e.actual : Math.round(e.actual)}</td>`;
  };
  return `<div class="card"><div class="card-title">直近7日間</div>
    <table class="tbl"><thead><tr><th>日付</th><th>kcal</th><th>P</th><th>F</th><th>C</th><th>塩</th></tr></thead><tbody>
    ${rows.map((day) => `<tr class="clickable" data-act="goto-day" data-date="${day.date}"><td>${esc(formatShort(day.date))}</td>${['kcal', 'protein', 'fat', 'carbs'].map((k) => cell(day, k)).join('')}
      <td style="color:${day.evals.salt.status === 'high' ? 'var(--warn)' : 'inherit'}">${day.evals.salt.actual}</td></tr>`).join('')}
    </tbody></table>
    <div class="xsmall muted mt4">オレンジ＝不足、赤＝過剰（その日が終わった分のみ判定）</div></div>`;
}

function presetCard(presets) {
  return `<div class="card"><div class="card-title">よく食べるメニュー <button class="btn btn-ghost btn-sm" data-act="new-preset">＋ 登録</button></div>
    ${sortPresets(presets).map((p) => `<div class="list-item clickable" data-preset-edit="${esc(p.id)}">
      <div class="main"><div class="title">${esc(p.name)} <span class="muted small">${esc(p.amount)}</span></div>
      <div class="meta">${p.kcal}kcal · P${p.protein} F${p.fat} C${p.carbs} · 塩${p.salt}g${p.uses ? ` · ${p.uses}回使用` : ''}</div></div><span class="muted">›</span></div>`).join('') || '<div class="empty-state">登録されたメニューがありません</div>'}
    <div class="xsmall muted mt8">初期登録の値は目安です。お使いの商品の栄養成分表示に合わせて編集してください。</div>
  </div>`;
}
