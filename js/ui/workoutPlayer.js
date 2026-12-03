// 筋トレの音声ガイド（カウントダウン・テンポ・休憩を音と声で案内）
//
// - 開始ボタンのタップで音（Web Audio）と読み上げ（speechSynthesis）を有効にする（iPhone はタップが必要）
// - 画面が消えないよう Wake Lock を使う。アプリが裏に回ったら自動で一時停止
// - 時間は performance.now() の差で計算する（タイマーの遅れで狂わない）

import { esc, toast, focusDialog } from './dom.js';
import { icon } from './icons.js';
import { buildTimeline, timelineSec, repPosition, INTERVAL_PRESETS, resumeTimeline } from '../core/workoutSession.js';
import { STRENGTH_MENUS } from '../core/strengthPlan.js';
import { figureSvg, STRENGTH_POSES, stretchPoses, STAND_POSE } from './stickFigure.js';
import { figureMotion, celebrateMotion, previewSec, runnerMotion } from './figureMotion.js';

let audio = null;

/** タップの中で呼んで、音を出せるようにする（iPhone はユーザー操作が必要） */
export function unlockAudio() {
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume?.(); } catch { audio = null; }
}
const FREQ = { down: 440, up: 880, hold: 660, tick: 1000, go: 1320, end: 523 };

export function beep(kind = 'tick', ms = 120) {
  if (!audio) return;
  try {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = FREQ[kind] ?? 880;
    o.type = 'sine';
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.01); // 声より少し小さく
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + ms / 1000 + 0.02);
  } catch { /* 音が出せなくても続行 */ }
}

// ---------- 読み上げ ----------
// 聞き取りやすさのため: 高品質の日本語の声を選ぶ / 速さを選べる / 括弧書きや記号は読まない /
// 回数のカウントは前の案内を途中で切らない（話している最中なら読まない）

export const VOICE_RATES = Object.freeze([
  { key: 'slow', rate: 0.85, label: 'ゆっくり' },
  { key: 'normal', rate: 1.0, label: 'ふつう' },
  { key: 'fast', rate: 1.15, label: 'はやめ' },
]);
const PREF_KEY = 'wt-voice';

/** 端末ごとの声の設定（速さ・声のオン/オフ） */
export function voicePrefs() {
  try { return { voice: true, rate: 'normal', ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { return { voice: true, rate: 'normal' }; }
}
export function saveVoicePrefs(p) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ voice: p.voice, rate: p.rate })); } catch { /* 保存できなくても続行 */ }
}

let jaVoice = null;
function pickVoice() {
  try {
    const vs = speechSynthesis.getVoices().filter((v) => v.lang?.replace('_', '-').startsWith('ja'));
    const score = (v) => (/premium|enhanced|拡張|高品質/i.test(v.name) ? 4 : 0) + (/o-ren|kyoko|otoya|hattori|nanami|haruka/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);
    jaVoice = vs.sort((a, b) => score(b) - score(a))[0] ?? null;
  } catch { jaVoice = null; }
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  pickVoice();
  try { speechSynthesis.addEventListener('voiceschanged', pickVoice); } catch { /* 古いブラウザ */ }
}

/** 読み上げ用に整える（括弧の中・記号を読まない。「1/5本目」→「1本目」） */
export function speechText(text) {
  return String(text)
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/(\d+)\/\d+本目/g, '$1本目')
    .replace(/(\d+)\/\d+セット/g, '$1セット目')
    .replace(/(\d+(?:\.\d+)?)km/g, '$1キロ')
    .replace(/(\d+)m(?![a-z])/g, '$1メートル')
    .replace(/[・/]/g, '、')
    .trim();
}

/**
 * 読み上げる
 * @param {string} text
 * @param {{ voice: boolean, rate?: string }} opts
 * @param {{ low?: boolean, delayMs?: number }} [o] low: 話している最中なら読まない（回数のカウントなど）
 */
