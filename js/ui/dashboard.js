// ダッシュボード（今日やることが最初に分かる構成）
import { esc, fmtKg, signed, toneChip, toast } from './dom.js';
import { renderChart, dateAxis, GRID, TICK } from './charts.js';
import { openRunForm, openSkipForm, runLine } from './forms.js';
import { buildDashboard } from '../core/summary.js';
import { PLAN_TYPES } from '../core/config.js';
import { RATE_LEVELS, movingAverage, planWeightAt } from '../core/weight.js';
import { READINESS_LEVELS } from '../core/readiness.js';
import { STATUS_LABELS } from '../core/plan.js';
import { DAY_TYPE_LABELS } from '../core/nutrition.js';
import { fmtPace, fmtDuration } from '../core/running.js';
import { formatMD, formatYMD, addDays, dateRange, formatShort } from '../core/date.js';
import { ValidationError } from '../data/repo.js';

export function renderDashboard(root, ctx) {
  const today = ctx.today();
  const vm = buildDashboard(ctx.repo.state, today);
  root.innerHTML = `
    <div class="small muted mb8">${esc(formatMD(today))}</div>
    ${raceCard(vm)}
    ${trainingCard(vm)}
    ${weightCard(vm)}
    ${weekCard(vm)}
    ${nutritionCard(vm)}
    ${conditionCard(vm)}
  `;
  bind(root, ctx, vm);
  drawWeightMini(ctx, vm);
}

function raceCard({ race }) {
  const label = race.daysToRace > 0 ? `<span class="big">${race.daysToRace}</span><span class="unit">日</span>` : race.daysToRace === 0 ? '<span class="big">今日！</span>' : '<span class="mid">大会終了</span>';
  return `<div class="card"><div class="row between">
      <div><div class="xsmall muted">${esc(race.name)}まで</div>${label}</div>
      <div style="text-align:right">
        ${toneChip('info', race.phase)}
        <div class="xsmall muted mt4">${esc(formatYMD(race.date))} · 目標 ${fmtDuration(race.targetTimeSec)}切り</div>
        <div class="xsmall muted">目標ペース ${fmtPace(race.targetTimeSec / race.distanceKm)}/km</div>
      </div></div></div>`;
}

function paceText(range) {
  return range ? `${fmtPace(range[0])}〜${fmtPace(range[1])}/km` : '';
}

function trainingCard(vm) {
  const { training, readiness, adjustment } = vm;
  const rl = READINESS_LEVELS[readiness.level];
  const s = training.session;
  const e = training.effective;
  let body;
  if (!s || e.type === 'rest') {
    body = `<div class="mid">🛌 休養日</div>
      <div class="small muted mt4">ストレッチ・軽い筋トレ・睡眠を優先。${s?.adjustment?.applied ? '（体調に合わせて休養に変更済み）' : ''}</div>`;
  } else {
    const t = PLAN_TYPES[e.type];
    const st = STATUS_LABELS[training.status];
    body = `<div class="row wrap"><span class="type-badge" style="background:${t.color}">${esc(t.short)}</span>
        <span class="mid">${esc(e.title)}</span>${training.status !== 'planned' ? toneChip(training.status === 'done' ? 'good' : 'muted', `${st.icon} ${st.label}`) : ''}</div>
      <div class="row mt4"><span class="big">${e.distanceKm}</span><span class="unit">km</span>
        ${e.paceRange ? `<span class="small muted" style="margin-left:8px">${paceText(e.paceRange)}</span>` : ''}</div>
      ${e.detail ? `<div class="small mt4">${esc(e.detail)}</div>` : ''}
      ${s.optional ? '<div class="xsmall muted mt4">任意の練習です。疲れていれば休みましょう。</div>' : ''}`;
  }
  let adj = '';
  if (adjustment) {
    adj = `<div class="notice tone-${rl.tone}"><strong>体調に合わせた調整案:</strong> ${esc(adjustment.to.title)}${adjustment.to.distanceKm ? ` ${adjustment.to.distanceKm}km` : ''}<br>
      <span class="xsmall">${esc(adjustment.reason)}</span>
      <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="apply-adj">調整を適用</button></div></div>`;
  } else if (s?.adjustment?.applied) {
    adj = `<div class="notice tone-muted">調整済み（元の予定: ${esc(s.title)} ${s.distanceKm}km）
      <button class="link" data-act="revert-adj">元に戻す</button></div>`;
  }
  let actions = '';
  if (s && e.type !== 'rest' && training.status === 'planned') {
    actions = `<div class="btn-row"><button class="btn btn-primary" data-act="record-session">✓ 完了を記録</button>
      <button class="btn btn-ghost" data-act="skip-session">中止</button></div>`;
  } else if (s && training.status === 'skipped') {
    actions = `<div class="small muted mt8">中止理由を記録済み <button class="link" data-act="clear-status">取り消す</button></div>`;
  } else {
    actions = `<div class="btn-row"><button class="btn btn-ghost" data-act="record-free">＋ ランを記録</button></div>`;
  }
  const done = training.runsToday.length ? `<div class="mt8">${training.runsToday.map(runLine).join('')}</div>` : '';
  const others = training.others.length ? `<div class="xsmall muted mt8">ほかの予定: ${training.others.map((o) => esc(o.title)).join('、')}</div>` : '';
  return `<div class="card hero" style="border-color:${s && e.type !== 'rest' ? PLAN_TYPES[e.type].color : 'var(--border)'}">
    <div class="card-title">今日のトレーニング <span class="chip tone-${rl.tone}">${rl.icon} ${esc(rl.label)}</span></div>
    ${body}${adj}${actions}${done}${others}</div>`;
}

