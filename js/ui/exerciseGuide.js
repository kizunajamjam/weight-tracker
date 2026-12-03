// 筋トレ種目のやり方（シート表示と、種目一覧）
import { esc, openSheet } from './dom.js';
import { icon } from './icons.js';
import { EXERCISE_GUIDE } from '../core/exerciseGuide.js';
import { EXERCISES, EXERCISE_BY_ID, STRENGTH_CATEGORIES } from '../core/strength.js';

/** 種目名（タップでやり方を開く） */
export function exerciseLink(item, extra = '') {
  const id = item.exerciseId;
  if (!id || !EXERCISE_GUIDE[id]) return `${esc(item.name)}${extra}`;
  return `<button type="button" class="link how-link" data-act="exercise-how" data-ex="${esc(id)}">${esc(item.name)}</button>${extra}`;
}

export function guideHtml(id) {
  const g = EXERCISE_GUIDE[id];
  if (!g) return '<div class="small muted">説明はまだありません。</div>';
  const equip = EXERCISE_BY_ID[id]?.equip;
  return `${equip ? `<div class="notice tone-warn" style="margin-top:0">${icon('warn')}必要なもの: ${esc(equip)}。ヨガマットだけではできないので、メニューには入れていません。</div>` : ''}
    <div class="small"><strong>効くところ:</strong> ${esc(g.target)}</div>
    <div class="xsmall muted mt4">${esc(g.why)}</div>
    <div class="card-title mt12">やり方</div>
    <ol class="how-steps">${g.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <div class="card-title mt12">ポイント</div>
    <ul class="how-steps">${g.points.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
    <div class="stats mt8">
      <div class="stat"><div class="lbl">楽にするなら</div><div class="small">${esc(g.easier)}</div></div>
      <div class="stat"><div class="lbl">きつくするなら</div><div class="small">${esc(g.harder)}</div></div>
    </div>
    <div class="xsmall muted mt8">痛み（筋肉痛ではない鋭い痛み）が出たら中止してください。</div>
    <button class="btn btn-primary btn-block mt12" data-close>閉じる</button>`;
}

export function openExerciseGuide(id) {
  const e = EXERCISE_BY_ID[id];
  if (!e) return;
  openSheet(e.name, guideHtml(id));
}

const chip = (x) => `<button type="button" class="chip-btn" data-act="exercise-how" data-ex="${esc(x.id)}">${esc(x.name)}</button>`;

/** 部位ごとの種目一覧（筋トレタブ）。道具がいる種目は最後に分けて出す */
export function exerciseListCard() {
  const tools = EXERCISES.filter((x) => x.equip);
  return `<details class="card more"><summary class="small">${icon('book')}種目のやり方</summary>
    <div class="xsmall muted mt4">メニューは、ヨガマットだけでできる種目で組んでいます。</div>
    ${Object.entries(STRENGTH_CATEGORIES).map(([cat, label]) => `<div class="xsmall muted mt8">${esc(label)}</div>
      <div class="row wrap">${EXERCISES.filter((x) => x.category === cat && !x.equip).map(chip).join('')}</div>`).join('')}
    ${tools.length ? `<div class="xsmall muted mt12">道具がいる種目（メニューには入れていません）</div>
      <div class="row wrap">${tools.map((x) => `<button type="button" class="chip-btn" data-act="exercise-how" data-ex="${esc(x.id)}">${esc(x.name)}<span class="muted">（${esc(x.equip)}）</span></button>`).join('')}</div>` : ''}
  </details>`;
}
