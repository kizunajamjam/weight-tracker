// 「練習」タブ: ラン / 筋トレ / 回復（毎日のコンディション）
import { esc, segHtml, bindSeg, toneChip } from './dom.js';
import { icon } from './icons.js';
import { renderChart, dateAxis, GRID, TICK } from './charts.js';
import { renderRunning } from './running.js';
import { renderStretchTab } from './stretch.js';
import { openStrengthForm, strengthLine, openCheckinForm, recoverySummary, garminDailyLine } from './careForms.js';
import { recoveryWithGarmin } from '../core/summary.js';
import { stepsFor, stepsSummary, todaySteps } from '../core/health.js';
import { STEP_BASELINE } from '../core/nutrition.js';
import { STRENGTH_CATEGORIES, strengthWeekSummary, categoryLastDone, strengthAdvice } from '../core/strength.js';
import { weekStrengthPlan } from '../core/strengthPlan.js';
import { exerciseListCard, openExerciseGuide } from './exerciseGuide.js';
import { menuStepsHtml } from './planExtras.js';
import { startStrengthGuide } from './workoutPlayer.js';
import { assessReadiness, READINESS_LEVELS } from '../core/readiness.js';
import { addDays, formatMD, formatShort, dateRange } from '../core/date.js';

const ui = { tab: 'run', strengthLimit: 15, recoveryLimit: 14 };

export function renderTraining(root, ctx) {
  root.innerHTML = `<div class="mb8">${segHtml('ttab', [{ value: 'run', label: 'ラン', icon: 'run' }, { value: 'strength', label: '筋トレ', icon: 'strength' }, { value: 'stretch', label: 'ストレッチ', icon: 'stretch' }, { value: 'recovery', label: '回復', icon: 'sleep' }], ui.tab, { compact: true, tabs: true })}</div><div data-sub></div>`;
  bindSeg(root.querySelector('[data-seg="ttab"]'), (v) => { ui.tab = v || 'run'; renderTraining(root, ctx); });
  const sub = root.querySelector('[data-sub]');
  if (ui.tab === 'strength') renderStrength(sub, ctx);
  else if (ui.tab === 'recovery') renderRecovery(sub, ctx);
  else if (ui.tab === 'stretch') renderStretchTab(sub, ctx);
  else renderRunning(sub, ctx);
}

/** 他の画面から特定のサブタブを開く */
export function setTrainingTab(tab) { ui.tab = tab; }

function renderStrength(root, ctx) {
  const today = ctx.today();
  const ss = ctx.repo.state.strength;
  const week = strengthWeekSummary(ss, today);
  const last = categoryLastDone(ss, today);
  const plan = weekStrengthPlan(ctx.repo.state.planSessions, today, ctx.repo.state.settings.race.date);
  const WEEKLY_STRENGTH_TARGET = Math.max(1, plan.length);
  const advice = strengthAdvice(ss, today, plan.length);
  const list = [...ss].filter((s) => s.date <= today).reverse();
  root.innerHTML = `
    <div class="row mb8" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-act="add">＋ 筋トレを記録</button></div>
    <div class="card">
      <div class="stats">
        <div class="stat"><div class="lbl">今週の回数</div><div class="val">${week.count}<span class="unit">/ ${WEEKLY_STRENGTH_TARGET}回</span></div></div>
        <div class="stat"><div class="lbl">今週のセット数</div><div class="val">${week.sets}<span class="unit">セット</span></div></div>
      </div>
      <div class="prog ${week.count >= WEEKLY_STRENGTH_TARGET ? 'green' : ''}"><div style="width:${Math.min(100, (week.count / WEEKLY_STRENGTH_TARGET) * 100)}%"></div></div>
      ${advice.map((a) => `<div class="notice tone-${a.tone}">${esc(a.text)}</div>`).join('')}
    </div>
    <div class="card"><div class="card-title">今週の予定</div>
      ${plan.map((p) => `<div class="list-item"><div class="main"><div class="title">${esc(formatMD(p.date))} ${esc(p.menu.title)} <span class="muted small">約${p.menu.minutes}分</span></div>
        <details class="mt4"><summary class="xsmall muted">メニューと順番</summary>${menuStepsHtml(p.menu)}
          <button class="btn btn-sm btn-ghost btn-block mt8" data-act="strength-guide" data-menu="${esc(p.menu.key)}">${icon('sound')}音声ガイドで始める</button></details></div>
        ${ss.some((x) => x.date === p.date) ? `<span class="chip tone-good">${icon('done', { label: '完了' })}</span>` : ''}</div>`).join('') || '<div class="small muted">今週は筋トレなし（大会に向けて休む週です）。ストレッチだけ続けましょう。</div>'}
      <div class="xsmall muted mt8">A＝脚（ポイント練習の後）、B＝股関節・体幹（休養日）、C＝減量サーキット（ロング走の翌日など）。きつい練習・試合の前日に脚の筋トレはしません。</div>
    </div>
    <div class="card"><div class="card-title">部位ごとの最終実施日（2週間以内）</div>
      ${Object.entries(STRENGTH_CATEGORIES).map(([k, label]) => `<div class="row between list-item"><span>${esc(label)}</span>
        ${last[k] ? toneChip('good', formatMD(last[k])) : toneChip('muted', 'なし')}</div>`).join('')}
      <div class="xsmall muted mt8">お尻・股関節・太もも裏は、ケガの予防に特に大事です。</div>
    </div>
    <div class="card"><div class="card-title">記録（タップで編集・削除）</div>
      ${list.slice(0, ui.strengthLimit).map(strengthLine).join('') || '<div class="empty-state">まだ記録がありません。<br>「ランナー基本」をタップすると、よく使う種目がまとめて入ります。</div>'}
      ${list.length > ui.strengthLimit ? '<button class="btn btn-ghost btn-block mt8" data-act="more">さらに表示</button>' : ''}
    </div>
    ${exerciseListCard()}`;
  root.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') return openStrengthForm(ctx, {});
    if (act === 'exercise-how') return openExerciseGuide(e.target.closest('[data-act]').dataset.ex);
    if (act === 'strength-guide') return startStrengthGuide(ctx, e.target.closest('[data-act]').dataset.menu, today);
    if (act === 'more') { ui.strengthLimit += 30; return renderStrength(root, ctx); }
    const el = e.target.closest('[data-strength]');
    if (el) { const s = ctx.repo.state.strength.find((x) => x.id === el.dataset.strength); if (s) openStrengthForm(ctx, { session: s }); }
  };
}

