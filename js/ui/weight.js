// 体重・減量管理画面
import { esc, fmtKg, signed, toneChip, segHtml, bindSeg, toast } from './dom.js';
import { icon } from './icons.js';
import { termBtn } from '../core/glossary.js';
import { renderChart, dateAxis, GRID, TICK } from './charts.js';
import { weightSummary } from '../core/summary.js';
import { RATE_LEVELS, movingAverage, planWeightAt, evaluatePlan, suggestSafePlan, buildDesiredPlan, periodSummaries, desiredPlanLabel } from '../core/weight.js';
import { formatShort, formatYMD, dateRange, addDays } from '../core/date.js';

const ui = { range: 'plan', period: 'week', open: false };

export function renderWeight(root, ctx) {
  const today = ctx.today();
  const state = ctx.repo.state;
  const w = weightSummary(state, today);
  const s = state.settings;
  root.innerHTML = `
    ${paceCard(w, s)}
    <details class="card more" data-details ${ui.open ? 'open' : ''}>
      <summary class="small">くわしく（7日平均のグラフ・減量計画・週ごとの実績）</summary>
      <div class="mt12">
        <div class="card-title">体重推移 ${segHtml('range', [{ value: '4w', label: '4週' }, { value: 'plan', label: '計画' }, { value: 'all', label: '全期間' }], ui.range)}</div>
        <div class="chart"><canvas id="ct-weight-chart"></canvas></div>
        <div class="xsmall muted mt4">● 日々の体重（水分などで ±1kg ほど変動） ━ 7日平均 ┅ 計画 ― 目標</div>
      </div>
      <div class="mt12">${planCard(ctx, w, today)}</div>
      <div class="mt12">
        <div class="card-title">減量実績 ${segHtml('period', [{ value: 'week', label: '週' }, { value: 'month', label: '月' }], ui.period)}</div>
        ${periodTable(w.series)}
      </div>
    </details>
  `;
  root.querySelectorAll('[data-seg]').forEach((seg) => bindSeg(seg, (v) => { ui[seg.dataset.seg] = v; renderWeight(root, ctx); }));
  root.onclick = (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'rebase-plan') {
      const ms = JSON.parse(a.dataset.ms);
      if (confirm(`${formatShort(ms[0].date)} の体重 ${fmtKg(ms[0].weight)}kg から、希望の計画（${desiredPlanLabel(ctx.repo.state.settings.weightPlan.desiredSteps)}）を作り直しますか？`)) {
        ctx.repo.setWeightPlan(ms, 'desired');
        toast('今の体重から減量計画を作り直しました');
      }
      return;
    }
    if (act === 'use-safe' || act === 'use-desired') {
      const ms = JSON.parse(a.dataset.ms);
      if (confirm(act === 'use-safe' ? '提案された安全な計画に切り替えますか？' : `希望の計画（${desiredPlanLabel(ctx.repo.state.settings.weightPlan.desiredSteps)}）に戻しますか？`)) {
        ctx.repo.setWeightPlan(ms, act === 'use-safe' ? 'safe' : 'desired');
        toast('減量計画を更新しました');
      }
    }
  };
  const det = root.querySelector('[data-details]');
  det.addEventListener('toggle', () => { ui.open = det.open; if (det.open) drawChart(ctx, w, today); });
  if (det.open) drawChart(ctx, w, today);
}

