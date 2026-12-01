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
import { WEEKLY_STRENGTH_TARGET } from '../core/strength.js';
import { paceRangeFor } from '../core/fitness.js';
import { checkinFormHtml, bindCheckinForm, openCheckinForm, recoverySummary, garminDailyLine, openStrengthForm, strengthLine, openQuickAdd, guessSlot } from './careForms.js';
import { intakeBars } from './meals.js';
import { setTrainingTab } from './training.js';
import { stretchLine, openStretchSheet } from './stretch.js';
import { reviewHomeCard } from './review.js';
import { setPlanView } from './plan.js';
import { fmtPace, fmtDuration } from '../core/running.js';
import { formatMD, formatYMD, addDays, dateRange, formatShort } from '../core/date.js';

export function renderDashboard(root, ctx) {
  const today = ctx.today();
  const vm = buildDashboard(ctx.repo.state, today);
  vm.stretchHtml = stretchLine(ctx.repo.state, today);
  root.innerHTML = `
    <div class="small muted mb8">${esc(formatMD(today))}</div>
    ${raceCard(vm)}
    ${reviewHomeCard(ctx)}
    ${checkinCard(vm, ctx)}
    ${trainingCard(vm)}
    ${weightCard(vm)}
    ${weekCard(vm)}
    ${nutritionCard(vm, ctx)}
    ${conditionCard(vm)}
  `;
  bind(root, ctx, vm);
  if (root.querySelector('[data-form="checkin"]')) bindCheckinForm(root, ctx, today);
  drawWeightMini(ctx, vm);
}

/** 朝のチェックイン（体重 + 体調）。記録済みなら1行の要約 */
function checkinCard(vm, ctx) {
  const r = vm.recovery;
  const w = vm.weight.todayWeight;
  if (r) {
    return `<div class="card">
      <div class="card-title">今朝のコンディション <button class="link" data-act="edit-checkin">編集</button></div>
      <div class="small">${w != null ? `<strong>${fmtKg(w)}kg</strong> · ` : '<button class="link" data-act="edit-checkin">体重を記録</button> · '}${esc(recoverySummary(r))}</div>
      ${vm.garminToday ? `<div class="xsmall muted mt4">${esc(garminDailyLine(vm.garminToday))}</div>` : ''}
    </div>`;
  }
  return `<div class="card">
    <div class="card-title">朝のチェックイン <span class="xsmall muted">分かる項目だけでOK</span></div>
    ${checkinFormHtml(ctx, vm.today)}
  </div>`;
}

function raceCard({ race, tz }) {
  const label = race.daysToRace > 0 ? `<span class="big">${race.daysToRace}</span><span class="unit">日</span>` : race.daysToRace === 0 ? '<span class="big">今日！</span>' : '<span class="mid">大会終了</span>';
  return `<div class="card"><div class="row between">
      <div><div class="xsmall muted">${esc(race.name)}まで</div>${label}</div>
      <div style="text-align:right">
        ${toneChip('info', race.phase)}
        <div class="xsmall muted mt4">${esc(formatYMD(race.date))} · 目標 ${fmtDuration(race.targetTimeSec)}切り</div>
        <div class="xsmall muted">目標ペース ${fmtPace(race.targetTimeSec / race.distanceKm)}/km</div>
      </div></div>
      ${fitnessLine(tz)}
    </div>`;
}

function paceText(range) {
  return range ? `${fmtPace(range[0])}〜${fmtPace(range[1])}/km` : '';
}

/** 今の実力（推定）。Garmin の VO2max だけの理論値は参考表示にとどめる */
function fitnessLine(tz) {
  const f = tz.fitness;
  if (!f) return '';
  if (f.confidence === 'theory') {
    return `<div class="xsmall muted mt8">参考: Garmin の VO2max（${f.garminVo2}）からの理論値はハーフ ${fmtDuration(f.halfTimeSec)}。走り込みが少ない時期は実際より速く出やすいため、心拍つきのラン（20分以上）が3回たまったら、実際の走りから推定します。</div>`;
  }
  return `<div class="small mt8">今の実力（推定）: ハーフ <strong>${fmtDuration(f.halfTimeSec)}</strong>（${fmtPace(f.racePaceSec)}/km）
      ${tz.gapSec > 0 ? `<span class="xsmall muted">目標まであと ${tz.gapSec}秒/km</span>` : toneChip('good', '目標ペース到達')}</div>
    ${tz.adaptive && tz.gapSec > 0 ? '<div class="xsmall muted">練習のペースは今の実力に合わせて少し遅めにしています（毎週月曜に更新）</div>' : ''}`;
}

