// 練習の流れ・筋トレの予定の表示（ホームと計画で共通）
import { esc } from './dom.js';
import { icon } from './icons.js';
import { fmtPace } from '../core/running.js';
import { exerciseLink } from './exerciseGuide.js';
import { FORMATS, menuProgress } from '../core/strengthPlan.js';
import { UNILATERAL } from '../core/strength.js';

const pace = (p, hr) => (p ? ` <span class="muted">${fmtPace(p[0])}〜${fmtPace(p[1])}/km${hr ? ` · ${icon('heart')}${hr[0]}〜${hr[1]}` : ''}</span>` : '');

/** 練習の流れ（番号付き） */
export function stepsHtml(steps, { open = true } = {}) {
  if (!steps?.length) return '';
  const nums = '①②③④⑤⑥';
  return `<details class="wsteps" ${open ? 'open' : ''}><summary class="xsmall">練習の流れ</summary>
    ${steps.map((s, i) => `<div class="xsmall wstep">${nums[i] ?? `${i + 1}.`} ${esc(s.text)}${pace(s.pace, s.hr)}</div>`).join('')}</details>`;
}

const amount = (it, circuit) => `${circuit ? '' : `${it.sets}セット × `}${it.reps}${it.unit === 'sec' ? '秒' : '回'}${UNILATERAL.has(it.exerciseId) ? '・左右' : ''}`;

/** 休み方の説明（強化版は休憩が短い・インターバル） */
function restText(menu, f) {
  if (menu.interval) {
    const [w, r] = menu.interval.split('-');
    return `1種目${w}秒（音声ガイドのテンポ音に合わせて、時間いっぱい続ける。回数は目安）→ ${r}秒休んで次の種目へ。片脚の種目は右・左で1回ずつ。1周したら1分休む`;
  }
  if (menu.rest) return `セットの間は、脚・お尻の種目は${menu.rest.legs}秒、ほかは${menu.rest.other}秒だけ休む（短め）。全部のセットを終えてから次の種目へ`;
  return f.rest;
}

/** 進め方をひとことで（例: サーキット × 3周・45秒運動／15秒休憩） */
function formatLine(menu) {
  if (menu.format !== 'circuit') return `上から1種目ずつ${menu.rest ? '・休憩短め' : ''}`;
  const rounds = Math.max(...menu.items.map((it) => it.sets));
  const [w, r] = (menu.interval ?? '').split('-');
  return `サーキット × ${rounds}周${menu.interval ? `・${w}秒運動／${r}秒休憩` : ''}`;
}

/** 進め方・休み方・準備運動のくわしい説明（たたんで出す） */
function howDetails(menu, { checks = false, unit = 'セット' } = {}) {
  const f = FORMATS[menu.format] ?? FORMATS.sets;
  return `<details class="more st-how"><summary class="xsmall">進め方・ポイント</summary>
    <ul class="how-steps xsmall">
      <li>${esc(restText(menu, f))}</li>
      <li>始める前に、その場足踏みと脚の前後スイングを30秒ずつ（ランの直後ならなしでOK）</li>
      ${menu.note ? `<li>${esc(menu.note)}</li>` : ''}
      ${checks ? `<li>左の○は1${unit}ごとに押す（数が増え、全部で完了）。押しすぎたら右の − で戻せます。種目名をタップするとやり方が見られます</li>` : '<li>種目名をタップするとやり方が見られます</li>'}
    </ul></details>`;
}

/** 順番つきのメニュー（進め方はひとこと。くわしい説明はたたむ） */
export function menuStepsHtml(menu, { progress = null } = {}) {
  const circuit = menu.format === 'circuit';
  const unit = circuit ? '周' : 'セット';
  // progress を渡すと、種目ごとにセットを数えるボタン付き（○を押すと +1、−で 1 つ戻す）
  const li = (it, i) => {
    if (!progress) return `<li>${exerciseLink(it, ` ${amount(it, circuit)}`)}</li>`;
    const p = progress.items[i];
    const name = esc(it.name);
    const state = p.done ? '完了' : `${p.count}/${p.target}${unit}`;
    const plus = p.done && p.count >= p.target
      ? `<span class="chk on" role="img" aria-label="${name} 完了">${icon('check')}</span>`
      : `<button type="button" class="chk ${p.done ? 'on' : p.count ? 'part' : ''}" data-act="strength-set" data-d="1" data-menu="${esc(menu.key)}" data-ex="${esc(it.exerciseId)}" aria-label="${name}（${state}）。1${unit}終わった">${p.done ? icon('check') : p.count ? `<span class="chk-n">${p.count}</span>` : ''}</button>`;
    const minus = p.count ? `<button type="button" class="chk-back" data-act="strength-set" data-d="-1" data-menu="${esc(menu.key)}" data-ex="${esc(it.exerciseId)}" aria-label="${name}を1${unit}戻す">−</button>` : '';
    const left = !p.done && p.count ? ` <span class="chk-of">${p.count}/${p.target}</span>` : '';
    return `<li class="chk-item ${p.done ? 'is-done' : ''}">${plus}
      <span>${exerciseLink(it, ` ${amount(it, circuit)}`)}${left}</span>${minus}</li>`;
  };
  return `<div class="xsmall muted mt4">${esc(formatLine(menu))}</div>
    <ol class="how-steps xsmall ${progress ? 'chk-list' : ''}">${menu.items.map(li).join('')}</ol>
    ${howDetails(menu, { checks: Boolean(progress), unit })}`;
}

/** 筋トレの予定（記録ボタン付き） */
export function strengthPlanHtml(menu, { done = false, compact = false, record = null } = {}) {
  if (!menu) return '';
  const progress = menuProgress(menu, record);
  const n = progress.done;
  if (done) return `<div class="xsmall muted mt4">${icon('strength')}${esc(menu.title)} ${icon('done')}完了</div>`;
  // 全部完了しても、押しまちがいを戻せるよう、たたんだ中に一覧を残す
  if (n === menu.items.length) {
    if (compact) return `<div class="xsmall muted mt4">${icon('strength')}${esc(menu.title)} ${icon('done')}完了</div>`;
    return `<details class="more st-done mt4"><summary class="xsmall muted">${icon('strength')}${esc(menu.title)} ${icon('done')}完了</summary>${menuStepsHtml(menu, { progress })}</details>`;
  }
  if (compact) return `<div class="xsmall mt4">${icon('strength')}${esc(menu.title)}（${menu.minutes}分）${n ? ` · ${n}/${menu.items.length}種目 完了` : ''}</div>`;
  return `<div class="notice st-plan">${icon('strength')}<strong>${esc(menu.title)}</strong> <span class="muted">約${menu.minutes}分</span>${n ? ` <span class="chip tone-good">${n}/${menu.items.length}種目 完了</span>` : ''}
    ${menuStepsHtml(menu, { progress })}
    <button class="btn btn-sm btn-ghost btn-block mt8" data-act="strength-guide" data-menu="${esc(menu.key)}">${icon('sound')}音声ガイドで始める</button>
    <div class="btn-row"><button class="btn btn-sm btn-ghost" data-act="strength-done" data-menu="${esc(menu.key)}">✓ ${n ? '残りも全部完了' : '全部やった'}</button>
      <button class="btn btn-sm btn-ghost" data-act="strength-edit" data-menu="${esc(menu.key)}">変えて記録</button></div></div>`;
}
