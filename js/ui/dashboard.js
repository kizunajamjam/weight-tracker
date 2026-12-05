// ホーム: 今日やることだけを、すっきり表示する
//   1. 大会までの日数（1行）
//   2. 今日の練習（完了の記録・ストレッチ）
//   3. 朝の記録（体重だけ。体調はシートで）
//   4. 今日のまとめ（体重・今週・食事・体調・歩数を1行ずつ。タップで各タブへ）
import { esc, fmtKg, signed, toneChip, iconChip, toast } from './dom.js';
import { icon } from './icons.js';
import { openRunForm, openSkipForm, runLine } from './forms.js';
import { buildDashboard } from '../core/summary.js';
import { PLAN_TYPES } from '../core/config.js';
import { RATE_LEVELS } from '../core/weight.js';
import { READINESS_LEVELS } from '../core/readiness.js';
import { STATUS_LABELS } from '../core/plan.js';
import { STRENGTH_MENUS } from '../core/strengthPlan.js';
import { dailyReviewCard, bindDailyReview } from './dailyReviewCard.js';
import { stepsHtml, strengthPlanHtml } from './planExtras.js';
import { termBtn, termKeyFor } from '../core/glossary.js';
import { openExerciseGuide } from './exerciseGuide.js';
import { startStrengthGuide } from './workoutPlayer.js';
import { openRunGuide } from './runGuide.js';
import { paceRangeFor, hrRangeFor } from '../core/fitness.js';
import { openCheckinForm, recoverySummary, garminDailyLine, openStrengthForm, strengthLine, openQuickAdd, guessSlot } from './careForms.js';
import { setTrainingTab } from './training.js';
import { stretchLine, openStretchSheet } from './stretch.js';
import { maybeShowWeeklyReport } from './review.js';
import { fmtPace } from '../core/running.js';
import { formatMD, formatShort, dayOfWeek } from '../core/date.js';
import { ValidationError } from '../data/repo.js';

export function renderDashboard(root, ctx) {
  const today = ctx.today();
  const vm = buildDashboard(ctx.repo.state, today);
  vm.stretchHtml = stretchLine(ctx.repo.state, today);
  vm.strengthRecord = vm.strength.plan ? ctx.repo.strengthForMenu(today, vm.strength.plan.key) : null;
  root.innerHTML = `
    ${heroHtml(vm)}
    ${hrZonesNotice(vm, ctx)}
    ${trainingCard(vm)}
    ${morningCard(vm)}
    ${summaryCard(vm, ctx)}
    ${dailyReviewCard(ctx.repo.state, today)}
  `;
  bind(root, ctx, vm);
  bindDailyReview(root, ctx);
  maybeShowWeeklyReport(ctx);
}

/** 心拍ゾーン（アプリ全体の基準）が新しくなったら、時計の設定を合わせるよう知らせる */
function hrZonesNotice(vm, ctx) {
  const m = vm.tz?.hrModel;
  if (!m || !m.confirmed || ctx.repo.state.meta.hrZonesSeen === m.signature) return '';
  const first = !ctx.repo.state.meta.hrZonesSeen;
  return `<div class="card slim"><div class="small">${icon('watch')}${first ? `あなたの心拍の基準が決まりました（乳酸閾値の心拍 ${m.lthr.lthr}拍）。時計の心拍ゾーンを、アプリと同じにしましょう` : `心拍の基準が新しくなりました（乳酸閾値の心拍 ${m.lthr.lthr}拍）。時計の心拍ゾーンも合わせてください`}。
    <div class="xsmall muted mt4">Z1 ${m.zones[0].from}・Z2 ${m.zones[1].from}・Z3 ${m.zones[2].from}・Z4 ${m.zones[3].from}・Z5 ${m.zones[4].from}（各ゾーンの下限）</div>
    <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="goto-hr-zones">入れ方を見る</button><button class="btn btn-sm btn-ghost" data-act="hr-zones-done" data-sig="${m.signature}">時計に入れた</button></div></div></div>`;
}

