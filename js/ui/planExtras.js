// 練習の流れ・筋トレの予定の表示（ホームと計画で共通）
import { esc } from './dom.js';
import { fmtPace } from '../core/running.js';
import { exerciseLink } from './exerciseGuide.js';
import { FORMATS } from '../core/strengthPlan.js';
import { UNILATERAL } from '../core/strength.js';

const pace = (p) => (p ? ` <span class="muted">${fmtPace(p[0])}〜${fmtPace(p[1])}/km</span>` : '');

/** 練習の流れ（番号付き） */
export function stepsHtml(steps, { open = true } = {}) {
  if (!steps?.length) return '';
  const nums = '①②③④⑤⑥';
  return `<details class="wsteps" ${open ? 'open' : ''}><summary class="xsmall">練習の流れ</summary>
    ${steps.map((s, i) => `<div class="xsmall wstep">${nums[i] ?? `${i + 1}.`} ${esc(s.text)}${pace(s.pace)}</div>`).join('')}</details>`;
}

const amount = (it, circuit) => `${circuit ? '' : `${it.sets}セット × `}${it.reps}${it.unit === 'sec' ? '秒' : '回'}${UNILATERAL.has(it.exerciseId) ? '（左右それぞれ）' : ''}`;

/** 順番つきのメニュー（進め方・休み方つき） */
export function menuStepsHtml(menu) {
  const f = FORMATS[menu.format] ?? FORMATS.sets;
  const circuit = menu.format === 'circuit';
  const rounds = circuit ? Math.max(...menu.items.map((it) => it.sets)) : null;
  return `<div class="xsmall mt4"><strong>進め方:</strong> ${esc(f.label)}${circuit ? ` × ${rounds}周` : ''}</div>
    <ol class="how-steps xsmall">${menu.items.map((it) => `<li>${exerciseLink(it, ` ${amount(it, circuit)}`)}</li>`).join('')}</ol>
    <div class="xsmall muted">${esc(f.rest)}。始める前に、その場足踏みと脚の前後スイングを30秒ずつ（ランの直後ならなしでOK）。</div>`;
}

/** 筋トレの予定（記録ボタン付き） */
export function strengthPlanHtml(menu, { done = false, compact = false } = {}) {
  if (!menu) return '';
  if (done) return `<div class="xsmall muted mt4">💪 ${esc(menu.title)} ✅ 記録済み</div>`;
  if (compact) return `<div class="xsmall mt4">💪 ${esc(menu.title)}（${menu.minutes}分）</div>`;
  return `<div class="notice tone-ok">💪 <strong>${esc(menu.title)}</strong>（約${menu.minutes}分）
    ${menuStepsHtml(menu)}
    <div class="xsmall muted mt4">種目名をタップするとやり方が見られます</div>
    ${menu.note ? `<div class="xsmall muted mt4">${esc(menu.note)}</div>` : ''}
    <button class="btn btn-sm btn-ghost btn-block mt8" data-act="strength-guide" data-menu="${esc(menu.key)}">🔊 音声ガイドで始める</button>
    <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="strength-done" data-menu="${esc(menu.key)}">✓ やった</button>
      <button class="btn btn-sm btn-ghost" data-act="strength-edit" data-menu="${esc(menu.key)}">変えて記録</button></div></div>`;
}
