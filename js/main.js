// 大会・コンディション管理機能のエントリーポイント
// 既存アプリ（index.html 内のスクリプト）とは window.WT を通してだけやり取りする。
//   - 体重・身長・目標体重: 既存の records / 目標設定 を読み書き（既存の同期にそのまま乗る）
//   - ラン・計画・食事・コンディション・筋トレ・設定: Firestore の users/{uid}.condition に同期
import { Repo } from './data/repo.js';
import { todayStr } from './core/date.js';
import { renderDashboard } from './ui/dashboard.js';
import { renderWeight } from './ui/weight.js';
import { renderTraining } from './ui/training.js';
import { renderMeals } from './ui/meals.js';
import { renderPlan } from './ui/plan.js';
import { renderGoalSettings, renderTrainingSettings, renderLinkSettings, renderDataSettings } from './ui/settings.js';
import { destroyIn } from './ui/charts.js';
import { esc, linkLabels } from './ui/dom.js';
import { GLOSSARY } from './core/glossary.js';
import { setRunCheck } from './ui/forms.js';
import { checkEasyRun } from './core/intensity.js';
import { trainingZones } from './core/fitness.js';

const WT = window.WT;

// テスト用に日付を固定できる（?today=YYYY-MM-DD）
const fixedToday = new URLSearchParams(location.search).get('today');
const today = () => (fixedToday && /^\d{4}-\d{2}-\d{2}$/.test(fixedToday) ? fixedToday : todayStr());

// ページ名 → [コンテナID, 描画関数] の一覧
const VIEWS = {
  home: [['ct-home', renderDashboard]],
  graph: [['ct-weight', renderWeight]],
  runs: [['ct-runs', renderTraining]],
  meals: [['ct-meals', renderMeals]],
  plan: [['ct-plan', renderPlan]],
  settings: [['ct-set-goal', renderGoalSettings], ['ct-set-training', renderTrainingSettings], ['ct-set-links', renderLinkSettings], ['ct-set-data', renderDataSettings]],
};

function activePage() {
  return document.querySelector('.page.active')?.id.replace('page-', '') ?? 'home';
}

function render(ctx, page = activePage()) {
  // ジョグの強度チェック（今週のペース帯と Garmin の心拍ゾーン）をラン一覧に表示する
  const st = ctx.repo.state;
  const tz = trainingZones(st, ctx.today());
  const acts = st.garmin?.data?.activities ?? [];
  setRunCheck((run) => checkEasyRun(run, { garminActivities: acts, tz }));
  for (const [id, fn] of VIEWS[page] ?? []) {
    const box = document.getElementById(id);
    if (!box) continue;
    destroyIn(box);
    // 毎回新しい要素に描画し、イベントリスナーの重複登録を防ぐ
    const section = document.createElement('section');
    box.replaceChildren(section);
    try { fn(section, ctx); } catch (e) {
      console.error(e);
      section.innerHTML = `<div class="card notice tone-danger">表示中にエラーが発生しました: ${esc(e.message)}</div>`;
    }
  }
}

// 画面が描き直されるたびに、フォームのラベルと入力欄を結びつける（アクセシビリティ）
let labelTimer = 0;
new MutationObserver(() => {
  cancelAnimationFrame(labelTimer);
  labelTimer = requestAnimationFrame(() => document.querySelectorAll('.ct').forEach(linkLabels));
}).observe(document.body, { childList: true, subtree: true });

// 設定のグループの開閉を覚える（端末ごと）
function restoreSettingGroups() {
  const KEY = 'wt-setting-groups';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; }
  document.querySelectorAll('#page-settings details.set-group').forEach((d) => {
    if (d.dataset.group in saved) d.open = saved[d.dataset.group];
    d.addEventListener('toggle', () => {
      saved[d.dataset.group] = d.open;
      try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* 保存できなくても続行 */ }
    });
  });
}

// 用語の「？」をタップしたら説明を出す
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-term]');
  if (!b) return;
  const g = GLOSSARY[b.dataset.term];
  if (!g) return;
  e.stopPropagation();
  e.preventDefault(); // ラベルの中にあってもチェックボックスを切り替えない
  // 入力中のシート（ランの記録など）を閉じないよう、上に重ねて出す
  const ov = document.createElement('div');
  ov.className = 'sheet-overlay ct term-overlay';
  ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(g.term)}"><div class="sheet-head"><h2>${esc(g.term)}</h2><button class="icon-btn" data-term-close aria-label="閉じる">✕</button></div>
    <div class="sheet-body"><div class="small" style="line-height:1.8">${esc(g.text)}</div><button class="btn btn-primary btn-block mt12" data-term-close>閉じる</button></div></div>`;
  ov.addEventListener('click', (ev) => { if (ev.target === ov || ev.target.closest('[data-term-close]')) { ev.stopPropagation(); ov.remove(); } });
  document.body.appendChild(ov);
  ov.querySelector('[data-term-close]')?.focus();
}, true);

function start() {
  restoreSettingGroups();
  if (!WT) { console.error('WT bridge not found'); return; }
  let repo;
  try {
    repo = new Repo(window.localStorage, today, {
      weightStore: WT,
      onPersist: (json, updatedAt) => WT.pushCondition(json, updatedAt),
    });
  } catch (e) {
    console.error(e);
    const box = document.getElementById('ct-home');
    if (box) box.innerHTML = `<div class="card notice tone-danger"><strong>データを読み込めませんでした。</strong><br>${esc(e.message)}<br>データは削除していません。</div>`;
    return;
  }
  const ctx = { repo, today, uid: () => WT.getUid?.() ?? null };
  let lastGarminKey = '';
  let lastHealthKey = '';
  window.__conditionRepo = repo; // デバッグ・テスト用

  repo.subscribe(() => render(ctx));
  // 既存アプリ側で体重・目標が変わった（入力タブでの記録・クラウドからの反映など）
  WT.onWeightsChange(() => repo.refreshWeights());
  // クラウドのラン・計画データが届いた
  WT.onRemoteCondition(({ json, updatedAt, garmin, garminSyncedAt, garminError, health, healthSyncedAt }) => {
    try {
      if (repo.receiveRemote(json, updatedAt) === 'push') WT.pushCondition(repo.serialized(), repo.state.meta.updatedAt);
    } catch (e) {
      console.error('remote condition rejected', e);
      WT.showToast('同期データを読み込めませんでした');
    }
    // Garmin（GitHub Actions が書き込んだデータ）: 前回と変わったときだけ取り込む
    const key = `${garminSyncedAt}|${garminError}|${garmin?.length ?? 0}`;
    if ((garmin || garminSyncedAt) && key !== lastGarminKey) {
      lastGarminKey = key;
      const added = repo.receiveGarmin(garmin, garminSyncedAt, garminError);
      if (added) WT.showToast(`Garmin からランを ${added} 件取り込みました`);
    }
    // iPhone ヘルスケアの歩数
    if (healthSyncedAt && healthSyncedAt !== lastHealthKey) {
      lastHealthKey = healthSyncedAt;
      repo.receiveHealth(health, healthSyncedAt);
    }
  });
  document.addEventListener('wt:pagechange', (e) => render(ctx, e.detail));
  // 画面内の「詳細 ›」などのリンク
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) WT.showPage(g.dataset.goto);
  });
  // 日付が変わったら（朝アプリを開き直したとき等）再描画
  let lastDay = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && today() !== lastDay) { lastDay = today(); repo.applyWeeklyVolume(); render(ctx); }
  });
  render(ctx);
}

start();
