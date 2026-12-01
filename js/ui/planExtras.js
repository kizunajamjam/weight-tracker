// 練習の流れ・筋トレの予定の表示（ホームと計画で共通）
import { esc } from './dom.js';
import { fmtPace } from '../core/running.js';
import { exerciseLink } from './exerciseGuide.js';

const pace = (p) => (p ? ` <span class="muted">${fmtPace(p[0])}〜${fmtPace(p[1])}/km</span>` : '');

/** 練習の流れ（番号付き） */
export function stepsHtml(steps, { open = true } = {}) {
  if (!steps?.length) return '';
  const nums = '①②③④⑤⑥';
  return `<details class="wsteps" ${open ? 'open' : ''}><summary class="xsmall">練習の流れ</summary>
    ${steps.map((s, i) => `<div class="xsmall wstep">${nums[i] ?? `${i + 1}.`} ${esc(s.text)}${pace(s.pace)}</div>`).join('')}</details>`;
}

const amount = (it) => `${it.sets}×${it.reps}${it.unit === 'sec' ? '秒' : '回'}`;

/** 筋トレの予定（記録ボタン付き） */
export function strengthPlanHtml(menu, { done = false, compact = false } = {}) {
  if (!menu) return '';
  if (done) return `<div class="xsmall muted mt4">💪 ${esc(menu.title)} ✅ 記録済み</div>`;
  if (compact) return `<div class="xsmall mt4">💪 ${esc(menu.title)}（${menu.minutes}分）</div>`;
  return `<div class="notice tone-ok">💪 <strong>${esc(menu.title)}</strong>（約${menu.minutes}分）
    <div class="xsmall mt4">${menu.items.map((it) => exerciseLink(it, ` ${amount(it)}`)).join(' / ')}</div>
    <div class="xsmall muted mt4">種目名をタップするとやり方が見られます</div>
    ${menu.note ? `<div class="xsmall muted mt4">${esc(menu.note)}</div>` : ''}
    <div class="btn-row"><button class="btn btn-sm btn-primary" data-act="strength-done" data-menu="${esc(menu.key)}">✓ やった</button>
      <button class="btn btn-sm btn-ghost" data-act="strength-edit" data-menu="${esc(menu.key)}">変えて記録</button></div></div>`;
}
