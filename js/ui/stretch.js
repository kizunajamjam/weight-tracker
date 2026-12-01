// ストレッチのメニュー表示（ホームから開くシートと、練習タブ）
import { esc, openSheet, toast } from './dom.js';
import { ROUTINES, stretchDay, stretchStreak } from '../core/stretch.js';
import { sessionsOn, effectiveSession } from '../core/plan.js';
import { addDays, formatMD, dateRange } from '../core/date.js';

/** その日の予定（調整後）から、ストレッチのメニューを決める */
export function stretchForDate(state, date) {
  const ss = sessionsOn(state.planSessions, date);
  const main = effectiveSession(ss.find((s) => !s.optional) ?? ss[0] ?? null);
  const ranToday = state.runs.some((r) => r.date === date);
  return stretchDay(state.stretchLog, date, main?.type ?? null, { ranToday });
}

function routineHtml(id, done, { open = false } = {}) {
  const r = ROUTINES[id];
  return `<details class="more st-routine" ${open ? 'open' : ''}>
    <summary><span class="row between"><span>${done ? '✅' : '⬜'} ${esc(r.title)}（${r.minutes}分）<span class="xsmall muted"> ${esc(r.when)}</span></span></span></summary>
    <div class="xsmall muted mb8">${esc(r.note)}</div>
    ${r.items.map((it, i) => `<div class="list-item"><div class="main">
      <div class="title">${i + 1}. ${esc(it.name)} <span class="muted small">${esc(it.amount)}</span></div>
      <div class="meta">${esc(it.how)}（${esc(it.target)}）</div></div></div>`).join('')}
    <button class="btn ${done ? 'btn-ghost' : 'btn-primary'} btn-sm mt8" data-act="toggle-stretch" data-id="${id}">${done ? '完了を取り消す' : '✓ 完了'}</button>
  </details>`;
}

function dayHtml(day) {
  return day.ids.map((id, i) => routineHtml(id, day.done.includes(id), { open: i === 0 && !day.done.includes(id) })).join('');
}

/** ホームなどから開く、その日のストレッチ */
export function openStretchSheet(ctx, date) {
  openSheet(`${formatMD(date)} のストレッチ`, '<div data-body></div>', (sheet) => {
    const body = sheet.querySelector('[data-body]');
    const draw = () => { body.innerHTML = dayHtml(stretchForDate(ctx.repo.state, date)); };
    draw();
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act="toggle-stretch"]');
      if (!b) return;
      const on = ctx.repo.toggleStretch(date, b.dataset.id);
      if (on) toast('ストレッチ完了！');
      draw();
    });
  });
}

/** ホームの1行表示 */
export function stretchLine(state, date) {
  const day = stretchForDate(state, date);
  const label = day.ids.map((id) => `${day.done.includes(id) ? '✅' : '⬜'} ${ROUTINES[id].title.replace(/のストレッチ|のモビリティ|のウォームアップ|のクールダウン/, '')}`).join('　');
  return `<button class="stretch-line" data-act="open-stretch"><span>🧘 今日のストレッチ（${day.minutes}分）</span><span class="xsmall">${esc(label)} ›</span></button>`;
}

/** 練習タブ: 今日のメニュー＋すべてのメニュー */
export function renderStretchTab(root, ctx) {
  const today = ctx.today();
  const state = ctx.repo.state;
  const day = stretchForDate(state, today);
  const week = stretchStreak(state.stretchLog, dateRange(addDays(today, -6), today));
  root.innerHTML = `
    <div class="card">
      <div class="card-title">今日のメニュー（${day.minutes}分） <span class="chip tone-${week >= 5 ? 'good' : 'muted'}">直近7日で ${week}日</span></div>
      <div data-today>${dayHtml(day)}</div>
    </div>
    <div class="card"><div class="card-title">すべてのメニュー</div>
      ${Object.keys(ROUTINES).map((id) => routineHtml(id, day.done.includes(id))).join('')}
      <div class="xsmall muted mt8">痛みが出るストレッチは中止してください。痛みが続く場合は医療機関へ。</div>
    </div>`;
  root.onclick = (e) => {
    const b = e.target.closest('[data-act="toggle-stretch"]');
    if (!b) return;
    if (ctx.repo.toggleStretch(today, b.dataset.id)) toast('ストレッチ完了！');
  };
}
