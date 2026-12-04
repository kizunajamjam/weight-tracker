// 大会・コンディション管理データの永続化とスキーマ移行
//
// - 体重は既存アプリの records（localStorage['weight_records'] と Firestore）が唯一の保存先。
//   ここでは保存せず、読み込み時に state.weights へ写すだけ（二重管理しない）。
// - ラン・練習計画・設定などは localStorage['wt-condition'] に保存し、
//   ログイン中は Firestore の users/{uid}.condition（JSON 文字列）にも同期する。
// - 将来の項目追加（食事・筋トレ・回復など）は MIGRATIONS に関数を追加して schemaVersion を上げる。

import { DEFAULT_SETTINGS } from '../core/config.js';
import { toSeries, latestEntry, buildDesiredPlan } from '../core/weight.js';
import { addDays } from '../core/date.js';
import { DEFAULT_PRESETS } from '../core/meals.js';

// 同じ GitHub Pages ドメインの別アプリ（diet-tracker）と localStorage を共有するため、固有のキー名にする
export const STATE_KEY = 'wt-condition';
export const SCHEMA_VERSION = 2;

const clone = (o) => JSON.parse(JSON.stringify(o));

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** よく食べるメニューの初期登録（ソイプロテインなど） */
export function defaultPresets() {
  return DEFAULT_PRESETS.map((p) => ({ id: newId(), ...clone(p), uses: 0, builtin: true }));
}

export function createEmptyState(today) {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: clone(DEFAULT_SETTINGS),
    weights: {}, // 実行時のみ（records から生成。保存・同期しない）
    runs: [],
    planSessions: [],
    // 第2段階で使用（スキーマは先に用意しておく）
    meals: [],          // [{ id, date, slot, name, amount, kcal, protein, fat, carbs, salt, presetId, createdAt, updatedAt }]
    mealPresets: defaultPresets(), // [{ id, name, amount, kcal, protein, fat, carbs, salt, uses, builtin }]
    strength: [],       // [{ id, date, items: [{ exerciseId, name, category, unit, sets, reps }], note, createdAt, updatedAt }]
    stretchLog: {},     // { 'YYYY-MM-DD': ['preRun', 'postRun'] } 完了したストレッチ
    recovery: {},       // { 'YYYY-MM-DD': { sleepHours, sleepQuality, fatigue, soreness, painLevel, painLocation, condition, note, updatedAt } }
    reviewLog: {},      // { 'YYYY-MM-DD': 送った時刻 } AI に1日の振り返りを送った日（送っていない日は次にまとめて送る）
    meta: { createdAt: today, updatedAt: '', planGeneratedAt: null },
  };
}

/** 既存アプリの records [{date, weight}] → { date: { weight } } */
export function weightsFromRecords(records) {
  const out = {};
  for (const r of records || []) {
    const w = typeof r?.weight === 'number' ? r.weight : parseFloat(r?.weight);
    if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(w)) out[r.date] = { weight: w };
  }
  return out;
}

/** 減量計画の初期値（希望値）を最新体重から作る */
export function initWeightPlan(state, today) {
  const recent = latestEntry(toSeries(state.weights), today);
  const startWeight = recent && recent.date >= addDays(today, -14) ? recent.weight : state.settings.body.defaultStartWeight;
  state.settings.weightPlan.milestones = buildDesiredPlan(today, startWeight, state.settings.weightPlan.desiredSteps);
  state.settings.weightPlan.source = 'desired';
  return state;
}

// schemaVersion n → n+1
export const MIGRATIONS = {
  // v1 → v2: 食事・コンディション・筋トレ（第2段階）。よく食べるメニューの初期登録を追加
  1: (s) => {
    s.meals = Array.isArray(s.meals) ? s.meals : [];
    s.strength = Array.isArray(s.strength) ? s.strength : [];
    s.recovery = s.recovery && typeof s.recovery === 'object' ? s.recovery : {};
    s.mealPresets = Array.isArray(s.mealPresets) && s.mealPresets.length ? s.mealPresets : defaultPresets();
    s.schemaVersion = 2;
    return s;
  },
};

function deepMergeDefaults(obj, defaults) {
  const out = { ...(obj || {}) };
  for (const [k, dv] of Object.entries(defaults)) {
    if (out[k] === undefined) out[k] = clone(dv);
    else if (dv && typeof dv === 'object' && !Array.isArray(dv) && out[k] && typeof out[k] === 'object') out[k] = deepMergeDefaults(out[k], dv);
  }
  return out;
}

/**
 * 保存済みデータ（または同期データ）から現在のスキーマの state を得る（純粋関数）。
 * @param {object|null} current 保存済み state
 * @param {string} today
 * @param {object} weights 体重 { date: { weight } }（既存 records から）
 * @returns {{ state, changed: boolean }}
 */