function heroHtml({ race, today }) {
  const days = race.daysToRace > 0 ? `大会まで <strong>${race.daysToRace}</strong>日` : race.daysToRace === 0 ? '<strong>今日は大会！</strong>' : '大会終了';
  return `<div class="hero-line"><span class="xsmall muted">${esc(formatMD(today))}</span>
    <span class="hero-days">${days}</span>${toneChip('info', race.phase)}</div>`;
}

/** 朝の記録: 体重を入れるだけ。体調（睡眠・疲労など）は「体調も記録」から */
function morningCard(vm) {
  const w = vm.weight.todayWeight;
  const r = vm.recovery;
  const g = vm.garminToday ? `<div class="xsmall muted mt4">${esc(garminDailyLine(vm.garminToday))}</div>` : '';
  if (w != null) {
    return `<div class="card slim"><div class="row between">
        <span class="small">${icon('scale')}今朝 <strong>${fmtKg(w)}kg</strong>${r ? ` · ${esc(recoverySummary(r))}` : ''}</span>
        <button class="link" data-act="edit-checkin">${r ? '編集' : '体調も記録'}</button></div>${vm.weight.blip ? `<div class="xsmall muted mt4">${icon('drop')}${esc(vm.weight.blip)}</div>` : ''}${g}</div>`;
  }
  return `<div class="card slim">
    <form class="row" data-form="quick-weight" novalidate>
      <span class="small" style="white-space:nowrap">${icon('scale')}今朝の体重</span>
      <input class="grow" type="number" name="weight" inputmode="decimal" step="0.1" placeholder="${fmtKg(vm.weight.latest?.weight ?? 70)}" aria-label="今朝の体重">
      <button class="btn btn-primary btn-sm" type="submit">記録</button>
    </form>
    <div class="err small" data-err="weight"></div>
    <div class="row between mt4">${g || '<span></span>'}<button class="link nowrap" data-act="edit-checkin">体調も記録</button></div>
  </div>`;
}

/** 今日のまとめ（1行ずつ。タップで各タブへ） */
function summaryCard(vm, ctx) {
  const w = vm.weight;
  const rate = w.rateLevel ? RATE_LEVELS[w.rateLevel] : null;
  const wk = vm.week;
  const n = vm.nutrition;
  const s = vm.steps;
  const soy = ctx.repo.state.mealPresets.find((p) => p.key === 'soy') ?? ctx.repo.state.mealPresets.find((p) => p.name.includes('ソイプロテイン'));
  const soyDone = (slot) => n.meals.some((m) => m.slot === slot && soy && m.presetId === soy.id);
  const soyChip = (slot, label) => (soyDone(slot) ? `<span class="chip tone-good">✓${label}</span>` : `<button class="chip-btn" data-act="soy" data-slot="${slot}">＋${label}</button>`);
  const row = (goto, icon, label, value, extra = '') => `<div class="sum-row" data-goto-row="${goto}">
      <span class="sum-ico">${icon}</span><span class="sum-label">${label}</span><span class="sum-val">${value}</span>${extra}<span class="sum-arrow">›</span></div>`;
  const rows = [
    row('graph', icon('scale'), '体重', w.avg7 ? `${fmtKg(w.avg7.avg)}kg <span class="muted">· 目標まで ${w.remaining > 0 ? `${fmtKg(w.remaining)}kg` : '達成'}</span>` : '<span class="muted">記録なし</span>',
      w.onPlanFast ? toneChip('warn', '計画どおり') : rate ? toneChip(rate.tone, rate.label) : ''),
    row('plan', icon('run'), '今週', `${wk.actualKm} / ${wk.targetKm}km <span class="muted">· ${wk.actualRuns}回</span>`,
      `<span class="mini-prog"><span style="width:${Math.min(100, wk.pct ?? 0)}%"></span></span>`),
    row('meals', icon('meal'), '食事', `${n.totals.kcal.toLocaleString()} / ${n.evals.kcal.min.toLocaleString()}〜${n.evals.kcal.max.toLocaleString()}kcal <span class="muted">· P ${Math.round(n.totals.protein)}/${n.evals.protein.min}〜${n.evals.protein.max}g</span>`),
  ];
  if (s.today || s.yesterday || s.avg7 != null) {
    const at = s.today?.at ? new Date(s.today.at) : null;
    const atText = at && !Number.isNaN(at.getTime()) ? `${s.today.source === 'garmin' ? icon('watch', { label: 'Garmin' }) : icon('phone', { label: 'iPhone' })}${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}時点` : '';
    rows.splice(1, 0, row('recovery', icon('steps'), '歩数', `${s.today ? `今日 <strong>${s.today.steps.toLocaleString()}</strong>${atText ? ` <span class="muted xsmall">${atText}</span>` : ''}` : '今日 --'}${s.yesterday ? ` <span class="muted">· 昨日 ${s.yesterday.steps.toLocaleString()}</span>` : ''}`));
  }
  return `<div class="card">
    <div class="card-title">今日のまとめ</div>
    ${rows.join('')}
    ${soy ? `<div class="row between mt8"><span class="xsmall muted">${icon('milk')}ソイプロテイン ${soyChip('breakfast', '朝')} ${soyChip('dinner', '夜')}</span>
      <button class="btn btn-ghost btn-sm" data-act="add-meal">＋ 食事</button></div>` : ''}
  </div>`;
}