export function say(text, opts, { low = false, delayMs = 0 } = {}) {
  if (!opts.voice || !('speechSynthesis' in window)) return;
  const run = () => {
    try {
      if (low && (speechSynthesis.speaking || speechSynthesis.pending)) return;
      if (!low) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(speechText(text));
      u.lang = 'ja-JP';
      u.rate = VOICE_RATES.find((r) => r.key === opts.rate)?.rate ?? 1.0;
      u.volume = 1;
      if (!jaVoice) pickVoice();
      if (jaVoice) u.voice = jaVoice;
      speechSynthesis.speak(u);
    } catch { /* 読み上げできなくても続行 */ }
  };
  if (delayMs) setTimeout(run, delayMs); else run();
}

// ---------- 途中から再開（端末ごとに、最後のガイドの位置を覚える） ----------
const PROGRESS_KEY = 'wt-guide-progress';
export function loadProgress(key) {
  try { const p = JSON.parse(localStorage.getItem(PROGRESS_KEY) || 'null'); return p && p.key === key ? p : null; } catch { return null; }
}
export function saveProgress(p) {
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...p, savedAt: new Date().toISOString() })); } catch { /* 保存できなくても続行 */ }
}
export function clearProgress(key) {
  try { if (loadProgress(key)) localStorage.removeItem(PROGRESS_KEY); } catch { /* なし */ }
}

/** 声の設定（開始画面に出す） */
export function voiceOptionsHtml(opts) {
  return `<label class="row small mt8"><input type="checkbox" data-voice-opt="voice" ${opts.voice ? 'checked' : ''}> 声で案内する（オフならビープ音だけ）</label>
    <div class="row wrap small mt4"><span>話す速さ</span>${VOICE_RATES.map((r) => `<button type="button" class="chip-btn ${opts.rate === r.key ? 'on' : ''}" data-voice-rate="${r.key}">${r.label}</button>`).join('')}
      <button type="button" class="chip-btn" data-voice-test>${icon('soundLow')}声のテスト</button></div>`;
}

/** 声の設定の操作。扱ったら true */
export function handleVoiceOption(e, opts, rerender) {
  const v = e.target.closest('[data-voice-opt]');
  if (v) { opts.voice = v.checked; saveVoicePrefs(opts); return true; }
  const r = e.target.closest('[data-voice-rate]');
  if (r) { opts.rate = r.dataset.voiceRate; saveVoicePrefs(opts); unlockAudio(); say('ブルガリアンスクワット、右脚、8回', opts); rerender(); return true; }
  if (e.target.closest('[data-voice-test]')) { unlockAudio(); beep('down', 150); say('ブルガリアンスクワット、右脚、8回。下ろす2秒、上げる1秒', { ...opts, voice: true }, { delayMs: 200 }); return true; }
  return false;
}

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/**
 * 音声ガイドを開く
 * @param {object} menu STRENGTH_MENUS の1つ
 * @param {{ onFinish?: () => void }} [hooks]
 */