/** 減量ペースと予測を1枚に（日々の体重ではなく7日平均と2週間の傾向で判断） */
function paceCard(w, s) {
  const blip = w.blip ? `<div class="notice tone-info">${icon('drop')}${esc(w.blip)}</div>` : '';
  const rate = w.rateLevel ? RATE_LEVELS[w.rateLevel] : null;
  const f = w.forecast;
  return `<div class="card">
    <div class="card-title">減量ペース ${w.onPlanFast ? toneChip('warn', '計画どおり（速め）') : rate ? toneChip(rate.tone, rate.label) : ''}</div>
    <div class="row wrap small">
      <span>7日平均${termBtn('avg7')} <strong>${fmtKg(w.avg7?.avg)}kg</strong>${w.weekChange != null ? `（前週比 ${signed(w.weekChange)}）` : ''}</span>
      <span>目標まで <strong>${w.remaining != null ? (w.remaining > 0 ? `${fmtKg(w.remaining)}kg` : '達成') : '--'}</strong></span>
    </div>
    ${rate ? `<div class="xsmall muted mt4">直近2週 ${signed(w.trend.kgPerWeek, 2)}kg/週（体重の ${w.trend.pctPerWeek}%）· ${esc(w.onPlanFast ? '自分で決めた計画どおりのペースです。きつい練習の日の糖質は削らず、疲れ・痛みが続くときはペースを落としましょう。' : rate.message)}</div>` : '<div class="xsmall muted mt4">2週間ほど記録すると、減量ペースを評価します。</div>'}
    ${blip}
    ${f ? `<div class="small mt8">このペースなら大会日 <strong>${fmtKg(f.weightAtRace)}kg</strong> · 目標到達 ${f.reachDate ? esc(formatYMD(f.reachDate)) : '見込みなし'}</div>` : ''}
    ${f && f.weightAtRace < w.target - 1 ? '<div class="notice tone-warn">減量しすぎは走力低下につながるため、摂取量を少し増やしましょう。</div>' : ''}
  </div>`;
}

function planCard(ctx, w, today) {
  const s = ctx.repo.state.settings;
  const ms = s.weightPlan.milestones;
  const ev = evaluatePlan(ms, { targetWeight: s.body.targetWeight });
  const startWeight = w.avg7?.avg ?? w.latest?.weight ?? ms[0]?.weight ?? s.body.defaultStartWeight;
  const safe = suggestSafePlan({ startDate: today, startWeight, targetWeight: s.body.targetWeight, raceDate: s.race.date });
  const desired = buildDesiredPlan(ms[0]?.date ?? today, ms[0]?.weight ?? startWeight, s.weightPlan.desiredSteps);
  const sourceLabel = { desired: '希望の計画', safe: '安全ペースの計画', custom: 'カスタム計画' }[s.weightPlan.source] ?? '';
  const rows = ev.segments.map((g) => {
    const lv = RATE_LEVELS[g.level];
    return `<tr><td>${esc(formatShort(g.from))}〜${esc(formatShort(g.to))}</td><td>${fmtKg(g.startWeight)}→${fmtKg(g.endWeight)}</td><td>${g.kgPerWeek}kg/週</td><td>${toneChip(lv.tone, lv.label)}</td></tr>`;
  }).join('');
  const warnings = ev.warnings.map((x) => `<div class="notice tone-${x.tone}">${esc(x.text)}</div>`).join('');
  const needsSafe = ev.level === 'too_fast' || ev.level === 'fast';
  return `<div>
    <div class="card-title">減量計画 ${toneChip('muted', sourceLabel)}</div>
    <table class="tbl"><thead><tr><th>期間</th><th>体重</th><th>ペース</th><th>評価</th></tr></thead><tbody>${rows}</tbody></table>
    ${warnings}
    ${needsSafe ? `<div class="notice tone-ok"><strong>安全な目標への調整案</strong><br>
      減量は体重の ${safe.pctPerWeek}%/週 以内、大会前1週間は体重維持（調整期）とすると、大会時の見込みは <strong>${fmtKg(safe.weightAtRace)}kg</strong> です。
      ${safe.reachesTarget ? '目標体重に安全に到達できます。' : `残り ${fmtKg(safe.weightAtRace - s.body.targetWeight)}kg は大会後に無理なく落とすことをおすすめします。`}
      <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="use-safe" data-ms='${esc(JSON.stringify(safe.milestones))}'>この計画に切り替える</button></div></div>` : ''}
    ${(() => {
      // 今の体重（今朝の記録 → 最新の記録）から、希望の計画を今日スタートで作り直す
      const base = w.todayWeight ?? w.latest?.weight;
      const baseDate = w.todayWeight != null ? today : w.latest?.date;
      if (base == null || !baseDate || baseDate < addDays(today, -7)) return ''; // 古い体重からは作らない
      const rebased = buildDesiredPlan(baseDate, base, s.weightPlan.desiredSteps);
      const off = w.vsPlan != null && Math.abs(w.vsPlan) >= 1;
      return off
        ? `<div class="notice tone-warn">今の体重が計画より ${signed(w.vsPlan)}kg ずれています。計画の出発点（${esc(formatShort(ms[0]?.date ?? today))}・${fmtKg(ms[0]?.weight)}kg）が実際と合っていない可能性があります。
            <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="rebase-plan" data-ms='${esc(JSON.stringify(rebased))}'>今の体重（${fmtKg(base)}kg）から計画を作り直す</button></div></div>`
        : `<div class="mt8"><button class="link" data-act="rebase-plan" data-ms='${esc(JSON.stringify(rebased))}'>今の体重（${fmtKg(base)}kg）から計画を作り直す</button></div>`;
    })()}
    ${s.weightPlan.source !== 'desired' ? `<div class="mt8"><button class="link" data-act="use-desired" data-ms='${esc(JSON.stringify(desired))}'>希望の計画（${esc(desiredPlanLabel(s.weightPlan.desiredSteps))}）に戻す</button></div>` : ''}
    <div class="xsmall muted mt8">計画の数値は右上の設定で個別に編集できます。希望値は目安であり、体調や走力を優先してください。</div>
  </div>`;
}

