// 練習の流れ・筋トレの予定の表示（ホームと計画で共通）
import { esc } from './dom.js';
import { icon } from './icons.js';
import { fmtPace } from '../core/running.js';
import { exerciseLink } from './exerciseGuide.js';
import { FORMATS } from '../core/strengthPlan.js';
import { UNILATERAL } from '../core/strength.js';

const pace = (p, hr) => (p ? ` <span class="muted">${fmtPace(p[0])}〜${fmtPace(p[1])}/km${hr ? ` · ${icon('heart')}${hr[0]}〜${hr[1]}` : ''}</span>` : '');

/** 練習の流れ（番号付き） */
export function stepsHtml(steps, { open = true } = {}) {
  if (!steps?.length) return '';
  const nums = '①②③④⑤⑥';
  return `<details class="wsteps" ${open ? 'open' : ''}><summary class="xsmall">練習の流れ</summary>
    ${steps.map((s, i) => `<div class="xsmall wstep">${nums[i] ?? `${i + 1}.`} ${esc(s.text)}${pace(s.pace, s.hr)}</div>`).join('')}</details>`;
}

const amount = (it, circuit) => `${circuit ? '' : `${it.sets}セット × `}${it.reps}${it.unit === 'sec' ? '秒' : '回'}${UNILATERAL.has(it.exerciseId) ? '（左右それぞれ）' : ''}`;

/** 休み方の説明（強化版は休憩が短い・インターバル） */
function restText(menu, f) {
  if (menu.interval) {
    const [w, r] = menu.interval.split('-');
    return `1種目${w}秒（音声ガイドのテンポ音に合わせて、時間いっぱい続ける。回数は目安）→ ${r}秒休んで次の種目へ。片脚の種目は右・左で1回ずつ。1周したら1分休む`;
  }
  if (menu.rest) return `セットの間は、脚・お尻の種目は${menu.rest.legs}秒、ほかは${menu.rest.other}秒だけ休む（短め）。全部のセットを終えてから次の種目へ`;
  return f.rest;
}

/** 順番つきのメニュー（進め方・休み方つき） */
export function menuStepsHtml(menu, { doneIds = null } = {}) {
  const f = FORMATS[menu.format] ?? FORMATS.sets;
  const circuit = menu.format === 'circuit';
  const rounds = circuit ? Math.max(...menu.items.map((it) => it.sets)) : null;
  // doneIds を渡すと、種目ごとの完了ボタン付き
  const li = (it) => {
    if (!doneIds) return `<li>${exerciseLink(it, ` ${amount(it, circuit)}`)}</li>`;
    const done = doneIds.has(it.exerciseId);
    return `<li class="chk-item ${done ? 'is-done' : ''}"><button type="button" class="chk ${done ? 'on' : ''}" data-act="strength-item" data-menu="${esc(menu.key)}" data-ex="${esc(it.exerciseId)}" aria-label="${esc(it.name)}を${done ? '未完了に戻す' : '完了にする'}">${done ? icon('check') : ''}</button>
      <span>${exerciseLink(it, ` ${amount(it, circuit)}`)}</span></li>`;
  };
  return `<div class="xsmall mt4"><strong>進め方:</strong> ${esc(f.label)}${circuit ? ` × ${rounds}周` : ''}</div>
    <ol class="how-steps xsmall ${doneIds ? 'chk-list' : ''}">${menu.items.map(li).join('')}</ol>
    <div class="xsmall muted">${esc(restText(menu, f))}。始める前に、その場足踏みと脚の前後スイングを30秒ずつ（ランの直後ならなしでOK）。</div>`;
}

/** 筋トレの予定（記録ボタン付き） */
export function strengthPlanHtml(menu, { done = false, compact = false, record = null } = {}) {
  if (!menu) return '';
  const doneIds = new Set(record?.items.map((i) => i.exerciseId) ?? []);
  const n = menu.items.filter((i) => doneIds.has(i.exerciseId)).length;
  if (done || n === menu.items.length) return `<div class="xsmall muted mt4">${icon('strength')}${esc(menu.title)} ${icon('done')}完了</div>`;
  if (compact) return `<div class="xsmall mt4">${icon('strength')}${esc(menu.title)}（${menu.minutes}分）${n ? ` · ${n}/${menu.items.length}種目 完了` : ''}</div>`;
  return `<div class="notice st-plan">${icon('strength')}<strong>${esc(menu.title)}</strong>（約${menu.minutes}分）${n ? ` <span class="chip tone-good">${n}/${menu.items.length}種目 完了</span>` : ''}
    ${menuStepsHtml(menu, { doneIds })}
    <div class="xsmall muted mt4">左の○で種目ごとに完了。種目名をタップするとやり方が見られます</div>
    ${menu.note ? `<div class="xsmall muted mt4">${esc(menu.note)}</div>` : ''}
    <button class="btn btn-sm btn-ghost btn-block mt8" data-act="strength-guide" data-menu="${esc(menu.key)}">${icon('sound')}音声ガイドで始める</button>
    <div class="btn-row"><button class="btn btn-sm btn-ghost" data-act="strength-done" data-menu="${esc(menu.key)}">✓ ${n ? '残りも全部完了' : '全部やった'}</button>
      <button class="btn btn-sm btn-ghost" data-act="strength-edit" data-menu="${esc(menu.key)}">変えて記録</button></div></div>`;
}
