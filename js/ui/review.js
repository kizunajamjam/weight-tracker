// 週の振り返り（「計画」タブの「振り返り」と、月・火曜のホームのカード）
import { esc, toneChip, fmtKg, signed, openSheet } from './dom.js';
import { icon } from './icons.js';
import { buildWeeklyReview } from '../core/review.js';
import { nutritionDay } from '../core/summary.js';
import { RATE_LEVELS } from '../core/weight.js';
import { fmtDuration } from '../core/running.js';
import { PLAN_TYPES } from '../core/config.js';
import { termBtn } from '../core/glossary.js';
import { addDays, weekStart, formatShort, formatMD, dayOfWeek } from '../core/date.js';

const ui = { week: null };

function build(ctx, week) {
  const today = ctx.today();
  return buildWeeklyReview(ctx.repo.state, week, today, (d) => nutritionDay(ctx.repo.state, d, today));
}

/** 既定は先週（終わった週）。月曜日はまだ今週のデータがないため */
function defaultWeek(today) {
  return addDays(weekStart(today), -7);
}

export function renderReview(root, ctx) {
  const today = ctx.today();
  ui.week ??= defaultWeek(today);
  const rv = build(ctx, ui.week);
  const thisWeek = weekStart(today);
  const stat = (label, val, sub = '') => `<div class="stat"><div class="lbl">${label}</div><div class="val" style="font-size:18px">${val}</div><div class="sub">${sub}</div></div>`;
  const w = rv.weight;
  const lv = w.level ? RATE_LEVELS[w.level] : null;
  root.innerHTML = `
    <div class="card">
      <div class="row between">
        <button class="btn btn-ghost btn-sm" data-act="rv-prev" aria-label="前の週">‹</button>
        <div class="center"><strong>${esc(formatShort(rv.from))}〜${esc(formatShort(rv.to))}</strong>
          <div class="xsmall muted">${rv.complete ? '週の振り返り' : '今週（途中）'}</div></div>
        <button class="btn btn-ghost btn-sm" data-act="rv-next" ${rv.from >= thisWeek ? 'disabled' : ''} aria-label="次の週">›</button>
      </div>
    </div>
    <div class="card">
      <div class="card-title">来週に向けて</div>
      ${rv.points.map((p) => `<div class="notice tone-${p.tone}">${esc(p.text)}</div>`).join('') || '<div class="small muted">記録が増えると、ここにアドバイスが出ます。</div>'}
    </div>
    <div class="card">
      <div class="card-title">体重 ${lv ? toneChip(lv.tone, lv.label) : ''}</div>
      <div class="stats three">
        ${stat('週平均', w.avg != null ? `${fmtKg(w.avg)}<span class="unit">kg</span>` : '--', `${w.n}日分`)}
        ${stat('前週比', w.change != null ? `${signed(w.change)}<span class="unit">kg</span>` : '--', w.lossPct != null ? `${w.lossPct}%/週` : '')}
        ${stat('計画との差', w.vsPlan != null ? `${signed(w.vsPlan)}<span class="unit">kg</span>` : '--', w.planned != null ? `計画 ${fmtKg(w.planned)}kg` : '')}
      </div>
    </div>
    <div class="card">
      <div class="card-title">練習</div>
      <div class="stats three">
        ${stat('距離', `${rv.plan.actualKm}<span class="unit">km</span>`, `予定 ${rv.plan.targetKm}km`)}
        ${stat('達成率', rv.plan.pct != null ? `${rv.plan.pct}<span class="unit">%</span>` : '--', `ラン ${rv.plan.actualRuns}回`)}
        ${stat('楽な強度', rv.intensity ? `${rv.intensity.easy}<span class="unit">%</span>` : '--', rv.intensity ? `${rv.intensity.by === 'avgHr' ? `平均心拍 ${rv.intensity.easyMax}拍まで` : 'Z1〜2'}（目安75%以上）` : '心拍の基準が未設定')}
      </div>
      <div class="row wrap small mt8"><span>${icon('strength')}筋トレ ${rv.strength}回</span><span>${icon('stretch')}ストレッチ ${rv.stretchDays}日</span>${rv.soccer ? `<span>${icon('soccer')}サッカー ${rv.soccer}回</span>` : ''}</div>
      ${rv.skipped.length ? `<div class="xsmall muted mt8">中止: ${rv.skipped.map((x) => `${esc(formatShort(x.date))} ${esc(x.title)}（${esc(x.reason)}）`).join('、')}</div>` : ''}
    </div>
    <div class="card">
      <div class="card-title">回復</div>
      <div class="stats">
        ${stat('平均睡眠', rv.recovery.sleep != null ? `${rv.recovery.sleep}<span class="unit">時間</span>` : '--')}
        ${stat(`HRV（平均）${termBtn('hrv')}`, rv.recovery.hrv != null ? `${rv.recovery.hrv}<span class="unit">ms</span>` : '--', rv.recovery.hrvPrev != null ? `前週 ${rv.recovery.hrvPrev}ms` : '')}
        ${stat(`安静時心拍${termBtn('restingHr')}`, rv.recovery.restingHr != null ? `${rv.recovery.restingHr}<span class="unit">拍</span>` : '--')}
        ${stat('歩数（平均）', rv.recovery.steps != null ? `${rv.recovery.steps.toLocaleString()}<span class="unit">歩</span>` : '--')}
      </div>
    </div>
    <div class="card">
      <div class="card-title">食事・走力</div>
      <div class="small">${rv.meals.loggedDays ? `食事を記録した日 ${rv.meals.loggedDays}日 · 目標に対して タンパク質 ${rv.meals.protein}% · 炭水化物 ${rv.meals.carbs}% · カロリー ${rv.meals.kcal}%` : '食事の記録はありません（記録は任意です）。'}</div>
      <div class="small mt8">${rv.fitness ? `推定ハーフ ${fmtDuration(rv.fitness.halfTimeSec)}${rv.fitness.changeSec != null ? `（前週比 ${rv.fitness.changeSec > 0 ? '+' : ''}${Math.round(rv.fitness.changeSec)}秒）` : ''}` : '走力の推定はまだありません。'}</div>
    </div>
    <div class="card">
      <div class="card-title">来週の予定（${esc(rv.next.phase)}・${rv.next.targetKm}km）</div>
      ${rv.next.key.map((k) => `<div class="row small mb8"><span class="type-badge" style="background:${PLAN_TYPES[k.type]?.color ?? '#64748b'}">${esc(k.label)}</span><span>${esc(formatMD(k.date))} ${esc(k.title)}${k.type !== 'soccer' && k.distanceKm ? ` ${k.distanceKm}km` : ''}</span></div>`).join('') || '<div class="small muted">予定はありません</div>'}
    </div>`;
  root.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'rv-prev') { ui.week = addDays(rv.from, -7); renderReview(root, ctx); }
    else if (act === 'rv-next' && rv.from < thisWeek) { ui.week = addDays(rv.from, 7); renderReview(root, ctx); }
  };
}

