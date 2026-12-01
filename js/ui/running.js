// ランニング記録・分析画面
import { esc, segHtml, bindSeg } from './dom.js';
import { renderChart, dateAxis, GRID, TICK } from './charts.js';
import { openRunForm, runLine } from './forms.js';
import { RUN_TYPES } from '../core/config.js';
import {
  summarizeWeek, weeklyTotals, monthlyTotals, typeBreakdown, paceSeries, personalBests, predictHalf,
  fmtPace, fmtDuration, DISTANCE_BUCKETS, runsBetween,
} from '../core/running.js';
import { weekPlanSummary } from '../core/plan.js';
import { intensityBalance } from '../core/intensity.js';
import { trainingZones } from '../core/fitness.js';
import { formatShort, addDays, monthKey } from '../core/date.js';

const ui = { paceFilter: 'all', listLimit: 20 };

export function renderRunning(root, ctx) {
  const today = ctx.today();
  const { runs, planSessions, settings } = ctx.repo.state;
  const past = runs.filter((r) => r.date <= today);
  const week = summarizeWeek(past, today);
  const weekPlan = weekPlanSummary(planSessions, past, today, today);
  const month = monthlyTotals(past).find((m) => m.month === monthKey(today));
  const { bests, longest } = personalBests(past);
  const pred = predictHalf(past, today);
  const goal = settings.race.targetTimeSec;
  const filters = [{ value: 'all', label: 'すべて' }, ...DISTANCE_BUCKETS.map((b) => ({ value: `b:${b.id}`, label: b.label })),
    ...['easy', 'threshold', 'interval', 'long'].map((t) => ({ value: `t:${t}`, label: RUN_TYPES[t].short }))];

  root.innerHTML = `
    <button class="btn btn-primary btn-block mb8" data-act="add">＋ ランを記録</button>
    <div class="card">
      <div class="stats three">
        <div class="stat"><div class="lbl">今週の距離</div><div class="val">${week.distanceKm}<span class="unit">km</span></div><div class="sub">目標 ${weekPlan.targetKm}km</div></div>
        <div class="stat"><div class="lbl">今週の回数</div><div class="val">${week.count}<span class="unit">回</span></div><div class="sub">目標 ${weekPlan.plannedRuns}+${weekPlan.optionalRuns}回</div></div>
        <div class="stat"><div class="lbl">今月の距離</div><div class="val">${month?.distanceKm ?? 0}<span class="unit">km</span></div><div class="sub">${month?.count ?? 0}回</div></div>
      </div>
    </div>
    ${past.length ? `
    <div class="card"><div class="card-title">週間走行距離（12週）</div><div class="chart sm"><canvas id="run-weekly"></canvas></div></div>
    <div class="card"><div class="card-title">月間走行距離</div><div class="chart xs"><canvas id="run-monthly"></canvas></div></div>
    <div class="card"><div class="card-title">平均ペースの推移</div>
      <div class="mb8 hscroll">${segHtml('pace', filters, ui.paceFilter)}</div>
      <div class="chart sm"><canvas id="run-pace"></canvas></div>
      <div class="xsmall muted mt4">上にいくほど速い · 点線は目標ペース ${fmtPace(goal / settings.race.distanceKm)}/km</div></div>
    ${(() => {
      // 心拍の基準が確かになってから（全力の記録の心拍から）、心拍で強度のバランスを出す
      const hr = trainingZones(ctx.repo.state, today).hr;
      return hr ? balanceHtml(intensityBalance(past, ctx.repo.state.garmin?.data?.activities ?? [], today, 14, hr))
        : '<div class="card"><div class="card-title">強度のバランス（心拍）</div><div class="small muted">タイムトライアルかレースを心拍つきで記録すると、あなたの心拍の基準（乳酸閾値の心拍）がわかり、ここに強度のバランスが出ます。それまでは、ジョグはペースの目安と「会話できるか」で判断してください。</div></div>';
    })()}
    <div class="card"><div class="card-title">練習内容の割合（直近4週・距離）</div>${breakdownHtml(runsBetween(past, addDays(today, -27), today))}</div>
    <div class="card"><div class="card-title">ベスト記録（平均ペース）</div>
      <table class="tbl"><tbody>
        ${bests.map((b) => `<tr><td>${esc(b.label)}</td><td>${b.run ? `<strong>${fmtPace(b.pace)}/km</strong>` : '-'}</td><td class="muted">${b.run ? `${b.run.distanceKm}km · ${esc(formatShort(b.run.date))}` : ''}</td></tr>`).join('')}
        <tr><td>最長距離</td><td><strong>${longest ? `${longest.distanceKm}km` : '-'}</strong></td><td class="muted">${longest ? esc(formatShort(longest.date)) : ''}</td></tr>
      </tbody></table>
      ${pred ? `<div class="notice tone-${pred.timeSec < goal ? 'good' : 'ok'}">ハーフ予測タイム（参考）: <strong>${fmtDuration(pred.timeSec)}</strong>
        <span class="xsmall">（${esc(formatShort(pred.basedOn.date))} の ${pred.basedOn.distanceKm}km から推定 · 目標 ${fmtDuration(goal)}）</span></div>`
        : '<div class="xsmall muted mt8">きつさ（RPE）7以上の5km以上の練習を記録すると、ハーフの予測タイムを表示します。</div>'}
    </div>` : ''}
    <div class="card"><div class="card-title">ラン記録（タップで編集・削除）</div>
      ${past.length ? [...past].reverse().slice(0, ui.listLimit).map(runLine).join('') : '<div class="empty-state">まだ記録がありません。<br>朝ランのあとに距離と時間だけでも記録しましょう。</div>'}
      ${past.length > ui.listLimit ? '<button class="btn btn-ghost btn-block mt8" data-act="more">さらに表示</button>' : ''}
    </div>
    <div class="xsmall muted center">Garmin の時計で「ラン」として記録したランは自動で入ります（30分〜2時間おき）。Nike など他のアプリで記録したランは「＋ ランを記録」から入れてください。</div>
  `;

  root.querySelectorAll('[data-seg]').forEach((seg) => bindSeg(seg, (v) => { ui.paceFilter = v || 'all'; drawPace(ctx, today); }));
  root.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') return openRunForm(ctx, {});
    if (act === 'more') { ui.listLimit += 30; return renderRunning(root, ctx); }
    const runEl = e.target.closest('[data-run]');
    if (runEl) {
      const run = ctx.repo.state.runs.find((r) => r.id === runEl.dataset.run);
      if (run) openRunForm(ctx, { run });
    }
  };
  if (past.length) draw(ctx, today, past);
}