export function openWorkoutPlayer(menu, { onFinish, onExerciseDone, progressKey = null, timeline = null, simple = false, intro = null, finishLabel = '全部完了にする', finishToast = '筋トレを記録しました' } = {}) {
  const ov = document.createElement('div');
  ov.className = 'sheet-overlay ct wplayer-overlay';
  const maxSetsOf = Math.max(...menu.items.map((it) => it.sets));
  // サーキットは最初からインターバル形式（40秒運動・20秒休憩。強化版は45秒・15秒）
  const opts = { ...voicePrefs(), maxSets: null, interval: menu.interval ?? (menu.format === 'circuit' ? '40-20' : null) };
  const tl = () => (timeline ? timeline() : buildTimeline(menu, { maxSets: opts.maxSets, interval: INTERVAL_PRESETS.find((p) => p.key === opts.interval) ?? null }));
  ov.innerHTML = `<div class="sheet wplayer" role="dialog" aria-modal="true" aria-label="${esc(menu.title)}">
    <div class="sheet-head"><h2>${esc(menu.title)}</h2><button class="icon-btn" data-wp="close" aria-label="閉じる">✕</button></div>
    <div data-wp-body></div></div>`;
  document.body.appendChild(ov);
  const restoreFocus = focusDialog(ov.querySelector('.sheet'));
  const body = ov.querySelector('[data-wp-body]');

  let steps = [];
  let lastWork = {};      // 種目ごとの、最後の運動ステップの位置（abs）
  const marked = new Set();
  let fullLen = 0;        // 最初からのステップ数（続きから再開したときの表示用）
  let idx = 0;
  let stepStart = 0;      // 現在のステップを始めた時刻（一時停止分を差し引く）
  let pausedAt = null;
  let timer = null;
  let lock = null;
  let last = { idx: -1, rep: 0, phase: -1, sec: -1 };

  const requestLock = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } };
  const releaseLock = () => { try { lock?.release(); } catch { /* なし */ } lock = null; };
  const onVis = () => { if (document.hidden && timer && pausedAt == null) pause(); else if (!document.hidden && timer) requestLock(); };
  document.addEventListener('visibilitychange', onVis);

  const close = () => {
    cancelAnimationFrame(raf);
    clearInterval(timer); timer = null; releaseLock();
    try { speechSynthesis.cancel(); } catch { /* なし */ }
    document.removeEventListener('visibilitychange', onVis);
    ov.remove();
    restoreFocus();
  };

  // ---------- 開始前 ----------
  const saved = progressKey ? loadProgress(progressKey) : null;
  const renderStart = () => {
    const total = Math.round(timelineSec(tl()) / 60);
    body.innerHTML = `
      <svg class="sf sf-hero" viewBox="0 0 120 100" aria-hidden="true" data-hero></svg>
      ${saved ? `<div class="notice tone-ok" style="margin-top:0">前回の続きがあります: <strong>${esc(saved.title)}</strong>（${esc(saved.sub ?? '')}）から
        <button class="btn btn-primary btn-block mt8" data-wp="resume">${icon('play')}続きから再開</button>
        <div class="xsmall muted mt4">最初からやり直すときは、下の「スタート」を押してください。</div></div>` : ''}
      ${intro ?? `<div class="small">声とビープ音、動くボールで、カウントダウン・動きのテンポ・休憩を案内します。</div>
      <ul class="how-steps xsmall mt8">
        <li>ボールが下がる＝下ろす（低い音）、上がる＝上げる（高い音）、止まる＝止める</li>
        <li>回数は声で数えます。休憩の残り3秒でピッ・ピッ・ピッ</li>
        <li>マナーモードだと音が出ないことがあります。音量も確認してください</li>
      </ul>`}
      ${voiceOptionsHtml(opts)}
      ${!simple && maxSetsOf > 2 ? `<label class="row small mt4"><input type="checkbox" data-wp-opt="less" ${opts.maxSets ? 'checked' : ''}> 今日は2セット（2周）にする</label>` : ''}
      ${simple ? '' : `<div class="field mt8"><span class="lbl">進め方</span>
        <div class="seg seg-col">
          <button type="button" data-wp-mode="" class="${opts.interval ? '' : 'on'}">回数で（メニューの回数・休憩）</button>
          ${INTERVAL_PRESETS.map((p) => `<button type="button" data-wp-mode="${p.key}" class="${opts.interval === p.key ? 'on' : ''}">${icon('timer')}インターバル: ${esc(p.label)}</button>`).join('')}
        </div>
        <div class="xsmall muted mt4">インターバルは時間いっぱい、テンポ音（低い音＝下ろす・高い音＝上げる）に合わせて正しいフォームでくり返します（回数は目安。プランクなど秒数の種目はキープ）。${menu.format === 'circuit' ? 'サーキットは1周ごとに1分休憩。' : ''}片脚の種目は右・左で1回ずつ。</div></div>`}
      <div class="xsmall muted mt8">所要 約${total}分</div>
      <button class="btn btn-primary btn-block mt12" data-wp="start">${icon('play')}スタート</button>`;
    // アイコンの人が走って待っている
    const t0 = performance.now();
    cancelAnimationFrame(raf);
    const run = () => {
      const svg = body.querySelector('[data-hero]');
      if (!svg) return;
      const { pose, fx } = runnerMotion((performance.now() - t0) / 1000, reduceMotion());
      svg.innerHTML = figureSvg(pose, fx);
      if (!reduceMotion()) raf = requestAnimationFrame(run);
    };
    run();
  };

  // ---------- 再生中 ----------
  const renderPlaying = () => {
    body.innerHTML = `
      <div class="wp-sub xsmall muted" data-wp-sub></div>
      <div class="wp-title" data-wp-title></div>
      <div class="wp-phase" data-wp-phase></div>
      <div class="wp-stage" data-wp-stage></div>
      <div class="wp-big" data-wp-big></div>
      <div class="wp-bar"><div data-wp-bar></div></div>
      <div class="xsmall center mt4" data-wp-how></div>
      <div class="xsmall muted center mt4" data-wp-next></div>
      <div class="btn-row mt12">
        <button class="btn btn-ghost" data-wp="prev">⏮ 戻る</button>
        <button class="btn btn-primary" data-wp="pause">${icon('pause')}一時停止</button>
        <button class="btn btn-ghost" data-wp="skip">⏭ 次へ</button>
      </div>`;
  };

  const el = (k) => body.querySelector(`[data-wp-${k}]`);

  const startStep = (i) => {
    idx = i;
    stepStart = performance.now();
    pausedAt = null;
    const pb = body.querySelector('[data-wp="pause"]');
    if (pb) pb.innerHTML = `${icon('pause')}一時停止`; // 一時停止中に⏭⏮したときも再生中に戻る
    last = { idx: -1, rep: 0, phase: -1, sec: -1 };
    if (idx >= steps.length) return finish();
    const st = steps[idx];
    // 運動の始めで位置を覚える（閉じたり、アプリが再読み込みされても続きから再開できる）
    if (progressKey && (st.kind === 'reps' || st.kind === 'hold')) {
      saveProgress({ key: progressKey, abs: st.abs ?? idx, title: st.title, sub: st.sub, maxSets: opts.maxSets, interval: opts.interval });
    }
    renderStage(st);
    if (st.kind === 'prep') say(st.say, opts);
    else if (st.kind === 'rest') say(st.say, opts);
    else if (st.kind === 'hold') { beep('go', 250); say(st.breathe ? 'スタート。ゆっくり呼吸しながら' : 'スタート', opts, { delayMs: 150 }); }
  };

  // ---------- アニメーション ----------
  // reps: ボールがテンポに合わせて上下 / hold（ストレッチ）: 呼吸の円（4秒吸って6秒吐く）/ ほか: 残り時間のリング
  const R = 44;
  const CIRC = 2 * Math.PI * R;
  // 棒人間のポーズ: 筋トレは種目の top/bottom、ストレッチは種目名から。休憩は立ち姿
  const posesFor = (st) => {
    if (st.kind === 'rest') return { a: STAND_POSE, b: STAND_POSE };
    if (st.exerciseId && STRENGTH_POSES[st.exerciseId]) { const p = STRENGTH_POSES[st.exerciseId]; return { a: p.top, b: p.bottom ?? p.top, strength: true }; }
    if (st.how) { const [a, b] = stretchPoses(st.title); return { a, b }; }
    return null;
  };
  let figPoses = null;
  let guideT0 = performance.now(); // 背景の泡・頭の揺れ用の時計（一時停止の分は進めない）
  let pauseTotal = 0;
  let nextWork = null;
  const renderStage = (st) => {
    const stage = el('stage');
    if (!stage) return;
    stage.className = 'wp-stage';
    const how = el('how');
    if (how) how.textContent = st.how && st.kind !== 'rest' ? st.how : '';
    figPoses = posesFor(st);
    // 準備・休憩では、次の運動の見本を見せる
    const nx = st.kind === 'prep' || st.kind === 'rest' ? steps.slice(idx + 1).find((x) => x.kind === 'reps' || x.kind === 'hold') : null;
    const np = nx ? posesFor(nx) : null;
    nextWork = nx && np ? { step: nx, poses: { a: np.a, b: np.b } } : null;
    if (!figPoses && nextWork) figPoses = { a: STAND_POSE, b: STAND_POSE };
    const fig = figPoses ? '<svg class="sf" viewBox="0 0 120 100" aria-hidden="true" data-fig></svg>' : '';
    let ind;
    if (st.kind === 'reps') ind = '<div class="tempo-track"><div class="tempo-ball" data-ball></div></div>';
    else if (st.kind === 'hold' && st.breathe) ind = '<div class="breath"><div class="breath-ball"></div><div class="breath-text" data-breath>吸って</div></div>';
    else ind = `<svg class="ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="${R}" class="ring-bg"/><circle cx="50" cy="50" r="${R}" class="ring-fg ${st.kind}" data-ring stroke-dasharray="${CIRC}" stroke-dashoffset="0"/></svg>`;
    stage.innerHTML = `${fig}<div class="wp-ind ${fig ? 'small' : ''}">${ind}</div>`;
    drawFigure();
  };

  // 棒人間を今の時間に合わせて描く（requestAnimationFrame で滑らかに）。動き・飾りは figureMotion
  const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const drawFigure = () => {
    const svg = body.querySelector('[data-fig]');
    const st = steps[idx];
    if (!svg || !st || !figPoses) return;
    const now = pausedAt ?? performance.now();
    const elapsed = Math.max(0, (now - stepStart) / 1000);
    const { pose, fx } = figureMotion({ step: st, elapsed, poses: figPoses, prevKind: steps[idx - 1]?.kind ?? null, reduce: reduceMotion(), next: nextWork, clock: ((pausedAt ?? performance.now()) - guideT0 - pauseTotal) / 1000 });
    svg.innerHTML = figureSvg(pose, fx);
  };
  let raf = 0;
  // 描き直しは 1 秒に約 30 回まで（30 分の筋トレでも電池を食いすぎないように）
  let lastDraw = 0;
  const loop = (t = 0) => { if (t - lastDraw >= 32) { lastDraw = t; drawFigure(); } raf = requestAnimationFrame(loop); };
  const updateStage = (st, elapsed, pos) => {
    const ring = body.querySelector('[data-ring]');
    if (ring) ring.setAttribute('stroke-dashoffset', String(CIRC * Math.min(1, elapsed / st.sec)));
    const breath = body.querySelector('[data-breath]');
    if (breath) breath.textContent = elapsed % 10 < 4 ? '吸って' : '吐いて';
    const ball = body.querySelector('[data-ball]');
    if (ball && pos && (pos.rep !== last.rep || pos.phase !== last.phase)) {
      const ph = st.tempo[pos.phase];
      ball.style.transition = `transform ${Math.max(0.2, pos.phaseLeft)}s ${ph.tone === 'hold' ? 'linear' : 'ease-in-out'}`;
      if (ph.tone === 'down') ball.style.transform = 'translateY(64px)';
      else if (ph.tone === 'up') ball.style.transform = 'translateY(0)';
    }
  };

  const tick = () => {
    if (pausedAt != null || idx >= steps.length) return;
    const st = steps[idx];
    const elapsed = (performance.now() - stepStart) / 1000;
    const left = st.sec - elapsed;
    if (left <= 0) { markIfLast(st); startStep(idx + 1); return; }
    const secLeft = Math.ceil(left);
    el('sub').textContent = `${st.sub ?? ''}　${(st.abs ?? idx) + 1}/${fullLen || steps.length}`;
    el('title').textContent = st.kind === 'rest' ? '休憩' : st.title;
    el('bar').style.width = `${Math.min(100, (elapsed / st.sec) * 100)}%`;
    const nxt = steps.slice(idx + 1).find((x) => x.kind !== 'rest');
    el('next').textContent = st.kind === 'rest' ? (st.sub ?? '') : nxt ? `次: ${nxt.title}${nxt.sub ? `（${nxt.sub}）` : ''}` : '最後の種目です';

    if (st.kind === 'reps') {
      const pos = repPosition(st, elapsed);
      updateStage(st, elapsed, pos);
      el('phase').textContent = pos.label;
      el('phase').dataset.tone = pos.tone;
      // インターバル: 時間いっぱいテンポで続ける（回数は目安）。最後の1回分に満たない残りは、止まって待つ
      const over = st.open && pos.rep > st.reps;
      if (over) { el('phase').textContent = 'そのまま'; el('phase').dataset.tone = 'hold'; }
      el('big').innerHTML = st.open
        ? `${Math.min(pos.rep, st.reps)}<span class="wp-of">回目</span><span class="wp-left">目安${st.reps}回・残り <strong>${secLeft}</strong>秒</span>`
        : `${pos.rep}<span class="wp-of">/${st.reps}回</span>`;
      if (st.open && secLeft !== last.sec && secLeft === 10 && st.sec > 15) say('あと10秒', opts, { low: true, delayMs: 300 });
      last.sec = secLeft;
      if (!over && (pos.rep !== last.rep || pos.phase !== last.phase)) {
        beep(pos.tone, pos.phase === 0 ? 160 : 110);
        // 回数だけを読む（動きはビープ音の高さで。前の案内は途中で切らない）
        if (pos.phase === 0) say(String(pos.rep), opts, { low: pos.rep > 1, delayMs: 120 });
        if (pos.phase === 0 && pos.rep !== last.rep) popBig();
      }
      last = { ...last, rep: pos.rep, phase: pos.phase };
    } else {
      updateStage(st, elapsed, null);
      const preview = nextWork && (st.kind === 'prep' || (st.kind === 'rest' && left <= previewSec(st)));
      el('phase').textContent = st.kind === 'prep' ? (nextWork ? '準備（見本の動き）' : '準備') : st.kind === 'rest' ? (preview ? '次の動きの見本' : '') : st.label ?? 'キープ';
      el('phase').dataset.tone = st.kind === 'hold' ? 'hold' : '';
      el('big').textContent = st.kind === 'rest' || st.kind === 'hold' ? fmt(secLeft) : String(secLeft);
      if (secLeft !== last.sec) {
        if (secLeft <= 3) beep(secLeft === 1 && st.kind !== 'hold' ? 'go' : 'tick', secLeft === 1 ? 200 : 100);
        if (st.kind === 'hold' && secLeft === 10 && st.sec > 15) say('あと10秒', opts, { low: true });
        if (st.kind === 'rest' && secLeft === 10 && st.sec > 15) say('あと10秒', opts, { low: true });
      }
      last.sec = secLeft;
    }
  };

  // 回数が増えたら、数字をポンと弾ませる
  const popBig = () => {
    const big = el('big');
    if (!big) return;
    big.classList.remove('pop');
    void big.offsetWidth; // アニメーションをやり直す
    big.classList.add('pop');
  };

  // その種目の最後の運動が終わったら、種目を完了にする（ホーム・計画のチェックが付く）
  const markIfLast = (st) => {
    if (!onExerciseDone || !st?.exerciseId || !(st.kind === 'reps' || st.kind === 'hold')) return;
    if ((st.abs ?? -1) !== lastWork[st.exerciseId] || marked.has(st.exerciseId)) return;
    marked.add(st.exerciseId);
    try { onExerciseDone(st.exerciseId, opts.maxSets); } catch { /* 記録できなくてもガイドは続ける */ }
  };

  const pause = () => {
    if (pausedAt != null) return;
    pausedAt = performance.now();
    el('stage')?.classList.add('paused');
    try { speechSynthesis.cancel(); } catch { /* なし */ }
    const b = body.querySelector('[data-wp="pause"]');
    if (b) b.innerHTML = `${icon('play')}再開`;
  };
  const resume = () => {
    if (pausedAt == null) return;
    stepStart += performance.now() - pausedAt;
    pauseTotal += performance.now() - pausedAt;
    pausedAt = null;
    el('stage')?.classList.remove('paused');
    const b = body.querySelector('[data-wp="pause"]');
    if (b) b.innerHTML = `${icon('pause')}一時停止`;
  };

  const finish = () => {
    cancelAnimationFrame(raf);
    clearInterval(timer); timer = null; releaseLock();
    if (progressKey) clearProgress(progressKey);
    beep('end', 300); setTimeout(() => beep('go', 400), 320);
    say('お疲れさまでした', opts);
    body.innerHTML = `<div class="center mt12"><svg class="sf sf-lg" viewBox="0 0 120 100" aria-hidden="true" data-cheer></svg><div class="mid mt8">${icon('party')}お疲れさまでした！</div></div>
      ${onFinish ? `<div class="xsmall muted mt8 center">${marked.size ? `${marked.size}種目を完了にしました。` : ''}${simple ? '' : '飛ばした種目も含めて記録するなら↓'}</div><button class="btn btn-primary btn-block mt8" data-wp="record">${esc(finishLabel)}</button>` : ''}
      <button class="btn btn-ghost btn-block mt8" data-wp="close">閉じる</button>`;
    // ジャンプしてバンザイ、紙吹雪（「視差効果を減らす」ではバンザイの絵だけ）
    const t0 = performance.now();
    const cheer = () => {
      const svg = body.querySelector('[data-cheer]');
      if (!svg) return;
      const { pose, fx } = celebrateMotion((performance.now() - t0) / 1000, reduceMotion());
      svg.innerHTML = figureSvg(pose, fx);
      if (!reduceMotion()) raf = requestAnimationFrame(cheer);
    };
    cheer();
  };

  ov.addEventListener('click', (e) => {
    if (handleVoiceOption(e, opts, renderStart)) return;
    const optEl = e.target.closest('[data-wp-opt]');
    if (optEl) {
      if (optEl.dataset.wpOpt === 'less') { opts.maxSets = optEl.checked ? 2 : null; renderStart(); }
      return;
    }
    const modeEl = e.target.closest('[data-wp-mode]');
    if (modeEl) { opts.interval = modeEl.dataset.wpMode || null; renderStart(); return; }
    const act = e.target.closest('[data-wp]')?.dataset.wp;
    if (!act) return;
    if (act === 'close') {
      if (timer && !confirm('ガイドを終了しますか？')) return;
      close();
    } else if (act === 'start' || act === 'resume') {
      unlockAudio();
      fullLen = 0;
      if (act === 'resume') {
        opts.maxSets = saved.maxSets ?? null;
        opts.interval = saved.interval ?? null;
        steps = resumeTimeline(tl(), saved.abs);
      } else {
        say('はじめます', opts); // タップの中で一度鳴らして、読み上げを有効にする
        steps = tl().map((s, i) => ({ ...s, abs: i }));
      }
      fullLen = tl().length;
      lastWork = {};
      tl().forEach((s, i) => { if (s.exerciseId && (s.kind === 'reps' || s.kind === 'hold')) lastWork[s.exerciseId] = i; });
      renderPlaying();
      guideT0 = performance.now(); pauseTotal = 0;
      requestLock();
      startStep(0);
      timer = setInterval(tick, 100);
      tick();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    } else if (act === 'pause') {
      if (pausedAt == null) pause(); else resume();
    } else if (act === 'skip') {
      // 運動を半分以上やってから「次へ」なら、やったことにする
      const cur = steps[idx];
      if (cur && cur.sec && (performance.now() - stepStart) / 1000 >= cur.sec / 2) markIfLast(cur);
      startStep(idx + 1);
    } else if (act === 'prev') {
      // 今のステップの始め（2秒以内なら1つ前）へ
      const back = (performance.now() - stepStart) / 1000 < 2 ? Math.max(0, idx - 1) : idx;
      startStep(back);
    } else if (act === 'record') {
      onFinish?.({ maxSets: opts.maxSets });
      close();
      toast(finishToast);
    }
  });

  renderStart();
}

/** 予定のメニュー（key）の音声ガイドを開き、終わったら date の筋トレとして記録できるようにする */
export function startStrengthGuide(ctx, menuKey, date) {
  const menu = STRENGTH_MENUS[menuKey];
  if (!menu) return;
  openWorkoutPlayer(menu, {
    progressKey: `strength|${date}|${menuKey}`,
    onFinish: ({ maxSets }) => ctx.repo.addStrengthFromMenu(menu, date, maxSets),
    onExerciseDone: (exerciseId, maxSets) => ctx.repo.setStrengthItems(menu, date, [exerciseId], true, maxSets),
  });
}