export function migrate(current, today, weights = {}) {
  let state;
  let changed = false;
  if (current && typeof current === 'object' && current.schemaVersion) {
    state = clone(current);
  } else {
    state = createEmptyState(today);
    changed = true;
  }
  if (state.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`データのバージョン(${state.schemaVersion})がアプリ(${SCHEMA_VERSION})より新しいため読み込めません。ページを再読み込みしてください`);
  }
  while (state.schemaVersion < SCHEMA_VERSION) {
    const step = MIGRATIONS[state.schemaVersion];
    if (!step) throw new Error(`schemaVersion ${state.schemaVersion} からの移行手順がありません`);
    state = step(state);
    changed = true;
  }
  // 希望の減量計画の版（補完の前に読む。補完すると新しい版で埋まるため）
  const desiredVer = state.settings?.weightPlan?.desiredVersion ?? 1;
  const prefsVer = state.settings?.training?.prefsVersion ?? 0;
  // 設定・コレクションの不足を補完（項目追加に強くする）
  state.settings = deepMergeDefaults(state.settings, DEFAULT_SETTINGS);
  // 希望値が変わったら、希望の計画を使っている人だけ同じ開始日・開始体重で作り直す（安全・カスタムの計画はそのまま）。
  // どの端末でも同じ結果になるため、同期の更新時刻は進めない
  const wp = state.settings.weightPlan;
  if (desiredVer < DEFAULT_SETTINGS.weightPlan.desiredVersion) {
    wp.desiredSteps = clone(DEFAULT_SETTINGS.weightPlan.desiredSteps);
    if (wp.source === 'desired' && wp.milestones?.length) wp.milestones = buildDesiredPlan(wp.milestones[0].date, wp.milestones[0].weight, wp.desiredSteps);
    wp.desiredVersion = DEFAULT_SETTINGS.weightPlan.desiredVersion;
    changed = true;
  }
  // 練習の既定値（ロング走の距離・平日の距離）が増えたら、まだ選んでいない（null の）項目に入れる。どの端末でも同じ結果
  const tr = state.settings.training;
  if (prefsVer < DEFAULT_SETTINGS.training.prefsVersion) {
    for (const k of ['longKm', 'weekdayMaxKm']) if (tr[k] == null) tr[k] = DEFAULT_SETTINGS.training[k];
    tr.prefsVersion = DEFAULT_SETTINGS.training.prefsVersion;
    changed = true;
  }
  for (const k of ['runs', 'planSessions', 'meals', 'mealPresets', 'strength']) if (!Array.isArray(state[k])) state[k] = [];
  if (!state.recovery || typeof state.recovery !== 'object') state.recovery = {};
  if (!state.stretchLog || typeof state.stretchLog !== 'object' || Array.isArray(state.stretchLog)) state.stretchLog = {};
  if (!state.reviewLog || typeof state.reviewLog !== 'object' || Array.isArray(state.reviewLog)) state.reviewLog = {};
  state.meta = { createdAt: today, updatedAt: '', planGeneratedAt: null, ...(state.meta || {}) };
  state.weights = weights;
  if (!state.settings.weightPlan.milestones?.length) {
    initWeightPlan(state, today);
    changed = true;
  }
  return { state, changed };
}

/** 保存・同期用の JSON（体重は records 側、Garmin・ヘルスケアは garminData・healthData 側にあるので含めない） */
export function serialize(state) {
  const { weights, garmin, health, ...rest } = state;
  return JSON.stringify(rest);
}

function readJSON(storage, key) {
  const raw = storage.getItem(key);
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return { __corrupt: raw }; }
}

/**
 * storage（localStorage 互換）から読み込み、必要なら移行して保存する。
 * 既存データが壊れていた場合は上書きせず退避キーに保存する。
 */
export function loadState(storage, today, weights = {}) {
  const current = readJSON(storage, STATE_KEY);
  if (current && current.__corrupt) storage.setItem(`${STATE_KEY}-corrupt-${Date.now()}`, current.__corrupt);
  const ok = current && !current.__corrupt ? current : null;
  const { state, changed } = migrate(ok, today, weights);
  if (changed) {
    if (ok && ok.schemaVersion !== state.schemaVersion) storage.setItem(`${STATE_KEY}-backup-v${ok.schemaVersion}`, JSON.stringify(ok));
    saveState(storage, state);
  }
  return state;
}

export function saveState(storage, state) {
  storage.setItem(STATE_KEY, serialize(state));
}

/** JSON テキスト（同期データ・バックアップ）を検証して state にする */
export function parseState(text, today, weights = {}) {
  let data;
  try { data = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('JSON の形式が正しくありません'); }
  if (!data || typeof data !== 'object' || !data.schemaVersion) throw new Error('このアプリのデータではありません');
  if (!Array.isArray(data.runs) || !Array.isArray(data.planSessions)) throw new Error('必要な項目（runs / planSessions）がありません');
  return migrate(data, today, weights).state;
}
