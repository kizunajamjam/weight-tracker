// 食事・栄養画面
import { esc, toneChip } from './dom.js';
import { openMealForm, openQuickAdd, openPresetForm } from './careForms.js';
import { nutritionDay } from '../core/summary.js';
import { MEAL_SLOTS, NUTRIENTS, INTAKE_STATUS, mealsBySlot, sortPresets, sumNutrients } from '../core/meals.js';
import { DAY_TYPE_LABELS } from '../core/nutrition.js';
import { addDays, formatMD, formatShort } from '../core/date.js';

const ui = { date: null };

export function renderMeals(root, ctx) {
  const today = ctx.today();
  if (!ui.date || ui.date > today) ui.date = today;
  const state = ctx.repo.state;
  const day = nutritionDay(state, ui.date, today);
  const bySlot = mealsBySlot(state.meals, ui.date);
  root.innerHTML = `
    <div class="card">
      <div class="row between">
        <button class="btn btn-ghost btn-sm" data-act="prev" aria-label="前の日">‹</button>
        <div class="center"><strong>${esc(formatMD(ui.date))}</strong>
          <div>${ui.date === today ? '<span class="xsmall muted">今日</span>' : '<button class="link" data-act="today">今日へ</button>'}</div></div>
        <button class="btn btn-ghost btn-sm" data-act="next" ${ui.date >= today ? 'disabled' : ''} aria-label="次の日">›</button>
      </div>
    </div>
    ${intakeCard(day)}
    ${Object.entries(MEAL_SLOTS).map(([slot, label]) => slotCard(slot, label, bySlot[slot])).join('')}
    ${historyCard(ctx, today)}
    ${presetCard(state.mealPresets)}
  `;
  root.onclick = (e) => {
    const el = e.target.closest('[data-act]');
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

/** 目標と実績のバー（ホームでも使う） */
export function intakeBars(day, { keys = NUTRIENTS.map((n) => n.key) } = {}) {
  return keys.map((k) => {
    const e = day.evals[k];
    const st = INTAKE_STATUS[e.status];
    const isMax = k === 'fat' || k === 'salt';
    const fmt = (v) => (e.digits === 0 ? Math.round(v).toLocaleString() : v);
    const chip = e.status === 'pending'
      ? toneChip('muted', `あと ${fmt(e.remaining)}${e.unit}`)
      : e.status === 'ok' && isMax ? toneChip('good', `残り ${fmt(Math.max(0, e.remaining))}${e.unit}`) : toneChip(st.tone, st.label);
    const color = e.status === 'high' ? 'var(--warn)' : e.status === 'low' ? '#d97706' : e.status === 'ok' ? 'var(--good)' : 'var(--accent)';
    return `<div class="nbar">
      <div class="row between"><span class="small"><strong>${e.label}</strong> <span class="muted">${fmt(e.actual)} / ${isMax ? '上限 ' : ''}${fmt(e.target)}${e.unit}</span></span>${chip}</div>
      <div class="prog"><div style="width:${Math.min(100, e.pct ?? 0)}%;background:${color}"></div></div>
    </div>`;
  }).join('');
}

function intakeCard(day) {
  return `<div class="card">
    <div class="card-title">栄養の目標と実績 ${toneChip('muted', DAY_TYPE_LABELS[day.targets.dayType])}</div>
    ${day.tips?.length ? `<div class="notice tone-info" style="margin-top:0">${day.tips.map((t) => `🍚 ${esc(t)}`).join('<br>')}</div>` : ''}
    ${intakeBars(day)}
    ${day.advice.map((a) => `<div class="notice tone-${a.tone}">${esc(a.text)}</div>`).join('')}
    ${!day.meals.length ? '<div class="xsmall muted mt8">下の「＋ 追加」から、よく食べるメニューをタップするだけで記録できます。</div>' : ''}
    ${deficitNote(day.deficit)}
    <div class="xsmall muted mt8">目標は体重と${day.targets.dayType === 'rest' ? '休養日' : 'その日の練習内容'}から自動計算（タンパク質 体重×2g、炭水化物は練習量に応じた下限を確保）。</div>
  </div>`;
}

/** 減量計画との連動の説明 */
function deficitNote(d) {
  if (!d) return '';
  if (d.kgPerWeek === 0) return '<div class="xsmall muted mt8">⚖️ 減量計画は今「維持」の期間なので、カロリーは維持量にしています。</div>';
  let text = `⚖️ 減量計画（週 ${d.kgPerWeek}kg）に合わせて、1日 約${d.kcal}kcal 控えめにしています`;
  if (d.ahead) text += `。計画より先に減っているので、赤字を半分にしています（計画では今 ${d.planWeight}kg）`;
  else if (d.capped) text += `。計画どおりだと約${d.neededKcal}kcal 必要ですが、練習の質を守るため上限の ${d.kcal}kcal にしています`;
  return `<div class="xsmall muted mt8">${text}。きつい練習の日は少なめ、休養日は多めに配分します。</div>`;
}

function slotCard(slot, label, meals) {
  const t = sumNutrients(meals);
  return `<div class="card">
    <div class="card-title">${esc(label)} ${meals.length ? `<span class="muted">${t.kcal}kcal · P${t.protein}g</span>` : ''}
      <button class="btn btn-ghost btn-sm" data-act="add" data-slot="${slot}">＋ 追加</button></div>
    ${meals.map((m) => `<div class="list-item clickable" data-meal="${esc(m.id)}">
        <div class="main"><div class="title">${esc(m.name)} <span class="muted small">${esc(m.amount)}</span></div>
        <div class="meta">${m.kcal}kcal · P${m.protein} F${m.fat} C${m.carbs} · 塩${m.salt}g</div></div><span class="muted">›</span></div>`).join('') || '<div class="xsmall muted">記録なし</div>'}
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