/** 心拍ゾーンの割合（Garmin のデータがあるランのみ） */
function balanceHtml(b) {
  if (!b) return '';
  const seg = (pct, color, label) => (pct > 0 ? `<div style="width:${pct}%;background:${color}" title="${label}"></div>` : '');
  const lbl = b.by === 'avgHr'
    ? [`楽（〜${b.easyMax}拍）`, '中', `きつい（${b.hardMin}拍〜）`]
    : ['楽（Z1〜2）', '中（Z3）', 'きつい（Z4〜5）'];
  return `<div class="card"><div class="card-title">強度のバランス（直近2週・心拍）</div>
    <div style="display:flex;height:14px;border-radius:7px;overflow:hidden">${seg(b.easy, '#22c55e', lbl[0])}${seg(b.mid, '#f59e0b', lbl[1])}${seg(b.hard, '#ef4444', lbl[2])}</div>
    <div class="row wrap mt8 xsmall"><span><i class="sw" style="background:#16a34a"></i>${lbl[0]} ${b.easy}%</span><span><i class="sw" style="background:#d97706"></i>${lbl[1]} ${b.mid}%</span><span><i class="sw" style="background:#dc2626"></i>${lbl[2]} ${b.hard}%</span><span class="muted">${b.runs}回分</span></div>
    ${b.by === 'avgHr' ? '<div class="xsmall muted mt4">ランごとの平均心拍を、アプリの心拍の目安で分けています（時計の心拍ゾーンとは区切りが違うことがあります）。</div>' : ''}
    <div class="notice tone-${b.advice.tone}">${esc(b.advice.text)}</div></div>`;
}

