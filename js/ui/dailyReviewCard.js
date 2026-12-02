// ホームの「今日の振り返り（AI）」: その日のすべてを AI に送り、総合点と改善点を返してもらって記録する
//   ① AI への文をコピー（ChatGPT / Claude を開く）→ ② 答えを貼り付け → 読み込むと保存
//   保存した「明日いちばん大事なこと」は、翌日のホームに出す
import { buildDailyReviewPrompt, parseDailyReviewReply, REVIEW_AREAS, scoreTone } from '../core/dailyReview.js';
import { addDays, formatMD } from '../core/date.js';
import { esc, toast } from './dom.js';
import { figureSvg } from './stickFigure.js';
import { celebrateMotion, figureMotion } from './figureMotion.js';
import { STAND_POSE } from './stickFigure.js';
import { icon } from './icons.js';

const ui = { reply: '', error: '', open: false, redo: false };
const animated = new Set(); // アニメーションを見せた日（ホームを描き直すたびに動かさない）

/** 振り返る日（夜中の0〜4時は前の日） */
export function reviewDate(today, hour = new Date().getHours()) {
  return hour < 5 ? addDays(today, -1) : today;
}

const RING_R = 42;
const RING_C = 2 * Math.PI * RING_R;
const AREA_ICON = { training: 'run', nutrition: 'meal', recovery: 'sleep', weight: 'scale' };

/** 点数のひとこと（棒人間の喜び方もこれで変える） */
export function scoreRank(score) {
  if (score >= 90) return { word: '最高！', mood: 'cheer' };
  if (score >= 80) return { word: 'すばらしい！', mood: 'cheer' };
  if (score >= 70) return { word: 'いい感じ！', mood: 'dance' };
  if (score >= 60) return { word: 'まずまず', mood: 'dance' };
  return { word: '明日ばん回！', mood: 'fight' };
}

/** 直近7日の点数（棒グラフ） */
function weekStrip(state, date) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(date, i - 6));
  const vals = days.map((d) => state.dailyReviews?.[d]?.score ?? null);
  if (vals.filter((v) => v != null).length < 2) return '';
  const wd = ['日', '月', '火', '水', '木', '金', '土'];
  return `<div class="dr-week" role="img" aria-label="直近7日の点数: ${days.map((d, i) => `${formatMD(d)} ${vals[i] ?? '記録なし'}`).join('、')}">
    ${days.map((d, i) => `<div class="dr-wcol ${d === date ? 'is-today' : ''}"><div class="dr-wnum">${vals[i] ?? ''}</div><div class="dr-wbar-wrap"><div class="dr-wbar dr-${vals[i] == null ? 'none' : scoreTone(vals[i])}" style="height:${vals[i] ?? 4}%"></div></div><div class="dr-wday">${wd[new Date(`${d}T00:00:00`).getDay()]}</div></div>`).join('')}
  </div>`;
}

