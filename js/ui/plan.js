// トレーニング計画画面（週表示 / カレンダー表示）
import { esc, segHtml, bindSeg, toneChip, openSheet, toast } from './dom.js';
import { openRunForm, openSessionForm, openSkipForm, runLine } from './forms.js';
import { openStrengthForm, strengthLine } from './careForms.js';
import { PLAN_TYPES, SKIP_REASONS } from '../core/config.js';
import { weekPlanSummary, sessionStatus, effectiveSession, STATUS_LABELS, phaseFor, weeksBeforeRace } from '../core/plan.js';
import { fmtPace } from '../core/running.js';
import { addDays, weekStart, formatShort, formatMD, dowJa, dayOfWeek, monthStart, daysInMonth, addMonths } from '../core/date.js';

const ui = { view: 'week', anchor: null, month: null };

export function renderPlan(root, ctx) {
  const today = ctx.today();
  ui.anchor ??= weekStart(today);
  ui.month ??= monthStart(today);
  const s = ctx.repo.state.settings;
  const wb = weeksBeforeRace(ui.view === 'week' ? ui.anchor : today, s.race.date);
  root.innerHTML = `
    <div class="row between mb8">
      ${segHtml('view', [{ value: 'week', label: '週' }, { value: 'month', label: 'カレンダー' }], ui.view)}
      <div style="text-align:right">${toneChip('info', phaseFor(ui.view === 'week' ? ui.anchor : today, s.race.date))}
        ${wb > 0 ? `<div class="xsmall muted">大会まで${wb}週</div>` : ''}</div>
    </div>
    ${ui.view === 'week' ? weekView(ctx, today) : monthView(ctx, today)}
    <div class="card">
      <div class="card-title">計画について</div>
      <div class="small">主練習は週4回（ポイント練習1・ジョグ2・ロング走1）＋余裕がある週は任意の短いランを1回。ハードな練習が連日にならないよう配置しています。
      痛みや強い疲労があるときは、ホーム画面の「調整を適用」で軽くするか休みましょう。</div>
      <div class="btn-row"><button class="btn btn-ghost btn-sm" data-act="regen">計画を再生成</button></div>
      <div class="xsmall muted mt4">再生成しても、過去・記録済み・手動で編集した予定は残ります。</div>
    </div>`;

  root.querySelector('[data-seg="view"]') && bindSeg(root.querySelector('[data-seg="view"]'), (v) => { ui.view = v || 'week'; renderPlan(root, ctx); });
  root.addEventListener('click', (e) => onClick(e, root, ctx, today));
}

function onClick(e, root, ctx, today) {
  const el = e.target.closest('[data-act]');
  if (!el) {
    const runEl = e.target.closest('[data-run]');
    if (runEl) { const run = ctx.repo.state.runs.find((r) => r.id === runEl.dataset.run); if (run) openRunForm(ctx, { run }); }
    const stEl = e.target.closest('[data-strength]');
    if (stEl) { const st = ctx.repo.state.strength.find((x) => x.id === stEl.dataset.strength); if (st) openStrengthForm(ctx, { session: st }); }
    return;
  }
  const { act, id, date } = el.dataset;
  const session = id ? ctx.repo.findSession(id) : null;
  switch (act) {
    case 'prev': ui.anchor = addDays(ui.anchor, -7); return renderPlan(root, ctx);
    case 'next': ui.anchor = addDays(ui.anchor, 7); return renderPlan(root, ctx);
    case 'this': ui.anchor = weekStart(today); ui.month = monthStart(today); return renderPlan(root, ctx);
    case 'mprev': ui.month = addMonths(ui.month, -1); return renderPlan(root, ctx);
    case 'mnext': ui.month = addMonths(ui.month, 1); return renderPlan(root, ctx);
    case 'day': return openDaySheet(ctx, date, today);
    case 'regen':
      if (confirm('今日以降の未着手の予定を、現在の設定で作り直しますか？')) { ctx.repo.regeneratePlan(); toast('計画を再生成しました'); }
      return;
    default: return sessionAction(ctx, act, session, date);
  }
}

function sessionAction(ctx, act, session, date) {
  if (act === 'record') openRunForm(ctx, { session, date });
  else if (act === 'skip') openSkipForm(ctx, session);
  else if (act === 'edit') openSessionForm(ctx, { session });
  else if (act === 'add') openSessionForm(ctx, { date });
  else if (act === 'done') { ctx.repo.markSessionDone(session.id); toast('完了にしました'); }
  else if (act === 'clear') ctx.repo.clearSessionStatus(session.id);
  else if (act === 'revert') ctx.repo.revertAdjustment(session.id);
}