function breakdownHtml(runs) {
  const b = typeBreakdown(runs);
  if (!b.length) return '<div class="empty-state">直近4週の記録がありません</div>';
  return `<div style="display:flex;height:14px;border-radius:7px;overflow:hidden">${b.map((x) => `<div style="width:${x.pct}%;background:${RUN_TYPES[x.type]?.color ?? '#64748b'}" title="${esc(RUN_TYPES[x.type]?.label)}"></div>`).join('')}</div>
    <div class="row wrap mt8">${b.map((x) => `<span class="xsmall"><span class="type-badge" style="background:${RUN_TYPES[x.type]?.color}">${esc(RUN_TYPES[x.type]?.short ?? x.type)}</span> ${x.pct}%（${x.km}km）</span>`).join('')}</div>
    <div class="xsmall muted mt8">目安: 全体の約8割をジョグ・ロングなどの楽なペースに。</div>`;
}

function draw(ctx, today, runs) {
  const { planSessions } = ctx.repo.state;
  const weeks = weeklyTotals(runs, today, 12);
  const labels = weeks.map((w) => formatShort(w.weekStart));
  const targets = weeks.map((w) => weekPlanSummary(planSessions, [], w.weekStart, today).targetKm || null);
  renderChart('run-weekly', {
    type: 'bar',
    data: { labels, datasets: [
      { type: 'bar', label: '実績', data: weeks.map((w) => w.distanceKm), backgroundColor: 'rgba(59,130,246,.7)', borderRadius: 4 },
      { type: 'line', label: '目標', data: targets, borderColor: '#22c55e', borderDash: [5, 4], pointRadius: 2, borderWidth: 1.5, spanGaps: true },
    ] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } },
      scales: { x: dateAxis(labels, 6), y: { beginAtZero: true, ticks: { ...TICK, callback: (v) => `${v}km` }, grid: { color: GRID } } } },
  });
  const months = monthlyTotals(runs).slice(-6);
  renderChart('run-monthly', {
    type: 'bar',
    data: { labels: months.map((m) => `${+m.month.slice(5)}月`), datasets: [{ data: months.map((m) => m.distanceKm), backgroundColor: 'rgba(124,58,237,.6)', borderRadius: 4 }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } },
      scales: { x: { ticks: TICK, grid: { display: false } }, y: { beginAtZero: true, ticks: { ...TICK, maxTicksLimit: 4 }, grid: { color: GRID } } } },
  });
  drawPace(ctx, today);
}

function drawPace(ctx, today) {
  const { runs, settings } = ctx.repo.state;
  const f = ui.paceFilter;
  const opts = f.startsWith('b:') ? { bucket: f.slice(2) } : f.startsWith('t:') ? { type: f.slice(2) } : {};
  const pts = paceSeries(runs.filter((r) => r.date <= today), opts).slice(-40);
  const labels = pts.map((p) => formatShort(p.date));
  const goalPace = settings.race.targetTimeSec / settings.race.distanceKm;
  renderChart('run-pace', {
    type: 'line',
    data: { labels, datasets: [
      { label: 'ペース', data: pts.map((p) => p.pace), borderColor: 'rgba(100,116,139,.4)', pointBackgroundColor: pts.map((p) => RUN_TYPES[p.type]?.color ?? '#64748b'), pointRadius: 4, tension: .2 },
      { label: '目標', data: pts.map(() => goalPace), borderColor: '#a855f7', borderDash: [5, 4], pointRadius: 0, borderWidth: 1.5 },
    ] },
    options: { responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtPace(c.raw)}/km${c.datasetIndex === 0 ? ` (${pts[c.dataIndex].distanceKm}km)` : ''}` } } },
      scales: { x: dateAxis(labels, 6), y: { reverse: true, ticks: { ...TICK, callback: (v) => fmtPace(v) }, grid: { color: GRID } } } },
  });
}