/** 月・火曜のホームに出す「先週の振り返り」カード（それ以外の曜日は出さない） */
export function reviewHomeCard(ctx) {
  const today = ctx.today();
  if (![1, 2].includes(dayOfWeek(today))) return '';
  const rv = build(ctx, defaultWeek(today));
  if (!rv.plan.actualRuns && rv.weight.avg == null) return '';
  return `<div class="card">
    <div class="card-title">先週の振り返り <button class="link" data-act="goto-review">くわしく ›</button></div>
    <div class="row wrap small"><span>体重 ${rv.weight.change != null ? `${signed(rv.weight.change)}kg` : '--'}</span><span>ラン ${rv.plan.targetKm ? `${rv.plan.actualKm}/${rv.plan.targetKm}km` : `${rv.plan.actualKm}km`}</span>${rv.recovery.sleep != null ? `<span>睡眠 ${rv.recovery.sleep}h</span>` : ''}</div>
    ${rv.points[0] ? `<div class="notice tone-${rv.points[0].tone}">${esc(rv.points[0].text)}</div>` : ''}
  </div>`;
}

export function setReviewWeek(week) { ui.week = week; }

// ---------------- 週次レポート（週の最初にアプリを開いたとき1回だけ自動で表示） ----------------

function reportHtml(rv) {
  const w = rv.weight;
  const line = (icon, label, value) => `<div class="sum-row" style="cursor:default"><span class="sum-ico">${icon}</span><span class="sum-label">${label}</span><span class="sum-val">${value}</span></div>`;
  return `
    <div class="xsmall muted mb8">${esc(formatShort(rv.from))}〜${esc(formatShort(rv.to))}</div>
    ${rv.points.map((p) => `<div class="notice tone-${p.tone}">${esc(p.text)}</div>`).join('') || '<div class="small muted">特に気になる点はありません。この調子で！</div>'}
    <div class="mt12">
      ${line(icon('scale'), '体重', w.change != null ? `${signed(w.change)}kg <span class="muted">· 週平均 ${fmtKg(w.avg)}kg</span>` : '<span class="muted">記録不足</span>')}
      ${line(icon('run'), '練習', `${rv.plan.actualKm}${rv.plan.targetKm ? ` / ${rv.plan.targetKm}` : ''}km <span class="muted">· ${rv.plan.actualRuns}回${rv.plan.pct != null && rv.plan.targetKm ? ` · 達成率 ${rv.plan.pct}%` : ''}</span>`)}
      ${line(icon('sleep'), '回復', `${rv.recovery.sleep != null ? `睡眠 ${rv.recovery.sleep}h` : '<span class="muted">睡眠 --</span>'}${rv.recovery.hrv != null ? ` <span class="muted">· HRV ${rv.recovery.hrv}ms</span>` : ''}`)}
    </div>
    <div class="card-title mt12">今週の予定（${esc(rv.next.phase)}・${rv.next.targetKm}km）</div>
    ${rv.next.key.map((k) => `<div class="row small mb8"><span class="type-badge" style="background:${PLAN_TYPES[k.type]?.color ?? '#64748b'}">${esc(k.label)}</span><span>${esc(formatMD(k.date))} ${esc(k.title)}${k.type !== 'soccer' && k.distanceKm ? ` ${k.distanceKm}km` : ''}</span></div>`).join('') || '<div class="small muted">予定はありません</div>'}
    <button class="btn btn-primary btn-block mt12" data-close>OK</button>`;
}

/** 先週のレポートを開く */
export function openWeeklyReport(ctx) {
  const rv = build(ctx, defaultWeek(ctx.today()));
  openSheet('先週のレポート', reportHtml(rv));
}

/**
 * 週の最初にアプリを開いたとき、先週のレポートを1回だけ表示する。
 * 先週に記録がない（使い始めたばかり）ときは表示しない。表示した週は同期データに記録する（他の端末でも出さない）。
 */
export function maybeShowWeeklyReport(ctx) {
  const today = ctx.today();
  const week = weekStart(today);
  const st = ctx.repo.state;
  if (st.meta.reportShownWeek === week || document.querySelector('.sheet-overlay')) return;
  const from = addDays(week, -7);
  const hasData = st.runs.some((r) => r.date >= from && r.date < week) || Object.keys(st.weights).some((d) => d >= from && d < week);
  if (!hasData) return;
  ctx.repo.markReportShown(week);
  openWeeklyReport(ctx);
}
