// ランの音声ガイド（インターバル・閾値走・流し・大会ペースのロング走）
//
// GPS は使わず、各区間を「目安ペースで走ったときの時間」で区切って、声とビープ音で知らせる。
// 距離は目安なので、時計の距離とずれたら「次へ」で進める。全力区間・クールダウンは経過時間を数え、「次へ」で終了。
// 画面は消さない（Wake Lock）。ポケットでの誤タップを防ぐロック付き。

import { esc, focusDialog } from './dom.js';
import { icon } from './icons.js';
import { beep, say, unlockAudio, voicePrefs, voiceOptionsHtml, handleVoiceOption, loadProgress, saveProgress, clearProgress } from './workoutPlayer.js';
import { runTimeline } from '../core/workout.js';
import { fmtPace } from '../core/running.js';
import { effectiveSession } from '../core/plan.js';

const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const sayPace = (p) => {
  const t = (s) => `${Math.floor(s / 60)}分${Math.round(s % 60) ? `${Math.round(s % 60)}秒` : ''}`;
  return p ? `ペース${t(p[0])}から${t(p[1])}` : '';
};
const sayLen = (st) => (st.distKm != null ? (st.distKm < 1 ? `${Math.round(st.distKm * 1000)}メートル` : `${Math.round(st.distKm * 10) / 10}キロ`) : st.sec >= 60 ? `${Math.round(st.sec / 60)}分` : `${st.sec}秒`);

/** その練習に音声ガイドがあるか */
export function hasRunGuide(session, raceDate, zones) {
  return !!runTimeline(session, raceDate, zones)?.length;
}

/**
 * @param {object} session 計画の練習
 * @param {string} raceDate
 * @param {object} zones 今週の練習ペース帯
 * @param {{ onRecord?: () => void }} [hooks]
 */
