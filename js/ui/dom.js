// UI 共通ヘルパー
import { icon } from './icons.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** ユーザー入力を HTML に埋め込むときは必ず esc() を通す */
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

export function fmtKg(v, digits = 1) {
  return v == null || !Number.isFinite(v) ? '--' : v.toFixed(digits);
}

export function signed(v, digits = 1) {
  if (v == null || !Number.isFinite(v)) return '--';
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}` : s;
}

/** 既存アプリのトーストを使う（なければ簡易表示） */
export function toast(message) {
  if (typeof window.showToast === 'function') { window.showToast(message); return; }
  console.log(message);
}

/**
 * 下から出るシート（モーダル）。
 * @returns {{ el: HTMLElement, close: () => void }}
 */
let labelSeq = 0;
/** .field の中の <label> と入力欄を for/id で結びつける（読み上げで何の入力欄か分かるように） */
export function linkLabels(root) {
  if (!root) return;
  for (const f of root.querySelectorAll('.field')) {
    const label = f.querySelector(':scope > label');
    const input = f.querySelector('input:not([type=hidden]), select, textarea');
    if (!label || !input || label.contains(input) || label.htmlFor) continue;
    if (!input.id) input.id = `ct-f${++labelSeq}`;
    label.htmlFor = input.id;
  }
  // 見出し（.lbl）しかない入力欄には aria-label を付ける
  for (const f of root.querySelectorAll('.field')) {
    const lbl = f.querySelector(':scope > .lbl');
    const input = f.querySelector('input:not([type=hidden]):not([type=checkbox]), select, textarea');
    if (lbl && input && !input.getAttribute('aria-label') && !input.labels?.length) input.setAttribute('aria-label', lbl.textContent.trim());
  }
}

/**
 * ダイアログを開いたら中へフォーカスを移し、閉じたら元のボタンへ戻す（読み上げ・キーボード操作のため）
 * @returns {() => void} 閉じるときに呼ぶ
 */
export function focusDialog(dialog) {
  const back = document.activeElement;
  dialog.setAttribute('tabindex', '-1');
  if (!dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
  return () => { if (back?.isConnected) back.focus?.({ preventScroll: true }); };
}

/** AI の画面に文を入れて開ける長さ（URL の上限より十分短く） */
export const AI_URL_MAX = 16000;

/**
 * ChatGPT・Claude を開く。文が長すぎるときは URL に入れずに開く（コピー済みの文を貼り付けてもらう）
 * @returns {boolean} 文を入れて開けたか
 */
export function openAi(target, text) {
  const q = encodeURIComponent(text);
  const fits = q.length <= AI_URL_MAX;
  const base = target === 'claude' ? 'https://claude.ai/new' : 'https://chatgpt.com/';
  window.open(fits ? `${base}?q=${q}` : base, '_blank', 'noopener');
  return fits;
}

export function openSheet(title, bodyHtml, onMount) {
  closeSheet();
  const ov = document.createElement('div');
  ov.className = 'sheet-overlay ct';
  ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="閉じる">✕</button></div>
      <div class="sheet-body">${bodyHtml}</div>
    </div>`;
  let restore = () => {};
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); restore(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
  const sheet = ov.querySelector('.sheet');
  clearErrorsOnInput(sheet);
  linkLabels(sheet);
  onMount?.(sheet, close);
  restore = focusDialog(sheet);
  return { el: sheet, close };
}

export function closeSheet() {
  document.querySelectorAll('.sheet-overlay').forEach((o) => o.remove());
}

/** 入力し直した項目のエラー表示を消す */
export function clearErrorsOnInput(root) {
  root.addEventListener('input', (e) => {
    const name = e.target.name;
    if (!name) return;
    e.target.classList.remove('invalid');
    const box = root.querySelector(`[data-err="${name}"]`);
    if (box) box.textContent = '';
    const form = root.querySelector('[data-err="form"]');
    if (form) form.textContent = '';
  });
}

/** フォームのエラー表示（errors: { field: message }） */
export function showErrors(root, errors) {
  root.querySelectorAll('.err').forEach((e) => { e.textContent = ''; });
  root.querySelectorAll('.invalid').forEach((e) => e.classList.remove('invalid'));
  for (const [field, msg] of Object.entries(errors || {})) {
    const box = root.querySelector(`[data-err="${field}"]`);
    if (box) box.textContent = msg;
    root.querySelector(`[name="${field}"]`)?.classList.add('invalid');
  }
}

/** セグメントボタン（単一選択）を有効化。選択値は container.dataset.value に入る */
export function bindSeg(container, onChange) {
  container.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    e.preventDefault();
    const toggle = container.hasAttribute('data-toggle');
    const same = container.dataset.value === b.dataset.v;
    container.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    if (toggle && same) { container.dataset.value = ''; }
    else { b.classList.add('on'); container.dataset.value = b.dataset.v; }
    onChange?.(container.dataset.value);
  });
}

export function segHtml(name, options, value, { compact = false, toggle = false, tabs = false } = {}) {
  return `<div class="seg ${compact ? 'compact' : ''} ${tabs ? 'tabs' : ''}" data-seg="${esc(name)}" data-value="${esc(value ?? '')}" ${toggle ? 'data-toggle' : ''}>
    ${options.map((o) => `<button type="button" data-v="${esc(o.value)}" class="${String(o.value) === String(value ?? '') ? 'on' : ''}">${o.icon ? icon(o.icon) : ''}${esc(o.label)}</button>`).join('')}
  </div>`;
}

export function typeBadge(type, types) {
  const t = types[type] || { short: type, color: '#475569' };
  return `<span class="type-badge" style="background:${t.color}">${esc(t.short)}</span>`;
}

export function toneChip(tone, text) {
  return `<span class="chip tone-${esc(tone)}">${esc(text)}</span>`;
}

/** アイコンつきのチップ */
export function iconChip(tone, iconName, text) {
  return `<span class="chip tone-${esc(tone)}">${iconName ? icon(iconName) : ''}${esc(text)}</span>`;
}
