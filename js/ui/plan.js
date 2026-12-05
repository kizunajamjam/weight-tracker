// トレーニング計画画面（週表示 / カレンダー表示）
import { esc, segHtml, bindSeg, toneChip, iconChip, openSheet, toast } from './dom.js';
import { icon } from './icons.js';
import { openRunForm, openSessionForm, openSkipForm, runLine } from './forms.js';
import { openStrengthForm, strengthLine } from './careForms.js';
import { PLAN_TYPES, SKIP_REASONS } from '../core/config.js';
import { weekPlanSummary, sessionStatus, effectiveSession, STATUS_LABELS, phaseFor, weeksBeforeRace } from '../core/plan.js';
import { fmtPace } from '../core/running.js';
import { trainingZones, paceRangeFor, hrRangeFor } from '../core/fitness.js';
import { describeChanges } from '../core/soccer.js';
import { workoutSteps } from '../core/workout.js';
import { weekStrengthPlan, STRENGTH_MENUS, menuProgress, strengthToday } from '../core/strengthPlan.js';
import { stepsHtml, strengthPlanHtml } from './planExtras.js';
import { termBtn, termKeyFor } from '../core/glossary.js';
import { openExerciseGuide } from './exerciseGuide.js';
import { startStrengthGuide } from './workoutPlayer.js';
import { openRunGuide } from './runGuide.js';
import { addDays, diffDays, weekStart, formatShort, formatMD, dowJa, dayOfWeek, monthStart, daysInMonth, addMonths } from '../core/date.js';

const ui = { view: 'week', anchor: null, month: null, tz: null, soccerMsg: null, raceDate: null, pastOpen: false };

/** 他の画面から表示を切り替える（例: ホームの「先週の振り返り」） */
export function setPlanView(view) { ui.view = view; }

export function renderPlan(root, ctx) {
  const today = ctx.today();
  ui.anchor ??= weekStart(today);
  ui.month ??= monthStart(today);
  const s = ctx.repo.state.settings;
  ui.tz = trainingZones(ctx.repo.state, today);
  ui.raceDate = s.race.date;
  const wb = weeksBeforeRace(ui.view === 'week' ? ui.anchor : today, s.race.date);
  root.innerHTML = `
    <div class="row between mb8">
      ${segHtml('view', [{ value: 'week', label: '週' }, { value: 'month', label: 'カレンダー' }], ui.view, { tabs: true })}
      <div style="text-align:right">${toneChip('info', phaseFor(ui.view === 'week' ? ui.anchor : today, s.race.date))}
        ${wb > 0 ? `<div class="xsmall muted">大会まで${wb}週</div>` : ''}</div>
    </div>
    ${ui.view === 'month' ? monthView(ctx, today) : weekView(ctx, today)}
    ${soccerCard(ctx, today)}
    <details class="card more">
      <summary class="small">計画について・再生成</summary>
      <div class="small mt8">主練習は週4回（ポイント練習1・ジョグ2・ロング走1）＋余裕がある週は任意の短いランを1回。ハードな練習が連日にならないよう配置しています。
      痛みや強い疲労があるときは、ホーム画面の「調整を適用」で軽くするか休みましょう。</div>
      <div class="btn-row"><button class="btn btn-ghost btn-sm" data-act="regen">計画を再生成</button></div>
      <div class="xsmall muted mt4">再生成しても、過去・記録済み・手動で編集した予定は残ります。</div>
    </details>`;

  root.querySelector('[data-seg="view"]') && bindSeg(root.querySelector('[data-seg="view"]'), (v) => { ui.view = v || 'week'; renderPlan(root, ctx); });
  // 同じ要素に描き直すことがあるため、addEventListener ではなく onclick で1つだけにする
  root.onclick = (e) => onClick(e, root, ctx, today);
  // 過ぎた日を開いたかどうかを、描き直しても保つ
  root.querySelector('[data-past-days]')?.addEventListener('toggle', (e) => { ui.pastOpen = e.target.open; });
}