export function openRunGuide(session, raceDate, zones, { onRecord, hr = null } = {}) {
  const steps = runTimeline(session, raceDate, zones, hr);
  if (!steps?.length) return;
  const e = effectiveSession(session);
  const opts = voicePrefs();
  const progressKey = `run|${session.id}|${session.date}`;
  const saved = loadProgress(progressKey);
  const ov = document.createElement('div');
  ov.className = 'sheet-overlay ct wplayer-overlay';
  ov.innerHTML = `<div class="sheet wplayer" role="dialog" aria-modal="true" aria-label="${esc(e.title)}">
    <div class="sheet-head"><h2>${icon('run')}${esc(e.title)}</h2><button class="icon-btn" data-rg="close" aria-label="閉じる">✕</button></div>
    <div data-rg-body></div></div>`;
  document.body.appendChild(ov);
  const restoreFocus = focusDialog(ov.querySelector('.sheet'));
  const body = ov.querySelector('[data-rg-body]');

  let idx = 0;
  let segStart = 0;
  let runStart = 0;
  let pausedAt = null;
  let timer = null;
  let lock = null;
  let locked = false;
  let lastSec = -1;

  const requestLock = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } };
  const onVis = () => { if (!document.hidden && timer) requestLock(); };
  document.addEventListener('visibilitychange', onVis);
  const close = () => {
    clearInterval(timer); timer = null;
    try { lock?.release(); } catch { /* なし */ }
    try { speechSynthesis.cancel(); } catch { /* なし */ }
    document.removeEventListener('visibilitychange', onVis);
    ov.remove();
    restoreFocus();
  };

  const total = steps.reduce((a, s) => a + (s.sec ?? 0), 0);
  body.innerHTML = `
    ${saved && saved.abs > 0 && saved.abs < steps.length ? `<div class="notice tone-ok" style="margin-top:0">前回の続きがあります: <strong>${esc(saved.sub ? `${saved.sub} ` : '')}${esc(saved.title)}</strong>から
      <button class="btn btn-primary btn-block mt8" data-rg="resume">${icon('play')}続きから再開</button>
      <div class="xsmall muted mt4">最初からやり直すときは、下の「スタート」を押してください。</div></div>` : ''}
    <div class="small">区間ごとに、声とビープ音で「何を・どのペースで・あと何秒」を知らせます。</div>
    <ol class="how-steps xsmall mt8">${steps.filter((s, i, arr) => i === 0 || s.title !== arr[i - 1].title || s.sub !== arr[i - 1].sub).slice(0, 14)
      .map((s) => `<li>${esc(s.sub ? `${s.sub} ` : '')}${esc(s.title)} ${s.kind === 'open' ? '（終わったら「次へ」）' : esc(sayLen(s).replace('キロ', 'km').replace('メートル', 'm'))}${s.pace ? ` <span class="muted">${fmtPace(s.pace[0])}〜${fmtPace(s.pace[1])}/km</span>` : ''}</li>`).join('')}</ol>
    <ul class="how-steps xsmall muted">
      <li>GPS は使わず、距離は目安ペースの時間で区切ります。時計の距離とずれたら「次へ」で進めてください</li>
      <li>画面はつけたままにします（腕に付けるか手に持って）。鍵のボタンでボタンをロックできます</li>
      <li>マナーモードだと音が出ないことがあります。イヤホン推奨</li>
    </ul>
    <div data-rg-voice>${voiceOptionsHtml(opts)}</div>
    <div class="xsmall muted mt8">決まった時間の区間の合計 約${Math.round(total / 60)}分${steps.some((s) => s.kind === 'open') ? '＋終わりが自由な区間' : ''}</div>
    <button class="btn btn-primary btn-block mt12" data-rg="start">${icon('play')}スタート</button>`;

  const renderPlaying = () => {
    body.innerHTML = `
      <div class="wp-sub xsmall muted" data-rg-sub></div>
      <div class="wp-title" data-rg-title></div>
      <div class="wp-phase" data-rg-pace></div>
      <div class="wp-big" data-rg-big></div>
      <div class="wp-bar"><div data-rg-bar></div></div>
      <div class="xsmall muted center mt4" data-rg-next></div>
      <div class="xsmall muted center" data-rg-total></div>
      <div class="btn-row mt12" data-rg-ctrl>
        <button class="btn btn-ghost" data-rg="prev">⏮</button>
        <button class="btn btn-primary" data-rg="pause">${icon('pause')}停止</button>
        <button class="btn btn-ghost" data-rg="skip">次へ ⏭</button>
        <button class="btn btn-ghost" data-rg="lock" aria-label="ロック">${icon('lock')}</button>
      </div>
      <button class="btn btn-ghost btn-block mt12" data-rg="unlock" style="display:none">${icon('unlock')}長押しでロック解除</button>`;
  };
  const el = (k) => body.querySelector(`[data-rg-${k}]`);

  const announce = (st) => {
    if (st.kind === 'open') {
      beep('go', 250);
      say(`${st.sub ? `${st.sub}、` : ''}${st.title}、スタート。${st.hard ? '終わったら次へを押してください。' : '予定の距離まで走ったら、次へを押してください。'}`, opts);
      return;
    }
    if (st.hard) { beep('go', 200); setTimeout(() => beep('go', 200), 260); } else beep('down', 200);
    say(`${st.sub ? `${st.sub}、` : ''}${st.title}、${sayLen(st)}${st.sec >= 300 && st.distKm != null ? `、約${Math.round(st.sec / 60)}分` : ''}。${sayPace(st.pace)}`, opts);
  };

  const startSeg = (i, at = performance.now()) => {
    idx = i;
    segStart = at;
    lastSec = -1;
    if (idx >= steps.length) return finish();
    // 区間の始めで位置を覚える（閉じたり、アプリが再読み込みされても続きから再開できる）
    saveProgress({ key: progressKey, abs: idx, title: steps[idx].title, sub: steps[idx].sub });
    announce(steps[idx]);
  };

  const tick = () => {
    if (pausedAt != null || idx >= steps.length) return;
    const now = performance.now();
    let st = steps[idx];
    // 画面が消えていた間に終わった区間は進める（終わりが自由な区間では止まる）
    while (st && st.kind === 'run' && (now - segStart) / 1000 >= st.sec) {
      const end = segStart + st.sec * 1000;
      startSeg(idx + 1, end);
      st = steps[idx];
      if (!st) return;
    }
    const elapsed = (now - segStart) / 1000;
    el('sub').textContent = `${st.sub || ''}　区間 ${idx + 1}/${steps.length}`;
    el('title').textContent = st.title;
    el('pace').textContent = `${st.pace ? `${fmtPace(st.pace[0])}〜${fmtPace(st.pace[1])}/km` : st.kind === 'open' && st.hard ? '全力' : ''}${st.hr ? `　心拍 ${st.hr[0]}〜${st.hr[1]}` : ''}`;
    el('pace').dataset.tone = st.hard ? 'up' : 'down';
    el('total').textContent = `経過 ${mmss((now - runStart) / 1000)}`;
    const nxt = steps[idx + 1];
    el('next').textContent = nxt ? `次: ${nxt.sub ? `${nxt.sub} ` : ''}${nxt.title}` : '最後の区間です';
    if (st.kind === 'open') {
      el('big').textContent = mmss(elapsed);
      el('bar').style.width = '100%';
      return;
    }
    const left = st.sec - elapsed;
    const secLeft = Math.ceil(left);
    el('big').textContent = mmss(secLeft);
    el('bar').style.width = `${Math.min(100, (elapsed / st.sec) * 100)}%`;
    if (secLeft !== lastSec) {
      if (secLeft <= 3) beep(secLeft === 1 ? 'go' : 'tick', secLeft === 1 ? 220 : 100);
      else if (secLeft === 10 && st.sec >= 30) say('あと10秒', opts, { low: true });
      else if (secLeft === 30 && st.sec >= 120) say('あと30秒', opts, { low: true });
      else if (st.sec >= 480 && secLeft % 300 === 0 && secLeft < st.sec - 5) say(`残り${secLeft / 60}分`, opts, { low: true });
    }
    lastSec = secLeft;
  };

  const finish = () => {
    clearInterval(timer); timer = null;
    locked = false; // ロック中に終わっても、終了画面のボタンを押せるように
    clearProgress(progressKey);
    try { lock?.release(); } catch { /* なし */ }
    beep('end', 300); setTimeout(() => beep('go', 400), 320);
    say('お疲れさまでした。ゆっくり歩いて、ストレッチをしましょう', opts);
    body.innerHTML = `<div class="center mt12"><div class="wp-big">${icon('party')}</div><div class="mid">お疲れさまでした！</div>
      <div class="small muted mt8">合計 ${mmss((performance.now() - runStart) / 1000)}</div></div>
      ${onRecord ? '<div class="xsmall muted mt8">Garmin で記録していれば自動で入ります。Garmin を使っていないときだけ記録してください。</div><button class="btn btn-primary btn-block mt8" data-rg="record">ランを記録する</button>' : ''}
      <button class="btn btn-ghost btn-block mt8" data-rg="close">閉じる</button>`;
  };

  const setLocked = (v) => {
    locked = v;
    // .btn / .btn-row は display を指定しているので hidden 属性では消えない。style で切り替える
    el('ctrl').style.display = v ? 'none' : '';
    body.querySelector('[data-rg="unlock"]').style.display = v ? '' : 'none';
  };

  // 長押しでロック解除
  let pressTimer = null;
  ov.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('[data-rg="unlock"]')) pressTimer = setTimeout(() => { setLocked(false); beep('hold', 120); }, 800);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => ov.addEventListener(t, () => clearTimeout(pressTimer)));

  ov.addEventListener('click', (ev) => {
    if (handleVoiceOption(ev, opts, () => { const v = body.querySelector('[data-rg-voice]'); if (v) v.innerHTML = voiceOptionsHtml(opts); })) return;
    const act = ev.target.closest('[data-rg]')?.dataset.rg;
    if (!act || (locked && act !== 'unlock')) return;
    if (act === 'close') {
      if (timer && !confirm('ガイドを終了しますか？')) return;
      close();
    } else if (act === 'start' || act === 'resume') {
      unlockAudio();
      if (act === 'start') say('はじめます', opts);
      renderPlaying();
      requestLock();
      runStart = performance.now();
      startSeg(act === 'resume' ? saved.abs : 0);
      timer = setInterval(tick, 200);
      tick();
    } else if (act === 'pause') {
      if (pausedAt == null) { pausedAt = performance.now(); ev.target.closest('button').innerHTML = `${icon('play')}再開`; say('一時停止', opts); }
      else { const d = performance.now() - pausedAt; segStart += d; runStart += d; pausedAt = null; ev.target.closest('button').innerHTML = `${icon('pause')}停止`; }
    } else if (act === 'skip') {
      if (pausedAt != null) { const d = performance.now() - pausedAt; runStart += d; pausedAt = null; body.querySelector('[data-rg="pause"]').innerHTML = `${icon('pause')}停止`; }
      startSeg(idx + 1);
    } else if (act === 'prev') {
      // 一時停止中なら解除してから（止めていた時間を区間に足さない）
      if (pausedAt != null) { const d = performance.now() - pausedAt; runStart += d; pausedAt = null; body.querySelector('[data-rg="pause"]').innerHTML = `${icon('pause')}停止`; }
      startSeg((performance.now() - segStart) / 1000 < 3 ? Math.max(0, idx - 1) : idx);
    } else if (act === 'lock') {
      setLocked(true);
    } else if (act === 'record') {
      close();
      onRecord?.();
    }
  });
}