function resultHtml(state, date, r) {
  const rank = scoreRank(r.score);
  const tone = scoreTone(r.score);
  const areas = REVIEW_AREAS.filter((x) => r.scores?.[x.key] != null);
  return `<div class="row between"><div class="small"><strong>${icon('robot')}${esc(formatMD(date))}の振り返り</strong></div></div>
    <button type="button" class="dr-hero" data-dr="replay" aria-label="${r.score}点・${rank.word}（タップでもう一度アニメーション）">
      <svg class="sf dr-fig" viewBox="0 0 120 100" aria-hidden="true" data-dr-fig data-mood="${rank.mood}"></svg>
      <span class="dr-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="${RING_R}" class="dr-ring-bg"/><circle cx="50" cy="50" r="${RING_R}" class="dr-ring-fg dr-${tone}" data-dr-ring stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${(RING_C * (1 - r.score / 100)).toFixed(1)}"/></svg>
        <span class="dr-ring-in"><span class="dr-score dr-${tone}"><span data-dr-num data-to="${r.score}">${r.score}</span><small>点</small></span><span class="dr-rank">${rank.word}</span></span>
      </span>
    </button>
    ${areas.length ? `<div class="dr-areas">${areas.map((x) => `<div class="dr-area"><span class="dr-alabel">${icon(AREA_ICON[x.key])}${x.label}</span><span class="dr-abar"><span class="dr-afill dr-${scoreTone(r.scores[x.key])}" data-dr-bar style="width:${r.scores[x.key]}%"></span></span><span class="dr-anum">${r.scores[x.key]}</span></div>`).join('')}</div>` : ''}
    ${r.summary ? `<div class="dr-summary small">${esc(r.summary)}</div>` : ''}
    ${r.good?.length ? `<div class="dr-sec"><div class="dr-sec-title good">${icon('sparkle')}よかった点</div>${r.good.map((x) => `<div class="dr-item good">${icon('check')}<span>${esc(x)}</span></div>`).join('')}</div>` : ''}
    ${r.improve?.length ? `<div class="dr-sec"><div class="dr-sec-title imp">${icon('flag')}改善点</div>${r.improve.map((x, i) => `<div class="dr-item imp"><span class="dr-n">${i + 1}</span><span>${esc(x)}</span></div>`).join('')}</div>` : ''}
    ${r.tomorrow ? `<div class="dr-mission">${icon('fire')}<div><div class="dr-mission-t">明日のミッション</div><div class="dr-mission-b">${esc(r.tomorrow)}</div></div></div>` : ''}
    ${weekStrip(state, date)}`;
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
    return `${yesterdayTip}<div class="card" data-dr-card data-dr-date="${date}">${resultHtml(state, date, saved)}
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
  const date = card.dataset.drDate;
  if (date) playResult(card, !animated.has(date));
  if (date) animated.add(date);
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
    if (act === 'replay') { playResult(card, true); return; }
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

const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const easeOut = (k) => 1 - (1 - k) ** 3;

/**
 * 結果の演出: 点数がカウントアップ、円とバーが伸びる、棒人間が点数に合わせて喜ぶ（高得点はジャンプと紙吹雪、
 * まずまずはダンス、低いときはこぶしを上げて「明日ばん回」）。数秒で止まる
 * @param {boolean} fromZero 最初から（0点から）動かすか
 */
function playResult(card, fromZero) {
  const fig = card.querySelector('[data-dr-fig]');
  if (!fig) return;
  const mood = fig.dataset.mood;
  const draw = (t) => {
    let m;
    if (mood === 'cheer') m = celebrateMotion(t);
    else m = figureMotion({ step: { kind: 'rest', sec: 999 }, elapsed: (mood === 'fight' ? 0.7 : 1) * t + 1, poses: { a: STAND_POSE, b: STAND_POSE }, clock: t });
    fig.innerHTML = figureSvg(m.pose, m.fx);
  };
  if (reduceMotion()) { const m = mood === 'cheer' ? celebrateMotion(0, true) : { pose: STAND_POSE, fx: {} }; fig.innerHTML = figureSvg(m.pose, m.fx); return; }
  draw(0.5);
  if (!fromZero) return;
  const num = card.querySelector('[data-dr-num]');
  const ring = card.querySelector('[data-dr-ring]');
  const bars = [...card.querySelectorAll('[data-dr-bar]')];
  const to = Number(num?.dataset.to ?? 0);
  const ringTo = ring?.getAttribute('stroke-dashoffset');
  const widths = bars.map((b) => b.style.width);
  // 0 から始めて、次のフレームで目標まで伸ばす（CSS のトランジション）
  if (ring) { ring.style.transition = 'none'; ring.setAttribute('stroke-dashoffset', String(RING_C)); }
  bars.forEach((b) => { b.style.transition = 'none'; b.style.width = '0%'; });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (ring) { ring.style.transition = ''; ring.setAttribute('stroke-dashoffset', ringTo); }
    bars.forEach((b, i) => { b.style.transition = ''; b.style.transitionDelay = `${0.3 + i * 0.12}s`; b.style.width = widths[i]; });
  }));
  const t0 = performance.now();
  const step = () => {
    if (!card.isConnected) return;
    const t = (performance.now() - t0) / 1000;
    if (num) num.textContent = String(Math.round(to * easeOut(Math.min(1, t / 1.3))));
    if (t > 1.3 && num && !num.dataset.popped) { num.dataset.popped = '1'; num.closest('.dr-score')?.classList.add('pop'); }
    draw(t);
    if (t < 6) requestAnimationFrame(step);
    else { if (num) num.textContent = String(to); delete num?.dataset.popped; }
  };
  requestAnimationFrame(step);
}