function trainingCard(vm) {
  const { training, readiness, adjustment } = vm;
  const rl = READINESS_LEVELS[readiness.level];
  const s = training.session;
  const e = training.effective;
  let body;
  if (s && e.type === 'soccer') {
    body = `<div class="mid">⚽ ${esc(e.title)}</div>
      ${e.detail && e.detail !== e.title ? `<div class="small muted mt4">${esc(e.detail)}</div>` : ''}
      <div class="small mt4">今日はランなし。試合前は動的ストレッチでしっかり温め、終わったら補食（糖質＋タンパク質）を。</div>`;
  } else if (!s || e.type === 'rest') {
    const needStrength = vm.strength.week.count < WEEKLY_STRENGTH_TARGET && !vm.strength.today.length && readiness.level !== 'rest';
    body = `<div class="mid">🛌 休養日</div>
      <div class="small muted mt4">ストレッチ・睡眠を優先。${s?.adjustment?.applied ? '（体調に合わせて休養に変更済み）' : ''}</div>
      ${needStrength ? `<div class="notice tone-ok">💪 今日は筋トレ（20〜30分）がおすすめです（今週 ${vm.strength.week.count}/${WEEKLY_STRENGTH_TARGET}回）。
        <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="record-strength">筋トレを記録</button></div></div>` : ''}`;
  } else {
    const t = PLAN_TYPES[e.type];
    const st = STATUS_LABELS[training.status];
    body = `<div class="row wrap"><span class="type-badge" style="background:${t.color}">${esc(t.short)}</span>
        <span class="mid">${esc(e.title)}</span>${training.status !== 'planned' ? toneChip(training.status === 'done' ? 'good' : 'muted', `${st.icon} ${st.label}`) : ''}</div>
      <div class="row mt4"><span class="big">${e.distanceKm}</span><span class="unit">km</span>
        ${paceRangeFor(e, vm.tz) ? `<span class="small muted" style="margin-left:8px">${paceText(paceRangeFor(e, vm.tz))}</span>` : ''}</div>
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
  if (s && e.type === 'soccer') {
    actions = '';
  } else if (s && e.type !== 'rest' && training.status === 'planned') {
    actions = `<div class="btn-row"><button class="btn btn-primary" data-act="record-session">✓ 完了を記録</button>
      <button class="btn btn-ghost" data-act="skip-session">中止</button></div>`;
  } else if (s && training.status === 'skipped') {
    actions = `<div class="small muted mt8">中止理由を記録済み <button class="link" data-act="clear-status">取り消す</button></div>`;
  } else {
    actions = `<div class="btn-row"><button class="btn btn-ghost" data-act="record-free">＋ ランを記録</button></div>`;
  }
  const easyToday = s && ['easy', 'recovery', 'long'].includes(e.type) && training.status === 'planned';
  const hardNote = vm.tooHard && easyToday
    ? `<div class="notice tone-warn">前回の${PLAN_TYPES[vm.tooHard.run.type]?.short ?? ''}（${esc(formatShort(vm.tooHard.run.date))}）は${esc(vm.tooHard.check.text.split('。')[0])}。今日は会話できるペースを意識しましょう。</div>` : '';
  const done = training.runsToday.length || vm.strength.today.length
    ? `<div class="mt8">${training.runsToday.map(runLine).join('')}${vm.strength.today.map(strengthLine).join('')}</div>` : '';
  const others = training.others.length ? `<div class="xsmall muted mt8">ほかの予定: ${training.others.map((o) => esc(o.title)).join('、')}</div>` : '';
  return `<div class="card hero" style="border-color:${s && e.type !== 'rest' ? PLAN_TYPES[e.type].color : 'var(--border)'}">
    <div class="card-title">今日のトレーニング <span class="chip tone-${rl.tone}">${rl.icon} ${esc(rl.label)}</span></div>
    ${body}${hardNote}${adj}${actions}${done}${others}
    ${vm.stretchHtml ?? ''}</div>`;
}

function weightCard({ weight: w, steps }) {
  const rate = w.rateLevel ? RATE_LEVELS[w.rateLevel] : null;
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
    <div class="chart xs mt8"><canvas id="dash-weight"></canvas></div>
    ${rate ? `<div class="row mt8 wrap">${toneChip(rate.tone, `減量ペース: ${rate.label}`)}<span class="xsmall muted">${signed(w.trend.kgPerWeek, 2)}kg/週（${w.trend.pctPerWeek}%）</span></div>` : '<div class="xsmall muted mt8">減量ペースは2週間ほど記録すると表示されます</div>'}
    ${stepsLine(steps)}
  </div>`;
}

/** 歩数（昨日・7日平均）。データがなければ表示しない */
function stepsLine(s) {
  if (!s || (!s.yesterday && s.avg7 == null && !s.today)) return '';
  const src = (s.yesterday ?? s.today)?.source === 'health' ? 'ヘルスケア' : 'Garmin';
  const parts = [];
  if (s.today) parts.push(`今日 ${s.today.steps.toLocaleString()}`);
  if (s.yesterday) parts.push(`昨日 ${s.yesterday.steps.toLocaleString()}`);
  if (s.avg7 != null) parts.push(`7日平均 ${s.avg7.toLocaleString()}`);
  return `<div class="small mt8">👣 歩数 ${esc(parts.join(' · '))} <span class="xsmall muted">（${src}）</span></div>`;
}

function weekCard({ week, lastRun, strength }) {
  const pct = week.pct ?? 0;
  return `<div class="card">
    <div class="card-title">今週のランニング <button class="link" data-goto="plan">計画 ›</button></div>
    <div class="stats three">
      <div class="stat"><div class="lbl">回数</div><div class="val">${week.actualRuns}<span class="unit">/ ${week.plannedRuns}${week.optionalRuns ? `+${week.optionalRuns}` : ''}</span></div></div>
      <div class="stat"><div class="lbl">距離</div><div class="val">${week.actualKm}<span class="unit">km</span></div></div>
      <div class="stat"><div class="lbl">目標達成率</div><div class="val">${week.pct ?? '--'}<span class="unit">%</span></div><div class="sub">目標 ${week.targetKm}km</div></div>
    </div>
    <div class="prog ${pct >= 100 ? 'green' : ''}"><div style="width:${Math.min(100, pct)}%"></div></div>
    <div class="row between small mt4"><span>💪 筋トレ ${strength.week.count}/${WEEKLY_STRENGTH_TARGET}回</span>
      <button class="link" data-act="goto-strength">筋トレ ›</button></div>
    ${lastRun ? `<div class="xsmall muted mt8">直近のラン</div>${runLine(lastRun)}` : '<div class="xsmall muted mt8">まだラン記録がありません</div>'}
  </div>`;
}

function nutritionCard({ nutrition: day }, ctx) {
  const soy = ctx.repo.state.mealPresets.find((p) => p.key === 'soy') ?? ctx.repo.state.mealPresets.find((p) => p.name.includes('ソイプロテイン'));
  const soyDone = (slot) => day.meals.some((m) => m.slot === slot && soy && m.presetId === soy.id);
  const soyBtn = (slot, label) => soyDone(slot)
    ? `<span class="chip tone-good">✓ ${label}</span>`
    : `<button class="btn btn-ghost btn-sm" data-act="soy" data-slot="${slot}">＋ ${label}</button>`;
  return `<div class="card">
    <div class="card-title">今日の食事・栄養 ${toneChip('muted', DAY_TYPE_LABELS[day.targets.dayType])}</div>
    ${intakeBars(day, { keys: ['kcal', 'protein', 'carbs', 'fat'] })}
    ${day.advice.filter((a) => a.tone !== 'good').slice(0, 2).map((a) => `<div class="notice tone-${a.tone}">${esc(a.text)}</div>`).join('')}
    ${day.targets.dayType === 'race' ? '<div class="notice tone-info">大会直前は減量より糖質補給（カーボローディング）を優先しましょう。</div>' : ''}
    ${soy ? `<div class="row wrap mt8"><span class="small">🥛 ソイプロテイン</span>${soyBtn('breakfast', '朝')}${soyBtn('dinner', '夜')}</div>` : ''}
    <div class="btn-row"><button class="btn btn-primary" data-act="add-meal">＋ 食事を記録</button><button class="btn btn-ghost" data-goto="meals">詳細</button></div>
  </div>`;
}

function conditionCard(vm) {
  const { readiness } = vm;
  const rl = READINESS_LEVELS[readiness.level];
  const items = readiness.reasons.length
    ? readiness.reasons.map((r) => `<div class="notice tone-${r.tone}">${esc(r.text)}</div>`).join('')
    : `<div class="small muted">疲労・痛みの兆候は見られません。${vm.recovery ? '' : '朝のチェックインを記録すると判定精度が上がります。'}</div>`;
  return `<div class="card">
    <div class="card-title">疲労・回復状態 <span class="chip tone-${rl.tone}">${rl.icon} ${esc(rl.label)}</span></div>
    ${items}
    ${readiness.acwr != null ? `<div class="xsmall muted mt8">練習負荷比（直近1週/4週平均）: ${readiness.acwr}（目安 0.8〜1.3）</div>` : ''}
  </div>`;
}

function bind(root, ctx, vm) {
  const s = vm.training.session;
  root.onclick = (e) => {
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
    else if (act === 'edit-checkin') openCheckinForm(ctx, vm.today);
    else if (act === 'open-stretch') openStretchSheet(ctx, vm.today);
    else if (act === 'goto-review') { setPlanView('review'); window.WT?.showPage('plan'); }
    else if (act === 'record-strength') openStrengthForm(ctx, {});
    else if (act === 'goto-strength') { setTrainingTab('strength'); window.WT?.showPage('runs'); }
    else if (act === 'add-meal') openQuickAdd(ctx, { date: vm.today, slot: guessSlot() });
    else if (act === 'soy') {
      const soy = ctx.repo.state.mealPresets.find((p) => p.key === 'soy') ?? ctx.repo.state.mealPresets.find((p) => p.name.includes('ソイプロテイン'));
      const slot = e.target.closest('[data-act]').dataset.slot;
      if (soy) { ctx.repo.addMealFromPreset(soy.id, vm.today, slot); toast(`ソイプロテイン（${slot === 'breakfast' ? '朝' : '夜'}）を記録しました`); }
    }
    const strengthEl = e.target.closest('[data-strength]');
    if (strengthEl && !act) {
      const st = ctx.repo.state.strength.find((x) => x.id === strengthEl.dataset.strength);
      if (st) openStrengthForm(ctx, { session: st });
    }
  };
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