function paceText(range) {
  return range ? `${fmtPace(range[0])}〜${fmtPace(range[1])}/km` : '';
}

/** いちばん重い理由（痛みなど）を先に */
function topReason(readiness) {
  const sev = { danger: 0, warn: 1 };
  return [...readiness.reasons].sort((a, b) => (sev[a.tone] ?? 2) - (sev[b.tone] ?? 2))[0];
}

function trainingCard(vm) {
  const { training, readiness, adjustment } = vm;
  const rl = READINESS_LEVELS[readiness.level];
  const s = training.session;
  const e = training.effective;
  let body;
  if (s && e.type === 'soccer') {
    body = `<div class="mid">${icon('soccer')}${esc(e.title)}</div>
      ${e.detail && e.detail !== e.title ? `<div class="small muted mt4">${esc(e.detail)}</div>` : ''}
      <div class="small mt4">今日はランなし。試合前は動的ストレッチでしっかり温め、終わったら補食（糖質＋タンパク質）を。</div>`;
  } else if (!s || e.type === 'rest') {
    body = `<div class="mid">${icon('bed')}休養日</div>
      <div class="small muted mt4">ストレッチ・睡眠を優先。${s?.adjustment?.applied ? '（体調に合わせて休養に変更済み）' : ''}</div>`;
  } else {
    const t = PLAN_TYPES[e.type];
    const st = STATUS_LABELS[training.status];
    body = `<div class="row wrap"><span class="type-badge" style="background:${t.color}">${esc(t.short)}</span>
        <span class="mid">${esc(e.title)}</span>${termBtn(termKeyFor(e))}${training.status !== 'planned' ? iconChip(training.status === 'done' ? 'good' : 'muted', st.icon, st.label) : ''}</div>
      <div class="row mt4"><span class="big">${e.distanceKm}</span><span class="unit">km</span>
        ${paceRangeFor(e, vm.tz) ? `<span class="small muted" style="margin-left:8px">${paceText(paceRangeFor(e, vm.tz))}</span>` : ''}</div>
      ${hrRangeFor(e, vm.tz) ? `<div class="xsmall muted">${icon('heart')}心拍 ${hrRangeFor(e, vm.tz)[0]}〜${hrRangeFor(e, vm.tz)[1]}拍${['interval', 'threshold'].includes(e.type) ? '（心拍は遅れて上がるので、本数・区間の後半で届けばOK）' : ['easy', 'recovery', 'long'].includes(e.type) ? '（これより上がるならペースを落とす）' : ''}</div>` : ''}
      ${e.detail ? `<div class="small mt4">${esc(e.detail)}</div>` : ''}
      ${stepsHtml(vm.workout)}
      ${vm.workout && training.status === 'planned' ? `<button class="btn btn-sm btn-ghost btn-block mt8" data-act="run-guide">${icon('sound')}音声ガイドで走る</button>` : ''}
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
  } else if (s && training.status === 'partial') {
    // 予定より短かった: 足りないぶんを記録するか、完了扱いにする
    actions = `<div class="btn-row"><button class="btn btn-ghost" data-act="record-free">＋ ランを記録</button><button class="btn btn-ghost" data-act="mark-done">完了扱いにする</button></div>`;
  } else if (training.status === 'done' || training.runsToday.length) {
    actions = ''; // 予定のランは済んでいる（休養日に走った日も）ので、記録ボタンは出さない
  } else {
    actions = `<div class="btn-row"><button class="btn btn-ghost" data-act="record-free">＋ ランを記録</button></div>`;
  }
  const easyToday = s && ['easy', 'recovery', 'long'].includes(e.type) && training.status === 'planned';
  const hardNote = vm.tooHard && easyToday
    ? `<div class="notice tone-warn">前回の${PLAN_TYPES[vm.tooHard.run.type]?.short ?? ''}（${esc(formatShort(vm.tooHard.run.date))}）は${esc(vm.tooHard.check.text.split('。')[0])}。今日は会話できるペースを意識しましょう。</div>` : '';
  // 筋トレの予定（体調が悪い日・目標回数に達した週は出さない）
  const st = vm.strength;
  // 予定のメニューを途中まで完了しているときは出し続ける。まだのときは、体調が悪い日・今週の回数に達した週は出さない
  const rec = vm.strengthRecord;
  // 記録が1つでもあれば（全部完了でも）出す。完了後はたたんで、押しまちがいを戻せるようにする
  // 足が痛い日は、体調が悪くても（足をかばう）筋トレを出す
  const strengthHtml = st.plan && (rec || (!st.today.length && (st.footPain || (readiness.level !== 'rest' && st.week.count < st.target))))
    ? `${st.footPain && !rec ? `<div class="xsmall muted mt8">${icon('info')}足の痛みの記録があるので、立つ種目・つま先を使う種目を、寝てできる種目に替えています</div>` : ''}${strengthPlanHtml(st.plan, { record: rec })}` : '';
  const tip = vm.nutrition.tips?.[0] ? `<div class="xsmall muted mt8">${icon('meal')}${esc(vm.nutrition.tips[0])}</div>` : '';
  const done = training.runsToday.length || vm.strength.today.length
    ? `<div class="day-sec done-sec"><div class="day-tag">${icon('done')}今日やったこと</div>${training.runsToday.map(runLine).join('')}${vm.strength.today.map(strengthLine).join('')}</div>` : '';
  const others = training.others.length ? `<div class="xsmall muted mt8">ほかの予定: ${training.others.map((o) => esc(o.title)).join('、')}</div>` : '';
  return `<div class="card hero" style="border-color:${s && e.type !== 'rest' ? PLAN_TYPES[e.type].color : 'var(--border)'}">
    <div class="card-title">今日のトレーニング <span class="chip tone-${rl.tone}">${icon(rl.icon)}${esc(rl.label)}</span></div>
    ${readiness.level !== 'good' && topReason(readiness) ? `<div class="xsmall" style="color:var(--tone-${rl.tone}-fg);margin:-4px 0 8px">${esc(topReason(readiness).text.split('。')[0])}</div>` : ''}
    ${body}${hardNote}${adj}${actions}${strengthHtml}${done}${others}${tip}
    ${vm.stretchHtml ?? ''}</div>`;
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
    else if (act === 'mark-done') { ctx.repo.markSessionDone(s.id); toast('完了にしました'); }
    else if (act === 'skip-session') openSkipForm(ctx, s);
    else if (act === 'clear-status') ctx.repo.clearSessionStatus(s.id);
    else if (act === 'apply-adj') { ctx.repo.applyAdjustment(s.id, vm.adjustment); toast('今日の予定を調整しました'); }
    else if (act === 'revert-adj') ctx.repo.revertAdjustment(s.id);
    else if (act === 'edit-checkin') openCheckinForm(ctx, vm.today);
    else if (act === 'open-stretch') openStretchSheet(ctx, vm.today);
    else if (act === 'record-strength') openStrengthForm(ctx, {});
    else if (act === 'exercise-how') openExerciseGuide(e.target.closest('[data-act]').dataset.ex);
    else if (act === 'goto-hr-zones') window.WT?.showPage('settings');
    else if (act === 'hr-zones-done') { ctx.repo.markHrZonesSeen(e.target.closest('[data-act]').dataset.sig); toast('時計の心拍ゾーンを設定済みにしました'); }
    else if (act === 'run-guide') openRunGuide(s, vm.race.date, vm.tz.zones, { hr: vm.tz.hr, onRecord: () => openRunForm(ctx, { session: s }) });
    else if (act === 'strength-guide') startStrengthGuide(ctx, e.target.closest('[data-act]').dataset.menu, vm.today);
    else if (act === 'strength-set') {
      const el = e.target.closest('[data-act]');
      const menu = STRENGTH_MENUS[el.dataset.menu];
      if (menu) ctx.repo.stepStrengthSet(menu, vm.today, el.dataset.ex, Number(el.dataset.d));
    } else if (act === 'strength-done' || act === 'strength-edit') {
      const menu = STRENGTH_MENUS[e.target.closest('[data-act]').dataset.menu];
      if (!menu) return;
      if (act === 'strength-edit') openStrengthForm(ctx, { date: vm.today, items: menu.items, note: menu.title });
      else { ctx.repo.addStrengthFromMenu(menu, vm.today); toast('筋トレを記録しました'); }
    }
    else if (act === 'goto-strength') { setTrainingTab('strength'); window.WT?.showPage('runs'); }
    else if (act === 'add-meal') openQuickAdd(ctx, { date: vm.today, slot: guessSlot() });
    else if (act === 'soy') {
      const soy = ctx.repo.state.mealPresets.find((p) => p.key === 'soy') ?? ctx.repo.state.mealPresets.find((p) => p.name.includes('ソイプロテイン'));
      const slot = e.target.closest('[data-act]').dataset.slot;
      if (soy) { ctx.repo.addMealFromPreset(soy.id, vm.today, slot); toast(`ソイプロテイン（${slot === 'breakfast' ? '朝' : '夜'}）を記録しました`); }
    }
    const rowEl = e.target.closest('[data-goto-row]');
    if (rowEl && !act) {
      const g = rowEl.dataset.gotoRow;
      if (g === 'recovery') { setTrainingTab('recovery'); window.WT?.showPage('runs'); }
      else window.WT?.showPage(g);
      return;
    }
    const strengthEl = e.target.closest('[data-strength]');
    if (strengthEl && !act) {
      const st = ctx.repo.state.strength.find((x) => x.id === strengthEl.dataset.strength);
      if (st) openStrengthForm(ctx, { session: st });
    }
  };
  root.querySelector('[data-form="quick-weight"]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const box = root.querySelector('[data-err="weight"]');
    try {
      ctx.repo.upsertWeight(vm.today, e.target.weight.value);
      toast('体重を記録しました');
    } catch (err) {
      if (box) box.textContent = err instanceof ValidationError ? err.errors.weight || err.message : err.message;
    }
  });
}