function renderRecovery(root, ctx) {
  const today = ctx.today();
  const manual = ctx.repo.state.recovery;
  const gDaily = ctx.repo.state.garmin?.data?.daily ?? {};
  const rec = recoveryWithGarmin(ctx.repo.state); // 手入力がない日は Garmin の睡眠時間で補う
  const hSteps = ctx.repo.state.health?.data?.steps ?? {};
  const dates = [...new Set([...Object.keys(manual), ...Object.keys(gDaily), ...Object.keys(hSteps)])].filter((d) => d <= today).sort().reverse();
  const last7 = dateRange(addDays(today, -6), today).map((d) => rec[d]?.sleepHours).filter((v) => v != null);
  const avgSleep = last7.length ? Math.round((last7.reduce((a, b) => a + b, 0) / last7.length) * 10) / 10 : null;
  const readiness = assessReadiness({ runs: ctx.repo.state.runs, today, recovery: rec, garminDaily: gDaily, weekCapKm: ctx.repo.state.meta?.volumeCap?.cap ?? null });
  const rl = READINESS_LEVELS[readiness.level];
  // 歩数（14日）。今日は途中の値
  const stepDays = dateRange(addDays(today, -13), today).map((d) => ({ date: d, steps: (d === today ? todaySteps(ctx.repo.state, d) : stepsFor(ctx.repo.state, d))?.steps ?? null }));
  root.innerHTML = `
    <button class="btn btn-primary btn-block mb8" data-act="add">${manual[today] ? '今日のコンディションを編集' : '＋ 今日のコンディションを記録'}</button>
    <div class="card">
      <div class="card-title">今日の状態 <span class="chip tone-${rl.tone}">${icon(rl.icon)}${esc(rl.label)}</span></div>
      <div class="stats">
        <div class="stat"><div class="lbl">直近7日の平均睡眠</div><div class="val">${avgSleep ?? '--'}<span class="unit">時間</span></div><div class="sub">${last7.length}日分</div></div>
        ${(() => { const st = stepsSummary(ctx.repo.state, today); return st.avg7 != null ? `<div class="stat"><div class="lbl">7日平均の歩数</div><div class="val">${st.avg7.toLocaleString()}<span class="unit">歩</span></div><div class="sub">${st.days}日分</div></div>` : ''; })()}
        <div class="stat"><div class="lbl">記録日数</div><div class="val">${Object.keys(manual).length}<span class="unit">日</span></div>${Object.keys(gDaily).length ? `<div class="sub">${icon('watch')}Garmin ${Object.keys(gDaily).length}日分</div>` : ''}</div>
      </div>
      ${readiness.reasons.map((r) => `<div class="notice tone-${r.tone}">${esc(r.text)}</div>`).join('')}
    </div>
    ${dates.length ? `<div class="card"><div class="card-title">睡眠と疲労感（14日）</div><div class="chart sm"><canvas id="ct-recovery-chart"></canvas></div>
      <div class="xsmall muted mt4">棒＝睡眠時間、線＝起床時の疲労感（1 元気〜5 疲労困憊）</div></div>` : ''}
    ${stepDays.some((d) => d.steps != null) ? `<div class="card"><div class="card-title">歩数（14日）</div><div class="chart sm"><canvas id="ct-steps-chart"></canvas></div>
      <div class="xsmall muted mt4">棒＝その日の歩数（今日は途中までなので薄い色）、点線＝${STEP_BASELINE.toLocaleString()}歩（${ctx.repo.state.settings.nutrition.stepsBonus === true ? 'これより多く歩いた分だけ、食事の目標カロリーが増えます' : '1日が終わってこれより少なかった分は、食事の目標カロリーを減らします'}）</div></div>` : ''}
    <div class="card"><div class="card-title">記録（タップで編集・削除）</div>
      ${dates.slice(0, ui.recoveryLimit).map((d) => `<div class="list-item clickable" data-rec="${d}">
        <div class="main"><div class="title">${esc(formatMD(d))}</div>${manual[d] ? `<div class="meta">${esc(recoverySummary(manual[d]))}</div>` : ''}${gDaily[d] ? `<div class="meta">${esc(garminDailyLine(gDaily[d]))}</div>` : ''}${(() => { const st = stepsFor(ctx.repo.state, d); return st ? `<div class="meta">${icon('steps')}${st.steps.toLocaleString()}歩</div>` : ''; })()}</div><span class="muted">›</span></div>`).join('')
        || '<div class="empty-state">まだ記録がありません。<br>朝、体重と一緒に30秒で記録できます。</div>'}
      ${dates.length > ui.recoveryLimit ? '<button class="btn btn-ghost btn-block mt8" data-act="more">さらに表示</button>' : ''}
    </div>`;
  root.onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') return openCheckinForm(ctx, today);
    if (act === 'more') { ui.recoveryLimit += 30; return renderRecovery(root, ctx); }
    const el = e.target.closest('[data-rec]');
    if (el) openCheckinForm(ctx, el.dataset.rec);
  };
  if (dates.length) {
    const days = dateRange(addDays(today, -13), today);
    const labels = days.map(formatShort);
    renderChart('ct-recovery-chart', {
      type: 'bar',
      data: { labels, datasets: [
        { type: 'bar', label: '睡眠', data: days.map((d) => rec[d]?.sleepHours ?? null), backgroundColor: 'rgba(99,102,241,.55)', borderRadius: 4, yAxisID: 'y' },
        { type: 'line', label: '疲労感', data: days.map((d) => rec[d]?.fatigue ?? null), borderColor: '#f59e0b', backgroundColor: '#f59e0b', pointRadius: 3, spanGaps: true, yAxisID: 'y2' },
      ] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } },
        scales: {
          x: dateAxis(labels, 7),
          y: { min: 0, max: 10, ticks: { ...TICK, callback: (v) => `${v}h` }, grid: { color: GRID } },
          y2: { position: 'right', min: 1, max: 5, ticks: { ...TICK, stepSize: 1 }, grid: { display: false } },
        } },
    });
  }
  if (stepDays.some((d) => d.steps != null)) {
    const labels = stepDays.map((d) => formatShort(d.date));
    renderChart('ct-steps-chart', {
      type: 'bar',
      data: { labels, datasets: [
        { type: 'bar', label: '歩数', data: stepDays.map((d) => d.steps), backgroundColor: stepDays.map((d) => (d.date === today ? 'rgba(234,88,12,.3)' : 'rgba(234,88,12,.7)')), borderRadius: 4 },
        { type: 'line', label: `${STEP_BASELINE.toLocaleString()}歩`, data: stepDays.map(() => STEP_BASELINE), borderColor: '#64748b', borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0 },
      ] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } },
        scales: {
          x: dateAxis(labels, 7),
          y: { min: 0, suggestedMax: 12000, ticks: { ...TICK, callback: (v) => (v >= 1000 ? `${v / 1000}k` : v) }, grid: { color: GRID } },
        } },
    });
  }
}
