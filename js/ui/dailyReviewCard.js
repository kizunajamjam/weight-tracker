// ホームの「今日の振り返りを AI に」: その日のすべてをまとめて AI（ChatGPT・Claude）に送る。
// 送っていない日（点数を出していない日）があれば、その日の記録もまとめて一緒に送り、日ごとに点数を出してもらう。
// 点数（100点満点）・項目ごとの点・よかった点・改善点・明日のミッションは、AI の答えの中に絵文字とバーで楽しく出してもらう
import { buildDailyReviewPrompt, pendingReviewDates } from '../core/dailyReview.js';
import { addDays, formatMD } from '../core/date.js';
import { esc, toast } from './dom.js';
import { icon } from './icons.js';

const ui = { open: false };

/** 振り返る日（夜中の0〜4時は前の日） */
export function reviewDate(today, hour = new Date().getHours()) {
  return hour < 5 ? addDays(today, -1) : today;
}

/**
 * @param {object} state
 * @param {string} today
 * @param {number} [hour] 今の時（テスト用）
 */
export function dailyReviewCard(state, today, hour = new Date().getHours()) {
  const date = reviewDate(today, hour);
  const evening = hour >= 17 || hour < 5;
  const pending = pendingReviewDates(state, date);
  const sent = Boolean(state.reviewLog?.[date]);
  return `<details class="card more" data-dr-card ${evening || ui.open ? 'open' : ''}>
    <summary><strong>${icon('robot')}${date === today ? '今日' : esc(formatMD(date))}の振り返りを AI に（寝る前に）</strong></summary>
    <div class="xsmall muted mt8">体重・練習・筋トレ・ストレッチ・歩数・食事・体調・明日の予定をまとめて送ると、AI が総合点（100点満点）・項目ごとの点・よかった点・改善点・明日のミッションを返してくれます。食事と体調を記録してから送るのがおすすめです。</div>
    <div class="row wrap mt8">
      <button class="btn btn-primary btn-sm" data-dr="open" data-target="chatgpt">${icon('robot')}ChatGPT に送る</button>
      <button class="btn btn-primary btn-sm" data-dr="open" data-target="claude">${icon('robot')}Claude に送る</button>
      <button class="btn btn-ghost btn-sm" data-dr="copy">${icon('copy')}文をコピーだけ</button>
    </div>
    ${pending.length ? `<div class="notice tone-info xsmall" style="margin-top:8px">${icon('calendar')}まだ点数を出していない日（${pending.map((d) => esc(formatMD(d))).join('・')}）の記録も、まとめて一緒に送ります。日ごとに点数を出してもらえます。</div>` : ''}
    ${sent ? `<div class="xsmall muted mt4">${icon('check')}${date === today ? '今日' : esc(formatMD(date))}の分は送信済みです（もう一度送ってもOK）。</div>` : ''}
    <div class="xsmall muted mt4">AI の画面が開いたら、そのまま送信してください（入っていなければ、長押しで貼り付け）。</div>
  </details>`;
}

/** カードのボタン（ホームの描画のたびに呼ぶ） */
export function bindDailyReview(root, ctx) {
  const card = root.querySelector('[data-dr-card]');
  if (!card) return;
  card.addEventListener('toggle', () => { ui.open = card.open; });
  card.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-dr]');
    if (!el) return;
    const date = reviewDate(ctx.today());
    const extraDates = pendingReviewDates(ctx.repo.state, date);
    const text = buildDailyReviewPrompt(ctx.repo.state, date, { extraDates });
    // タップの直後（await の前）にコピーと新しいタブを始める。待ってからだと iPhone でブロックされる
    const copying = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
    if (el.dataset.dr === 'open') {
      const q = encodeURIComponent(text);
      window.open(el.dataset.target === 'claude' ? `https://claude.ai/new?q=${q}` : `https://chatgpt.com/?q=${q}`, '_blank', 'noopener');
    }
    let ok = true;
    try { await copying; } catch { ok = false; }
    // AI を開いたか、コピーできたら「送った」ことにする（まとめた日も）。点数を出していない日は、次の振り返りにまとめて入る
    if (el.dataset.dr === 'open' || ok) ctx.repo.markReviewsSent([...extraDates, date]);
    toast(ok ? `振り返りの文をコピーしました${extraDates.length ? `（${extraDates.length + 1}日分）` : ''}。AI に送ってください` : 'コピーできませんでした');
  });
}