function weightCard({ weight: w }) {
  const rate = w.rateLevel ? RATE_LEVELS[w.rateLevel] : null;
  const input = w.todayWeight == null
    ? `<form class="row mt8" data-form="quick-weight" novalidate>
        <input class="big-input" type="number" name="weight" inputmode="decimal" step="0.1" placeholder="${fmtKg(w.latest?.weight ?? 70)}" aria-label="今日の体重">
        <span class="muted">kg</span><button class="btn btn-primary" type="submit">記録</button></form>
       <div class="err small" data-err="weight" style="color:var(--red)"></div>`
    : '';
  return `<div class="card">
    <div class="card-title">体重 <button class="link" data-goto="graph">詳細 ›</button></div>
    <div class="stats">
      <div class="stat"><div class="lbl">現在（${w.latest ? esc(formatShort(w.latest.date)) : '未記録'}）</div><div class="val">${fmtKg(w.latest?.weight)}<span class="unit">kg</span></div></div>
      <div class="stat"><div class="lbl">直近7日平均</div><div class="val">${fmtKg(w.avg7?.avg)}<span class="unit">kg</span></div>
        <div class="sub">${w.avg7 ? `${w.avg7.n}日分` : ''}${w.weekChange != null ? ` · 前週比 ${signed(w.weekChange)}` : ''}</div></div>
      <div class="stat"><div class="lbl">目標体重</div><div class="val" style="color:var(--green)">${fmtKg(w.target)}<span class="unit">kg</span></div></div>
      <div class="stat"><div class="lbl">目標まで</div><div class="val">${w.remaining != null ? (w.remaining > 0 ? fmtKg(w.remaining) : '達成') : '--'}${w.remaining > 0 ? '<span class="unit">kg</span>' : ''}</div>
        <div class="sub">${w.vsPlan != null ? `計画比 ${signed(w.vsPlan)}kg` : ''}</div></div>
    </div>
    ${input}
    <div class="chart xs mt8"><canvas id="dash-weight"></canvas></div>
    ${rate ? `<div class="row mt8 wrap">${toneChip(rate.tone, `減量ペース: ${rate.label}`)}<span class="xsmall muted">${signed(w.trend.kgPerWeek, 2)}kg/週（${w.trend.pctPerWeek}%）</span></div>` : '<div class="xsmall muted mt8">減量ペースは2週間ほど記録すると表示されます</div>'}
  </div>`;
}

function weekCard({ week, lastRun }) {
  const pct = week.pct ?? 0;
  return `<div class="card">
    <div class="card-title">今週のランニング <button class="link" data-goto="plan">計画 ›</button></div>
    <div class="stats three">
      <div class="stat"><div class="lbl">回数</div><div class="val">${week.actualRuns}<span class="unit">/ ${week.plannedRuns}${week.optionalRuns ? `+${week.optionalRuns}` : ''}</span></div></div>
      <div class="stat"><div class="lbl">距離</div><div class="val">${week.actualKm}<span class="unit">km</span></div></div>
      <div class="stat"><div class="lbl">目標達成率</div><div class="val">${week.pct ?? '--'}<span class="unit">%</span></div><div class="sub">目標 ${week.targetKm}km</div></div>
    </div>
    <div class="prog ${pct >= 100 ? 'green' : ''}"><div style="width:${Math.min(100, pct)}%"></div></div>
    ${lastRun ? `<div class="xsmall muted mt8">直近のラン</div>${runLine(lastRun)}` : '<div class="xsmall muted mt8">まだラン記録がありません</div>'}
  </div>`;
}

