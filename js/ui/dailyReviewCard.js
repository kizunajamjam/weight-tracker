// ホームの「AI コーチに聞く」
// ・今からどうする？: 今の時刻までの記録・まだのこと・このあと食べられる量を送って、寝るまでにやると良いことを時刻つきで聞く
// ・今日の振り返り（寝る前）: その日のすべてをまとめて送る。送っていない日（点数を出していない日）があれば、その日の記録もまとめて一緒に送り、日ごとに点数を出してもらう
// 点数・バー・よかった点・改善点・ミッションは、AI の答えの中に絵文字で楽しく出してもらう（アプリには取り込まない）
import { buildDailyReviewPrompt, buildNowAdvicePrompt, pendingReviewDates } from '../core/dailyReview.js';
import { addDays, formatMD } from '../core/date.js';
import { esc, toast } from './dom.js';
import { icon } from './icons.js';

const ui = { open: false };

/** 振り返る日（夜中の0〜4時は前の日） */
export function reviewDate(today, hour = new Date().getHours()) {
  return hour < 5 ? addDays(today, -1) : today;
}

// 同じ名前のボタンが2組あるので、読み上げでは何を送るかまで言う
const buttons = (kind, label) => `<div class="row wrap mt8" role="group" aria-label="${esc(label)}">
      <button class="btn btn-ghost btn-sm" data-dr="open" data-kind="${kind}" data-target="chatgpt" aria-label="ChatGPT に送る（${esc(label)}）">${icon('robot')}ChatGPT に送る</button>
      <button class="btn btn-ghost btn-sm" data-dr="open" data-kind="${kind}" data-target="claude" aria-label="Claude に送る（${esc(label)}）">${icon('robot')}Claude に送る</button>
      <button class="btn btn-ghost btn-sm" data-dr="copy" data-kind="${kind}" aria-label="文をコピーだけ（${esc(label)}）">${icon('copy')}文をコピーだけ</button>
    </div>`;

/**
 * @param {object} state
 * @param {string} today
 * @param {number} [hour] 今の時（テスト用）
 */
export function dailyReviewCard(state, today, hour = new Date().getHours()) {
  const date = reviewDate(today, hour);
  const evening = hour >= 21 || hour < 5;
  const pending = pendingReviewDates(state, date);
  const sent = Boolean(state.reviewLog?.[date]);
  const dayName = date === today ? '今日' : esc(formatMD(date));
  const now = `<section class="dr-sec" aria-labelledby="dr-now-h">
      <h3 class="dr-h" id="dr-now-h">${icon('timer')}今からどうする？</h3>
      <div class="xsmall muted">今の時刻までの記録・まだやっていないこと・このあと食べられる量を送ると、寝るまでにやると良いことを、時刻つきで教えてくれます。</div>
      ${buttons('now', '今からどうするかを AI に聞く')}
    </section>`;
  const review = `<section class="dr-sec" aria-labelledby="dr-rv-h">
      <h3 class="dr-h" id="dr-rv-h">${icon('calendar')}${dayName}の振り返り（寝る前に）</h3>
      <div class="xsmall muted">体重・練習・筋トレ・ストレッチ・歩数・食事・体調・明日の予定をまとめて送ると、総合点（100点満点）・項目ごとの点・よかった点・改善点・明日のミッションを返してくれます。</div>
      ${buttons('review', `${dayName}の振り返りを AI に送る`)}
      ${pending.length ? `<div class="notice tone-info xsmall" style="margin-top:8px">${icon('calendar')}まだ点数を出していない日（${pending.map((d) => esc(formatMD(d))).join('・')}）の記録も、まとめて一緒に送ります。日ごとに点数を出してもらえます。</div>` : ''}
      ${sent ? `<div class="xsmall muted mt4">${icon('check')}${dayName}の分は送信済みです（もう一度送ってもOK）。</div>` : ''}
    </section>`;
  return `<details class="card more" data-dr-card ${hour >= 17 || hour < 5 || ui.open ? 'open' : ''}>
    <summary><strong>${icon('robot')}AI コーチに聞く</strong></summary>
    ${evening ? review + now : now + review}
    <div class="xsmall muted mt8">AI の画面が開いたら、そのまま送信してください（入っていなければ、長押しで貼り付け）。</div>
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
    const at = new Date();
    const date = reviewDate(ctx.today(), at.getHours());
    const review = el.dataset.kind === 'review';
    const extraDates = review ? pendingReviewDates(ctx.repo.state, date) : [];
    const text = review
      ? buildDailyReviewPrompt(ctx.repo.state, date, { extraDates })
      : buildNowAdvicePrompt(ctx.repo.state, date, { hour: at.getHours(), minute: at.getMinutes() });
    // タップの直後（await の前）にコピーと新しいタブを始める。待ってからだと iPhone でブロックされる
    const copying = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
    if (el.dataset.dr === 'open') {
      const q = encodeURIComponent(text);
      window.open(el.dataset.target === 'claude' ? `https://claude.ai/new?q=${q}` : `https://chatgpt.com/?q=${q}`, '_blank', 'noopener');
    }
    let ok = true;
    try { await copying; } catch { ok = false; }
    // 振り返りは、AI を開いたかコピーできたら「送った」ことにする（まとめた日も）。点数を出していない日は、次の振り返りにまとめて入る
    if (review && (el.dataset.dr === 'open' || ok)) ctx.repo.markReviewsSent([...extraDates, date]);
    toast(ok ? `${review ? '振り返り' : '今からのプラン'}の文をコピーしました${extraDates.length ? `（${extraDates.length + 1}日分）` : ''}。AI に送ってください` : 'コピーできませんでした');
  });
}