function periodTable(series) {
  const rows = periodSummaries(series, ui.period).slice(-12).reverse();
  if (!rows.length) return '<div class="empty-state">記録がありません</div>';
  return `<table class="tbl"><thead><tr><th>${ui.period === 'week' ? '週（月曜〜）' : '月'}</th><th>平均</th><th>増減</th><th>記録数</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${ui.period === 'week' ? esc(formatShort(r.key)) + '〜' : esc(r.key.replace('-', '/'))}</td><td>${fmtKg(r.avg)}kg</td>
      <td style="color:${r.change == null ? 'inherit' : r.change <= 0 ? 'var(--green)' : 'var(--red)'}">${r.change == null ? '-' : signed(r.change)}</td><td>${r.n}</td></tr>`).join('')}
  </tbody></table>`;
}


function drawChart(ctx, w, today) {
  const state = ctx.repo.state;
  const ms = state.settings.weightPlan.milestones;
  const race = state.settings.race.date;
  let from, to;
  if (ui.range === '4w') { from = addDays(today, -27); to = today; }
  else if (ui.range === 'plan') { from = ms[0]?.date ?? addDays(today, -27); if (from > today) from = addDays(today, -27); to = race > today ? race : today; }
  else { from = w.series[0]?.date ?? addDays(today, -27); to = race > today ? race : today; }
  const dates = dateRange(from, to);
  const labels = dates.map(formatShort);
  const ma = new Map(movingAverage(w.series).map((p) => [p.date, p.avg]));
  const daily = dates.map((d) => state.weights[d]?.weight ?? null);
  const plan = dates.map((d) => (ms.length && d >= ms[0].date ? planWeightAt(ms, d) : null));
  const target = dates.map(() => w.target);
  const vals = [...daily, ...plan, w.target].filter((v) => v != null);
  const maxTicks = ui.range === '4w' ? 7 : 6;
  renderChart('ct-weight-chart', {
    type: 'line',
    data: { labels, datasets: [
      { label: '体重', data: daily, borderColor: 'rgba(59,130,246,.3)', backgroundColor: '#93c5fd', pointRadius: dates.length > 120 ? 1.5 : 3, showLine: false },
      { label: '7日平均', data: dates.map((d) => (d <= today ? ma.get(d) ?? null : null)), borderColor: '#2563eb', borderWidth: 2.5, pointRadius: 0, spanGaps: true, tension: .3 },
      { label: '計画', data: plan, borderColor: '#22c55e', borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 },
      { label: '目標', data: target, borderColor: 'rgba(22,163,74,.5)', borderWidth: 1, pointRadius: 0 },
    ] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false, callbacks: { label: (c) => (c.raw == null ? null : `${c.dataset.label}: ${Number(c.raw).toFixed(1)}kg`) } } },
      scales: {
        x: dateAxis(labels, maxTicks),
        y: { suggestedMin: Math.floor(Math.min(...vals) - 0.5), suggestedMax: Math.ceil(Math.max(...vals) + 0.5), ticks: { ...TICK, stepSize: 1 }, grid: { color: GRID } },
      },
    },
  });
}