function nutritionCard({ nutrition: n }) {
  return `<div class="card">
    <div class="card-title">今日の栄養目標 ${toneChip('muted', DAY_TYPE_LABELS[n.dayType])}</div>
    <div class="stats three">
      <div class="stat"><div class="lbl">カロリー</div><div class="val">${n.kcal.toLocaleString()}<span class="unit">kcal</span></div></div>
      <div class="stat"><div class="lbl">タンパク質</div><div class="val">${n.protein}<span class="unit">g</span></div></div>
      <div class="stat"><div class="lbl">糖質</div><div class="val">${n.carbs}<span class="unit">g</span></div></div>
    </div>
    <div class="xsmall muted mt8">脂質 ${n.fat}g 以内 · 食塩 ${n.saltMax ?? n.saltMaxG}g 未満 · ソイプロテイン朝晩20g を含めてOK</div>
    ${n.dayType === 'race' ? '<div class="notice tone-info">大会直前は減量より糖質補給（カーボローディング）を優先しましょう。</div>' : ''}
    <div class="xsmall muted mt4">※ 食事記録・実績との比較は次の段階で追加予定です</div>
  </div>`;
}

function conditionCard({ readiness }) {
  const rl = READINESS_LEVELS[readiness.level];
  const items = readiness.reasons.length
    ? readiness.reasons.map((r) => `<div class="notice tone-${r.tone}">${esc(r.text)}</div>`).join('')
    : '<div class="small muted">疲労・痛みの兆候は見られません。ラン記録の「疲労度」「痛み」を入力すると判定精度が上がります。</div>';
  return `<div class="card">
    <div class="card-title">疲労・回復状態 <span class="chip tone-${rl.tone}">${rl.icon} ${esc(rl.label)}</span></div>
    ${items}
    ${readiness.acwr != null ? `<div class="xsmall muted mt8">練習負荷比（直近1週/4週平均）: ${readiness.acwr}（目安 0.8〜1.3）</div>` : ''}
  </div>`;
}

function bind(root, ctx, vm) {
  const s = vm.training.session;
  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const runEl = e.target.closest('[data-run]');
    if (runEl && !act) {
      const run = ctx.repo.state.runs.find((r) => r.id === runEl.dataset.run);
      if (run) openRunForm(ctx, { run });
      return;
    }
    if (act === 'record-session') openRunForm(ctx, { session: s });
    else if (act === 'record-free') openRunForm(ctx, {});
    else if (act === 'skip-session') openSkipForm(ctx, s);
    else if (act === 'clear-status') ctx.repo.clearSessionStatus(s.id);
    else if (act === 'apply-adj') { ctx.repo.applyAdjustment(s.id, vm.adjustment); toast('今日の予定を調整しました'); }
    else if (act === 'revert-adj') ctx.repo.revertAdjustment(s.id);
  });
  root.querySelector('[data-form="quick-weight"]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      ctx.repo.upsertWeight(vm.today, e.target.weight.value);
      toast('体重を記録しました');
    } catch (err) {
      const box = root.querySelector('[data-err="weight"]');
      if (box) box.textContent = err instanceof ValidationError ? err.errors.weight || err.message : err.message;
    }
  });
}

function drawWeightMini(ctx, vm) {
  const today = vm.today;
  const dates = dateRange(addDays(today, -27), today);
  const w = ctx.repo.state.weights;
  const ma = new Map(movingAverage(vm.weight.series).map((p) => [p.date, p.avg]));
  const ms = ctx.repo.state.settings.weightPlan.milestones;
  const labels = dates.map(formatShort);
  const daily = dates.map((d) => w[d]?.weight ?? null);
  const values = daily.filter((v) => v != null);
  if (!values.length) {
    document.getElementById('dash-weight').parentElement.innerHTML = '<div class="chart-fallback">体重を記録するとグラフが表示されます</div>';
    return;
  }
  const plan = dates.map((d) => (d >= ms[0]?.date ? planWeightAt(ms, d) : null));
  const all = [...values, ...plan.filter((v) => v != null)];
  renderChart('dash-weight', {
    type: 'line',
    data: { labels, datasets: [
      { label: '体重', data: daily, borderColor: 'rgba(59,130,246,.35)', backgroundColor: '#93c5fd', pointRadius: 2.5, showLine: false },
      { label: '7日平均', data: dates.map((d) => ma.get(d) ?? null), borderColor: '#2563eb', borderWidth: 2.5, pointRadius: 0, spanGaps: true, tension: .3 },
      { label: '計画', data: plan, borderColor: '#22c55e', borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0 },
    ] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false } },
      scales: { x: dateAxis(labels, 4), y: { min: Math.floor(Math.min(...all) - 0.5), max: Math.ceil(Math.max(...all) + 0.5), ticks: { ...TICK, maxTicksLimit: 4 }, grid: { color: GRID } } },
    },
  });
}