function weekView(ctx, today) {
  const { planSessions, runs } = ctx.repo.state;
  const from = ui.anchor;
  const sum = weekPlanSummary(planSessions, runs.filter((r) => r.date <= today), from, today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return `<div class="card">
    <div class="row between mb8">
      <button class="btn btn-ghost btn-sm" data-act="prev" aria-label="前の週">‹</button>
      <div class="center"><strong>${esc(formatShort(from))}〜${esc(formatShort(addDays(from, 6)))}</strong>
        ${from !== weekStart(today) ? '<div><button class="link" data-act="this">今週へ</button></div>' : '<div class="xsmall muted">今週</div>'}</div>
      <button class="btn btn-ghost btn-sm" data-act="next" aria-label="次の週">›</button>
    </div>
    <div class="row between small"><span>予定 <strong>${sum.targetKm}km</strong>（${sum.plannedRuns}回${sum.optionalRuns ? `＋任意${sum.optionalRuns}` : ''}）</span>
      <span>実績 <strong>${sum.actualKm}km</strong>（${sum.actualRuns}回）</span></div>
    <div class="prog ${sum.pct >= 100 ? 'green' : ''}"><div style="width:${Math.min(100, sum.pct ?? 0)}%"></div></div>
    <div class="xsmall muted mb8">達成率 ${sum.pct ?? '--'}%</div>
    ${days.map((d) => dayRow(ctx, d, today)).join('')}
  </div>`;
}

function dayRow(ctx, date, today) {
  const dow = dayOfWeek(date);
  const color = dow === 0 ? 'var(--red)' : dow === 6 ? 'var(--blue)' : 'inherit';
  return `<div class="day-row ${date === today ? 'today' : ''}">
    <div class="day-col"><div class="d" style="color:${color}">${+date.slice(8)}</div><div class="w">${dowJa(date)}</div></div>
    <div class="grow">${dayContent(ctx, date, today)}</div>
  </div>`;
}

/** その日の予定・実績・操作ボタン */
function dayContent(ctx, date, today) {
  const { planSessions, runs } = ctx.repo.state;
  const sessions = planSessions.filter((s) => s.date === date);
  const dayRuns = runs.filter((r) => r.date === date);
  const parts = sessions.map((s) => sessionBlock(s, dayRuns, date, today));
  if (!sessions.length) parts.push('<div class="small muted">休養日</div>');
  if (dayRuns.length) parts.push(`<div class="mt4">${dayRuns.map(runLine).join('')}</div>`);
  const daySt = ctx.repo.state.strength.filter((x) => x.date === date);
  if (daySt.length) parts.push(`<div class="mt4">${daySt.map(strengthLine).join('')}</div>`);
  const btns = [];
  if (date <= today && !sessions.some((s) => effectiveSession(s).type !== 'rest')) btns.push(`<button class="btn btn-ghost btn-sm" data-act="record" data-date="${date}">＋ ラン</button>`);
  btns.push(`<button class="link" data-act="add" data-date="${date}">＋ 予定</button>`);
  parts.push(`<div class="row mt4">${btns.join('')}</div>`);
  return parts.join('');
}

function sessionBlock(s, dayRuns, date, today) {
  const e = effectiveSession(s);
  const t = PLAN_TYPES[e.type];
  const st = sessionStatus(s, dayRuns, today);
  const lbl = STATUS_LABELS[st];
  const tone = { done: 'good', partial: 'warn', skipped: 'muted', missed: 'danger' }[st];
  const canRecord = date <= today && e.type !== 'rest' && ['planned', 'missed', 'partial'].includes(st);
  return `<div class="mb8">
    <div class="row wrap"><span class="type-badge" style="background:${t.color}">${esc(t.short)}</span>
      <strong class="${st === 'skipped' ? 'strike' : ''}">${esc(e.title)}</strong>
      ${e.type !== 'rest' ? `<span class="small">${e.distanceKm}km</span>` : ''}
      ${tone ? toneChip(tone, `${lbl.icon} ${lbl.label}`) : ''}</div>
    ${e.paceRange ? `<div class="xsmall muted">${fmtPace(e.paceRange[0])}〜${fmtPace(e.paceRange[1])}/km</div>` : ''}
    ${e.detail ? `<div class="xsmall">${esc(e.detail)}</div>` : ''}
    ${s.adjustment?.applied ? `<div class="xsmall muted">体調に合わせて調整（元: ${esc(s.title)} ${s.distanceKm}km） <button class="link" data-act="revert" data-id="${s.id}">戻す</button></div>` : ''}
    ${st === 'skipped' ? `<div class="xsmall muted">理由: ${esc(SKIP_REASONS[s.skipReason] ?? '')}${s.skipNote ? ` – ${esc(s.skipNote)}` : ''} <button class="link" data-act="clear" data-id="${s.id}">取消</button></div>` : ''}
    <div class="row mt4">
      ${canRecord ? `<button class="btn btn-primary btn-sm" data-act="record" data-id="${s.id}">記録</button>` : ''}
      ${date <= today && st !== 'done' && st !== 'skipped' && e.type !== 'rest' ? `<button class="btn btn-ghost btn-sm" data-act="skip" data-id="${s.id}">中止</button>` : ''}
      ${st === 'partial' ? `<button class="btn btn-ghost btn-sm" data-act="done" data-id="${s.id}">完了扱い</button>` : ''}
      <button class="link" data-act="edit" data-id="${s.id}">編集</button>
    </div>
  </div>`;
}

function monthView(ctx, today) {
  const { planSessions, runs, settings } = ctx.repo.state;
  const first = ui.month;
  const n = daysInMonth(first);
  const lead = (dayOfWeek(first) + 6) % 7; // 月曜始まり
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="cal-cell empty"></div>');
  for (let i = 0; i < n; i++) {
    const d = addDays(first, i);
    const ss = planSessions.filter((s) => s.date === d);
    const rs = runs.filter((r) => r.date === d);
    const main = ss.find((s) => !s.optional) ?? ss[0];
    const e = main ? effectiveSession(main) : null;
    const t = e ? PLAN_TYPES[e.type] : null;
    const st = main ? sessionStatus(main, rs, today) : rs.length ? 'done' : null;
    const icon = st ? STATUS_LABELS[st].icon : '';
    cells.push(`<div class="cal-cell ${d === today ? 'today' : ''} ${d === settings.race.date ? 'race' : ''}" data-act="day" data-date="${d}">
      <span class="n">${i + 1}</span>
      ${t && e.type !== 'rest' ? `<span class="t" style="background:${t.color}${main.optional ? ';opacity:.55' : ''}">${e.type === 'race' ? '🏁' : e.distanceKm}</span>` : ''}
      <span class="s">${icon}${ctx.repo.state.strength.some((x) => x.date === d) ? '💪' : ''}</span></div>`);
  }
  return `<div class="card">
    <div class="row between mb8">
      <button class="btn btn-ghost btn-sm" data-act="mprev" aria-label="前の月">‹</button>
      <strong>${first.slice(0, 4)}年 ${+first.slice(5, 7)}月</strong>
      <button class="btn btn-ghost btn-sm" data-act="mnext" aria-label="次の月">›</button>
    </div>
    <div class="cal-head">${['月', '火', '水', '木', '金', '土', '日'].map((x) => `<span>${x}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div>
    <div class="row wrap mt8 xsmall muted">${['easy', 'long', 'threshold', 'interval', 'recovery', 'race'].map((k) => `<span><span class="type-badge" style="background:${PLAN_TYPES[k].color}">${PLAN_TYPES[k].short}</span></span>`).join('')}
      <span>✅完了 🔶一部 ⏸中止 ❌未実施 💪筋トレ</span></div>
  </div>`;
}

function openDaySheet(ctx, date, today) {
  const render = (root) => { root.innerHTML = dayContent(ctx, date, today); };
  openSheet(formatMD(date), '<div></div>', (sheet, close) => {
    const body = sheet.querySelector('.sheet-body');
    render(body);
    body.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (el) { close(); sessionAction(ctx, el.dataset.act, el.dataset.id ? ctx.repo.findSession(el.dataset.id) : null, el.dataset.date); return; }
      const runEl = e.target.closest('[data-run]');
      if (runEl) { close(); const run = ctx.repo.state.runs.find((r) => r.id === runEl.dataset.run); if (run) openRunForm(ctx, { run }); }
      const stEl = e.target.closest('[data-strength]');
      if (stEl) { close(); const st = ctx.repo.state.strength.find((x) => x.id === stEl.dataset.strength); if (st) openStrengthForm(ctx, { session: st }); }
    });
  });
}