/** サッカーの予定（貼り付けで取り込み・一覧） */
function soccerCard(ctx, today) {
  const matches = ctx.repo.state.planSessions.filter((s) => s.type === 'soccer' && s.date >= today);
  const raceDate = ctx.repo.state.settings.race.date;
  return `<div class="card">
    <div class="card-title">${icon('soccer')}サッカーの予定 <button class="link" data-act="add-soccer">＋ 1件追加</button></div>
    ${matches.map((m) => `<div class="list-item clickable" data-act="edit" data-id="${m.id}">
        <div class="main"><div class="title">${esc(formatMD(m.date))} ${esc(m.title)}</div>
        ${diffDays(m.date, raceDate) >= 0 && diffDays(m.date, raceDate) <= 10 ? `<div class="xsmall" style="color:var(--tone-warn-fg)">大会の${diffDays(m.date, raceDate)}日前です。捻挫・打撲に注意し、出場時間を調整できるなら相談を</div>` : ''}</div>
        <span class="muted">›</span></div>`).join('') || '<div class="small muted">登録された試合はありません。</div>'}
    ${ui.soccerMsg ? `<div class="notice tone-ok">${ui.soccerMsg}</div>` : ''}
    <details class="more mt8" ${matches.length ? '' : 'open'}><summary>チームの予定表から貼り付けて取り込む</summary>
      <textarea class="mt8" data-soccer-paste rows="4" placeholder="例: 12/13(日) 9時半KO 練習試合 vs ○○　場所:…（1行に1試合）"></textarea>
      <div class="btn-row"><button class="btn btn-primary btn-sm" data-act="import-soccer">取り込む</button></div>
      <div class="xsmall muted mt4">試合の日はランを休みにし、前後のポイント練習・ロング走は同じ週の空いている日へ自動で移します。</div>
    </details>
  </div>`;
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
    case 'strength-done': case 'strength-edit': case 'strength-set': case 'exercise-how': case 'strength-guide': return strengthAction(ctx, el, today);
    case 'import-soccer': {
      const text = root.querySelector('[data-soccer-paste]')?.value ?? '';
      const r = ctx.repo.importSoccer(text);
      if (!r.parsed) { toast('日付（例: 12/13(日)）で始まる行が見つかりませんでした'); return; }
      const lines = describeChanges(r.changes);
      ui.soccerMsg = `${r.added}件を取り込みました${r.skipped ? `（${r.skipped}件は登録済み）` : ''}。${lines.length ? `<br>練習の組み替え:<br>・${lines.map(esc).join('<br>・')}` : ''}`;
      toast(`サッカーの予定を${r.added}件取り込みました`);
      // 取り込みの保存で画面は描き直し済みなので、メッセージを出すためにもう一度描き直す
      return ctx.repo.notify();
    }
    case 'add-soccer': return openSessionForm(ctx, { date: today, type: 'soccer' });
    case 'follow-actual': {
      const on = el.dataset.on === '1';
      if (!on && !confirm('今週から、実績に合わせて減らさず、計画どおりの距離にします。\n先週より大きく増えるので、すね・ふくらはぎ・アキレス腱・膝に痛みが出たら、ここ（または設定）からすぐ戻してください。')) return;
      ctx.repo.setFollowActual(on);
      toast(on ? '実績に合わせて距離を減らします' : '計画どおりの距離に戻しました');
      return;
    }
    case 'regen':
      if (confirm('今日以降の未着手の予定を、現在の設定で作り直しますか？')) { ctx.repo.regeneratePlan(); toast('計画を再生成しました'); }
      return;
    default: return sessionAction(ctx, act, session, date);
  }
}

