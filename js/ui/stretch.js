// ストレッチのメニュー表示（ホームから開くシートと、練習タブ）
import { esc, openSheet, toast } from './dom.js';
import { icon } from './icons.js';
import { ROUTINES, stretchDay, stretchStreak } from '../core/stretch.js';
import { stretchTimeline } from '../core/stretchSession.js';
import { openWorkoutPlayer } from './workoutPlayer.js';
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
    <summary><span class="row between"><span>${icon(done ? 'done' : 'circle')}${esc(r.title)}（${r.minutes}分）<span class="xsmall muted"> ${esc(r.when)}</span></span></span></summary>
    <div class="xsmall muted mb8">${esc(r.note)}</div>
    ${r.items.map((it, i) => `<div class="list-item"><div class="main">
      <div class="title">${i + 1}. ${esc(it.name)} <span class="muted small">${esc(it.amount)}</span></div>
      <div class="meta">${esc(it.how)}（${esc(it.target)}）</div></div></div>`).join('')}
    <div class="row wrap mt8"><button class="btn btn-ghost btn-sm" data-act="stretch-guide" data-id="${id}">${icon('sound')}音声ガイドで始める</button>
      <button class="btn ${done ? 'btn-ghost' : 'btn-primary'} btn-sm" data-act="toggle-stretch" data-id="${id}">${done ? '完了を取り消す' : '✓ 完了'}</button></div>
  </details>`;
}

function dayHtml(day) {
  return day.ids.map((id, i) => routineHtml(id, day.done.includes(id), { open: i === 0 && !day.done.includes(id) })).join('');
}

/** ストレッチの音声ガイド（終わったら、その日のそのメニューを完了にできる） */
export function openStretchGuide(ctx, date, id) {
  const r = ROUTINES[id];
  if (!r) return;
  openWorkoutPlayer({ key: id, title: r.title, items: [] }, {
    timeline: () => stretchTimeline(r),
    simple: true,
    progressKey: `stretch|${date}|${id}`,
    intro: `<div class="small">${esc(r.note)}</div>
      <ul class="how-steps xsmall mt8">
        <li>種目の名前とやり方を読み上げてから、時間を数えます。左右がある種目は自動で切り替えます</li>
        <li>じっと伸ばす種目は、円の動きに合わせて呼吸（4秒吸って、6秒吐く）</li>
        <li>残り3秒でピッ・ピッ・ピッ。マナーモードだと音が出ないことがあります</li>
      </ul>`,
    finishLabel: '完了にする',
    finishToast: 'ストレッチ完了！',
    onFinish: () => { if (!(ctx.repo.state.stretchLog?.[date] ?? []).includes(id)) ctx.repo.toggleStretch(date, id); },
  });
}

/** ホームなどから開く、その日のストレッチ */
export function openStretchSheet(ctx, date) {
  openSheet(`${formatMD(date)} のストレッチ`, '<div data-body></div>', (sheet) => {
    const body = sheet.querySelector('[data-body]');
    const draw = () => { body.innerHTML = dayHtml(stretchForDate(ctx.repo.state, date)); };
    draw();
    body.addEventListener('click', (e) => {
      const g = e.target.closest('[data-act="stretch-guide"]');
      if (g) { openStretchGuide(ctx, date, g.dataset.id); return; }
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
  // アイコン（SVG）は HTML のまま、名前だけをエスケープする
  const label = day.ids.map((id) => `${icon(day.done.includes(id) ? 'done' : 'circle')}${esc(ROUTINES[id].title.replace(/のストレッチ|のモビリティ|のウォームアップ|のクールダウン/, ''))}`).join('　');
  return `<button class="stretch-line" data-act="open-stretch"><span>${icon('stretch')}今日のストレッチ（${day.minutes}分）</span><span class="xsmall">${label} ›</span></button>`;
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
    const g = e.target.closest('[data-act="stretch-guide"]');
    if (g) { openStretchGuide(ctx, today, g.dataset.id); return; }
    const b = e.target.closest('[data-act="toggle-stretch"]');
    if (!b) return;
    if (ctx.repo.toggleStretch(today, b.dataset.id)) toast('ストレッチ完了！');
  };
}
