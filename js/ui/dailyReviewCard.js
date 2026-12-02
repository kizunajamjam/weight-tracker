// ホームの「今日の振り返り（AI）」: その日のすべてを AI に送り、総合点と改善点を返してもらって記録する
//   ① AI への文をコピー（ChatGPT / Claude を開く）→ ② 答えを貼り付け → 読み込むと保存
//   保存した「明日いちばん大事なこと」は、翌日のホームに出す
import { buildDailyReviewPrompt, parseDailyReviewReply, REVIEW_AREAS, scoreTone } from '../core/dailyReview.js';
import { addDays, formatMD } from '../core/date.js';
import { esc, toast, toneChip } from './dom.js';
import { icon } from './icons.js';

const ui = { reply: '', error: '', open: false, redo: false };

/** 振り返る日（夜中の0〜4時は前の日） */
export function reviewDate(today, hour = new Date().getHours()) {
  return hour < 5 ? addDays(today, -1) : today;
}

const scoreBadge = (score) => `<span class="dr-score dr-${scoreTone(score)}">${score}<small>点</small></span>`;

function resultHtml(date, r) {
  return `<div class="row between"><div class="small"><strong>${esc(formatMD(date))}の振り返り</strong></div>${scoreBadge(r.score)}</div>
    ${Object.keys(r.scores ?? {}).length ? `<div class="row wrap mt4">${REVIEW_AREAS.filter((a) => r.scores[a.key] != null).map((a) => toneChip(scoreTone(r.scores[a.key]), `${a.label} ${r.scores[a.key]}`)).join('')}</div>` : ''}
    ${r.summary ? `<div class="small mt8">${esc(r.summary)}</div>` : ''}
    ${r.good?.length ? `<div class="xsmall mt8"><strong>${icon('check')}よかった点</strong><ul class="dr-list">${r.good.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${r.improve?.length ? `<div class="xsmall mt4"><strong>${icon('flag')}改善点</strong><ul class="dr-list">${r.improve.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${r.tomorrow ? `<div class="notice tone-ok xsmall" style="margin-top:8px"><strong>明日いちばん大事なこと:</strong> ${esc(r.tomorrow)}</div>` : ''}`;
}

/**
 * @param {object} state
 * @param {string} today
 * @param {number} [hour] 今の時（テスト用）
 */
export function dailyReviewCard(state, today, hour = new Date().getHours()) {
  const date = reviewDate(today, hour);
  const saved = state.dailyReviews?.[date];
  const prev = date === today ? state.dailyReviews?.[addDays(today, -1)] : null;
  // 昨日の「明日いちばん大事なこと」を、今日の朝〜夕方に出す
  const yesterdayTip = prev?.tomorrow && !saved && hour < 17
    ? `<div class="card slim"><div class="xsmall muted">${icon('robot')}昨日の振り返り（${prev.score}点）から</div><div class="small mt4"><strong>今日いちばん大事なこと:</strong> ${esc(prev.tomorrow)}</div></div>` : '';
  if (saved && !ui.redo) {
    return `${yesterdayTip}<div class="card" data-dr-card>${resultHtml(date, saved)}
      <div class="row wrap mt8"><button class="link xsmall" data-dr="redo">AI にもう一度見てもらう</button></div></div>`;
  }
  const evening = hour >= 17 || hour < 5;
  return `${yesterdayTip}<details class="card more" data-dr-card ${evening || ui.open ? 'open' : ''}>
    <summary><strong>${icon('robot')}${date === today ? '今日' : `${esc(formatMD(date))}`}の振り返りを AI に（寝る前に）</strong></summary>
    <div class="xsmall muted mt8">体重・練習・筋トレ・ストレッチ・歩数・食事・体調・明日の予定をまとめて送り、総合点（100点満点）と改善点を返してもらいます。食事と体調を記録してから送るのがおすすめです。</div>
    <div class="row wrap mt8">
      <button class="btn btn-primary btn-sm" data-dr="copy">${icon('copy')}① AI への文をコピー</button>
      <button class="btn btn-ghost btn-sm" data-dr="open" data-target="chatgpt">ChatGPT を開く</button>
      <button class="btn btn-ghost btn-sm" data-dr="open" data-target="claude">Claude を開く</button>
    </div>
    <div class="field mt12"><label>② AI の答え（全部そのまま貼り付けてOK）</label>
      <textarea data-dr-reply rows="3" placeholder='{"score":…} を含む答え'>${esc(ui.reply)}</textarea></div>
    <div class="row wrap">
      <button class="btn btn-ghost btn-sm" data-dr="paste">${icon('download')}クリップボードから貼り付け</button>
      <button class="btn btn-primary btn-sm" data-dr="save">読み込んで記録</button>
      ${ui.redo ? '<button class="btn btn-ghost btn-sm" data-dr="cancel">やめる</button>' : ''}
    </div>
    ${ui.error ? `<div class="notice tone-warn">${esc(ui.error)}</div>` : ''}
  </details>`;
}

/** カードのボタン（ホームの描画のたびに呼ぶ） */
export function bindDailyReview(root, ctx) {
  const card = root.querySelector('[data-dr-card]');
  if (!card) return;
  card.querySelector('[data-dr-reply]')?.addEventListener('input', (e) => { ui.reply = e.target.value; });
  card.addEventListener('toggle', () => { ui.open = card.open; });
  card.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-dr]');
    if (!el) return;
    const act = el.dataset.dr;
    const today = ctx.today();
    const date = reviewDate(today);
    if (act === 'copy' || act === 'open') {
      const text = buildDailyReviewPrompt(ctx.repo.state, date);
      // タップの直後（await の前）にコピーと新しいタブを始める。待ってからだと iPhone でブロックされる
      const copying = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
      if (act === 'open') {
        const q = encodeURIComponent(text);
        window.open(el.dataset.target === 'claude' ? `https://claude.ai/new?q=${q}` : `https://chatgpt.com/?q=${q}`, '_blank', 'noopener');
      }
      try { await copying; toast('AI への文をコピーしました。AI に貼り付けて送ってください'); } catch { toast('コピーできませんでした'); }
      return;
    }
    if (act === 'redo') { ui.redo = true; ui.open = true; ctx.repo.notify(); return; }
    if (act === 'cancel') { ui.redo = false; ui.reply = ''; ui.error = ''; ctx.repo.notify(); return; }
    if (act === 'paste') {
      try { ui.reply = await navigator.clipboard.readText(); } catch { toast('クリップボードを読めませんでした。長押しで貼り付けてください'); return; }
      card.querySelector('[data-dr-reply]').value = ui.reply;
    }
    if (act === 'paste' || act === 'save') {
      ui.reply = card.querySelector('[data-dr-reply]')?.value ?? ui.reply;
      const r = parseDailyReviewReply(ui.reply, { defaultDate: date, today });
      if (!r.ok) { ui.error = r.error; ui.open = true; ctx.repo.notify(); return; }
      try {
        ctx.repo.saveDailyReview(r.review);
      } catch (err) { ui.error = err.message; ctx.repo.notify(); return; }
      ui.reply = ''; ui.error = ''; ui.redo = false; ui.open = false;
      toast(`振り返りを記録しました（${r.review.score}点）`);
    }
  });
}