/** 筋トレの予定の操作（やった・変えて記録・種目のやり方）。扱ったら true */
function strengthAction(ctx, el, today) {
  const act = el.dataset.act;
  if (act === 'exercise-how') { openExerciseGuide(el.dataset.ex); return true; }
  if (act === 'strength-guide') { startStrengthGuide(ctx, el.dataset.menu, today); return true; }
  if (act !== 'strength-done' && act !== 'strength-edit' && act !== 'strength-set') return false;
  const menu = STRENGTH_MENUS[el.dataset.menu];
  if (!menu) return true;
  if (act === 'strength-set') { ctx.repo.stepStrengthSet(menu, today, el.dataset.ex, Number(el.dataset.d)); return true; }
  if (act === 'strength-edit') openStrengthForm(ctx, { date: today, items: menu.items, note: menu.title });
  else { ctx.repo.addStrengthFromMenu(menu, today); toast('筋トレを記録しました'); }
  return true;
}

function sessionAction(ctx, act, session, date) {
  if (act === 'record') openRunForm(ctx, { session, date });
  else if (act === 'skip') openSkipForm(ctx, session);
  else if (act === 'edit') openSessionForm(ctx, { session });
  else if (act === 'add') openSessionForm(ctx, { date });
  else if (act === 'done') { ctx.repo.markSessionDone(session.id); toast('完了にしました'); }
  else if (act === 'run-guide') openRunGuide(session, ui.raceDate, ui.tz?.zones, { hr: ui.tz?.hr, onRecord: () => openRunForm(ctx, { session }) });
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
    ${(() => { const vc = ctx.repo.state.meta.volumeCap; if (vc?.week !== from) return '';
      if (vc.mode === 'off') return `<div class="notice tone-muted" style="margin-top:0">距離は計画どおり（実績に合わせて減らしていません）
        <div class="row mt4"><button class="btn btn-ghost btn-sm" data-act="follow-actual" data-on="1">実績に合わせて減らす</button></div></div>`;
      const tone = vc.mode === 'aggressive' ? 'good' : vc.mode === 'hold' ? 'warn' : 'ok';
      const label = vc.mode === 'aggressive' ? '攻めモード' : vc.mode === 'hold' ? '据え置き' : '通常の増やし方';
      // ひとことだけ出して、理由はたたむ
      const head = vc.applied ? `今週は約${vc.cap}km（先週${vc.prev}kmから・${label}）` : vc.reason ? `今週の距離: ${label}` : '';
      return head ? `<div class="notice tone-${tone}" style="margin-top:0">${vc.mode === 'aggressive' ? icon('fire') : ''}${esc(head)}
        ${vc.reason ? `<details class="more vc-why"><summary class="xsmall">理由</summary><div class="xsmall">${esc(vc.reason)}。${vc.applied ? '先週の実績から無理なく増やせる量に合わせています。' : ''}</div></details>` : ''}
        ${vc.applied ? '<div class="row mt4"><button class="btn btn-ghost btn-sm" data-act="follow-actual" data-on="0">減らさない（元の距離で走る）</button></div>' : ''}</div>` : ''; })()}
    ${daysHtml(ctx, days, today)}
  </div>`;
}

/** 今週は今日がいちばん上。過ぎた日は下にたたむ（ほかの週は月曜から順に） */
function daysHtml(ctx, days, today) {
  if (!days.includes(today)) return days.map((d) => dayRow(ctx, d, today)).join('');
  const past = days.filter((d) => d < today);
  return `${days.filter((d) => d >= today).map((d) => dayRow(ctx, d, today)).join('')}
    ${past.length ? `<details class="more past-days" data-past-days ${ui.pastOpen ? 'open' : ''}><summary>今週の過ぎた日（${past.length > 1 ? `${esc(formatMD(past[0]))}〜${esc(formatMD(past.at(-1)))}・${past.length}日` : esc(formatMD(past[0]))}）</summary>
      ${past.map((d) => dayRow(ctx, d, today)).join('')}</details>` : ''}`;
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
  // 予定とやったこと（実績）を分けて表示する。過ぎた日・終わった予定は、予定を1行にまとめる
  const parts = sessions.map((s) => {
    const st = sessionStatus(s, dayRuns, today);
    // 完了・中止・休養は1行に。未実施・一部だけの日は、記録や中止の理由を入れられるよう、くわしく出す
    return ['done', 'skipped', 'rest'].includes(st) ? planLine(s, st) : sessionBlock(s, dayRuns, date, today);
  });
  if (!sessions.length) parts.push('<div class="small muted">休養日</div>');
  // 今日は、足の痛みがあれば足をかばう形（ランを休む日なら、筋トレだけの日のメニュー）
  const menu = date === today ? strengthToday(ctx.repo.state, today).menu
    : weekStrengthPlan(planSessions, date, ctx.repo.state.settings.race.date).find((x) => x.date === date)?.menu;
  if (menu) {
    const rec = ctx.repo.strengthForMenu(date, menu.key);
    // 予定のメニューの記録がなく、その日に別の筋トレを記録済みなら出さない
    const other = !rec && ctx.repo.state.strength.some((x) => x.date === date);
    // 今日は全部完了でも（たたんで）出し、押しまちがいを戻せるようにする
    if (!other && (date === today || !rec || menuProgress(menu, rec).done < menu.items.length)) parts.push(strengthPlanHtml(menu, { compact: date !== today, record: rec }));
  }
  const daySt = ctx.repo.state.strength.filter((x) => x.date === date);
  const done = dayRuns.length || daySt.length
    ? `<div class="day-sec done-sec"><div class="day-tag">${icon('done')}やったこと</div>${dayRuns.map(runLine).join('')}${daySt.map(strengthLine).join('')}</div>` : '';
  const out = [`<div class="day-sec plan-sec"><div class="day-tag">${icon('calendar')}予定</div>${parts.join('')}</div>`, done];
  const btns = [];
  if (date <= today && !sessions.some((s) => effectiveSession(s).type !== 'rest')) btns.push(`<button class="btn btn-ghost btn-sm" data-act="record" data-date="${date}">＋ ラン</button>`);
  btns.push(`<button class="link" data-act="add" data-date="${date}">＋ 予定</button>`);
  out.push(`<div class="row mt4">${btns.join('')}</div>`);
  return out.join('');
}

/** 予定の1行表示（過ぎた日・終わった予定）。タップで編集 */
function planLine(s, st) {
  const e = effectiveSession(s);
  const t = PLAN_TYPES[e.type];
  const lbl = STATUS_LABELS[st];
  const tone = { done: 'good', partial: 'warn', skipped: 'muted', missed: 'danger' }[st];
  return `<div class="plan-line" data-act="edit" data-id="${s.id}">
    <span class="type-badge outline" style="color:${t.color};border-color:${t.color}">${esc(t.short)}</span>
    <span class="${st === 'skipped' ? 'strike' : ''}">${esc(e.title)}${e.type !== 'rest' && e.type !== 'soccer' ? ` ${e.distanceKm}km` : ''}</span>
    ${tone ? iconChip(tone, lbl.icon, lbl.label) : ''}
    ${st === 'skipped' ? `<span class="xsmall muted">理由: ${esc(SKIP_REASONS[s.skipReason] ?? '')}${s.skipNote ? ` – ${esc(s.skipNote)}` : ''} <button class="link" data-act="clear" data-id="${s.id}">取消</button></span>` : ''}</div>`;
}

function sessionBlock(s, dayRuns, date, today) {
  const e = effectiveSession(s);
  const t = PLAN_TYPES[e.type];
  const st = sessionStatus(s, dayRuns, today);
  const lbl = STATUS_LABELS[st];
  const tone = { done: 'good', partial: 'warn', skipped: 'muted', missed: 'danger' }[st];
  const canRecord = date <= today && e.type !== 'rest' && e.type !== 'soccer' && ['planned', 'missed', 'partial'].includes(st);
  return `<div class="mb8">
    <div class="row wrap"><span class="type-badge outline" style="color:${t.color};border-color:${t.color}">${esc(t.short)}</span>
      <strong class="${st === 'skipped' ? 'strike' : ''}">${esc(e.title)}</strong>${termBtn(termKeyFor(e))}
      ${e.type !== 'rest' && e.type !== 'soccer' ? `<span class="small">${e.distanceKm}km</span>` : ''}
      ${tone ? iconChip(tone, lbl.icon, lbl.label) : ''}</div>
    ${(() => { const pr = paceRangeFor(e, ui.tz); const hr = hrRangeFor(e, ui.tz); return pr || hr ? `<div class="xsmall muted">${pr ? `${fmtPace(pr[0])}〜${fmtPace(pr[1])}/km` : ''}${pr && hr ? ' · ' : ''}${hr ? `${icon('heart')}${hr[0]}〜${hr[1]}拍` : ''}</div>` : ''; })()}
    ${e.detail ? `<div class="xsmall">${esc(e.detail)}</div>` : ''}
    ${st === 'planned' || st === 'missed' ? stepsHtml(workoutSteps(s, ui.raceDate, ui.tz?.zones, ui.tz?.hr), { open: date === today }) : ''}
    ${date === today && st === 'planned' && workoutSteps(s, ui.raceDate, ui.tz?.zones) ? `<button class="btn btn-sm btn-ghost mt4" data-act="run-guide" data-id="${s.id}">${icon('sound')}音声ガイドで走る</button>` : ''}
    ${s.scaledFrom ? `<div class="xsmall muted">今週の実績に合わせて ${s.scaledFrom}km → ${e.distanceKm}km</div>` : ''}
    ${s.moved ? `<div class="xsmall muted">${icon('soccer')}サッカーのため ${esc(formatMD(s.moved.from))} から${s.moved.eased ? '変更' : '移動'}</div>` : ''}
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
    const stIcon = st ? STATUS_LABELS[st].icon : '';
    cells.push(`<div class="cal-cell ${d === today ? 'today' : ''} ${d === settings.race.date ? 'race' : ''}" data-act="day" data-date="${d}">
      <span class="n">${i + 1}</span>
      ${t && e.type !== 'rest' ? `<span class="t" style="background:${t.color}${main.optional ? ';opacity:.55' : ''}">${e.type === 'race' ? icon('flag', { label: '大会' }) : e.distanceKm}</span>` : ''}
      <span class="s">${stIcon ? icon(stIcon) : ''}${ctx.repo.state.strength.some((x) => x.date === d) ? icon('strength') : ''}</span></div>`);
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
      <span>${icon('done')}完了 ${icon('partial')}一部 ${icon('pause')}中止 ${icon('missed')}未実施 ${icon('strength')}筋トレ</span></div>
  </div>`;
}

function openDaySheet(ctx, date, today) {
  const render = (root) => { root.innerHTML = dayContent(ctx, date, today); };
  openSheet(formatMD(date), '<div></div>', (sheet, close) => {
    const body = sheet.querySelector('.sheet-body');
    render(body);
    body.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (el) { close(); if (!strengthAction(ctx, el, today)) sessionAction(ctx, el.dataset.act, el.dataset.id ? ctx.repo.findSession(el.dataset.id) : null, el.dataset.date); return; }
      const runEl = e.target.closest('[data-run]');
      if (runEl) { close(); const run = ctx.repo.state.runs.find((r) => r.id === runEl.dataset.run); if (run) openRunForm(ctx, { run }); }
      const stEl = e.target.closest('[data-strength]');
      if (stEl) { close(); const st = ctx.repo.state.strength.find((x) => x.id === stEl.dataset.strength); if (st) openStrengthForm(ctx, { session: st }); }
    });
  });
}
