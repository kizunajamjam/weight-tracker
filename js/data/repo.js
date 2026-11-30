// データ操作の窓口（UI はここだけを通して state を変更する）
// すべての変更はバリデーション → 保存 → 購読者への通知 の順で行う。
//
// weightStore: 既存アプリの体重データ（records）への橋渡し
//   { getRecords(): [{date, weight}], upsertWeight(date, weight), deleteWeight(date),
//     getProfile(): { heightCm, goalWeight } }
// onPersist: (json, updatedAt) => void  変更をクラウドへ送る（ログイン中のみ実際に送信）

import { loadState, saveState, serialize, parseState, weightsFromRecords } from './storage.js';
import { validateWeight, validateRun, validatePlanSession, validateSkip, validateMilestones, validateMeal, validatePreset, validateRecovery, validateStrength } from '../core/validation.js';
import { scaleNutrients, amountLabel } from '../core/meals.js';
import { generatePlan, mergeRegeneratedPlan } from '../core/plan.js';
import { weekStart } from '../core/date.js';

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ValidationError extends Error {
  constructor(errors) {
    super(Object.values(errors)[0] || '入力内容を確認してください');
    this.errors = errors;
  }
}

/** 体重をメモリ上だけで持つ weightStore（テスト・単体利用向け） */
export function memoryWeightStore(records = [], profile = {}) {
  let recs = [...records];
  return {
    getRecords: () => recs,
    upsertWeight(date, weight) { recs = [...recs.filter((r) => r.date !== date), { date, weight }].sort((a, b) => a.date.localeCompare(b.date)); },
    deleteWeight(date) { recs = recs.filter((r) => r.date !== date); },
    getProfile: () => profile,
  };
}

export class Repo {
  /**
   * @param {Storage} storage localStorage 互換
   * @param {() => string} todayFn
   * @param {{ weightStore?: object, onPersist?: Function }} [opts]
   */
  constructor(storage, todayFn, { weightStore = memoryWeightStore(), onPersist = null } = {}) {
    this.storage = storage;
    this.today = todayFn;
    this.weightStore = weightStore;
    this.onPersist = onPersist;
    this.listeners = new Set();
    this.state = loadState(storage, todayFn(), weightsFromRecords(weightStore.getRecords()));
    this.applyProfile();
    if (!this.state.meta.planGeneratedAt && this.state.planSessions.length === 0) {
      this.state.planSessions = this.buildPlan(weekStart(todayFn()));
      this.state.meta.planGeneratedAt = todayFn();
      // 自動生成は「ユーザーの変更」ではないので updatedAt を進めない（クラウドの既存データを優先させるため）
      saveState(this.storage, this.state);
    }
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  notify() { this.listeners.forEach((fn) => fn(this.state)); }

  /** ユーザーによる変更を保存し、クラウドへ送る */
  persist() {
    this.state.meta.updatedAt = new Date().toISOString();
    saveState(this.storage, this.state);
    this.onPersist?.(serialize(this.state), this.state.meta.updatedAt);
    this.notify();
  }

  /** 既存アプリ側で体重・身長・目標体重が変わったときに呼ぶ */
  refreshWeights() {
    this.state.weights = weightsFromRecords(this.weightStore.getRecords());
    this.applyProfile();
    this.notify();
  }

  /** 身長・目標体重は既存アプリの「目標設定」を正とする */
  applyProfile() {
    const p = this.weightStore.getProfile?.() || {};
    if (p.heightCm > 0) this.state.settings.body.heightCm = p.heightCm;
    if (p.goalWeight > 0) this.state.settings.body.targetWeight = p.goalWeight;
  }

  get settings() { return this.state.settings; }

  racePaceSec() {
    const r = this.state.settings.race;
    return r.targetTimeSec / r.distanceKm;
  }

  // ---------- クラウド同期 ----------
  /**
   * クラウドから届いたデータを反映する（最後に更新した端末のデータを採用）。
   * @returns {'adopted' | 'push' | 'same'} push のときは呼び出し側でローカルを送る
   */
  receiveRemote(json, updatedAt) {
    const local = this.state.meta.updatedAt || '';
    const remote = updatedAt || '';
    if (!json) return local ? 'push' : 'same';
    if (remote > local) {
      const next = parseState(json, this.today(), this.state.weights);
      next.meta.updatedAt = remote;
      this.state = next;
      this.applyProfile();
      saveState(this.storage, this.state);
      this.notify();
      return 'adopted';
    }
    return remote < local ? 'push' : 'same';
  }

  serialized() { return serialize(this.state); }

  // ---------- 体重（既存アプリの records に保存） ----------
  upsertWeight(date, weight) {
    const res = validateWeight({ date, weight }, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    this.weightStore.upsertWeight(res.value.date, res.value.weight);
    this.refreshWeights();
    return res.value;
  }

  deleteWeight(date) {
    this.weightStore.deleteWeight(date);
    this.refreshWeights();
  }

  // ---------- ランニング ----------
  addRun(input) {
    const res = validateRun(input, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    const now = new Date().toISOString();
    const run = { id: newId(), ...res.value, createdAt: now, updatedAt: now };
    this.state.runs.push(run);
    this.sortRuns();
    this.persist();
    return run;
  }

  updateRun(id, input) {
    const idx = this.state.runs.findIndex((r) => r.id === id);
    if (idx < 0) throw new Error('記録が見つかりません');
    const res = validateRun(input, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    this.state.runs[idx] = { ...this.state.runs[idx], ...res.value, updatedAt: new Date().toISOString() };
    this.sortRuns();
    this.persist();
    return this.state.runs[idx];
  }

  deleteRun(id) {
    this.state.runs = this.state.runs.filter((r) => r.id !== id);
    this.persist();
  }

  sortRuns() {
    this.state.runs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt < b.createdAt ? -1 : 1)));
  }

  // ---------- トレーニング計画 ----------
  buildPlan(startDate) {
    const s = this.state.settings;
    return generatePlan({ startDate, raceDate: s.race.date, racePaceSec: this.racePaceSec(), weekdays: s.training.weekdays });
  }

  regeneratePlan() {
    const today = this.today();
    const generated = this.buildPlan(weekStart(today));
    this.state.planSessions = mergeRegeneratedPlan(this.state.planSessions, generated, today);
    this.state.meta.planGeneratedAt = today;
    this.persist();
  }

  findSession(id) {
    return this.state.planSessions.find((s) => s.id === id) || null;
  }

  upsertSession(id, input) {
    const res = validatePlanSession(input);
    if (!res.ok) throw new ValidationError(res.errors);
    if (id) {
      const s = this.findSession(id);
      if (!s) throw new Error('予定が見つかりません');
      Object.assign(s, res.value, { edited: true, adjustment: null });
    } else {
      this.state.planSessions.push({ id: newId(), ...res.value, paceRange: null, generated: false, edited: true, status: null, skipReason: null, skipNote: '', adjustment: null });
    }
    this.state.planSessions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    this.persist();
  }

  deleteSession(id) {
    this.state.planSessions = this.state.planSessions.filter((s) => s.id !== id);
    this.persist();
  }

  markSessionDone(id) {
    const s = this.findSession(id);
    if (!s) return;
    s.status = 'done'; s.skipReason = null; s.skipNote = '';
    this.persist();
  }

  skipSession(id, { reason, note }) {
    const res = validateSkip({ reason, note });
    if (!res.ok) throw new ValidationError(res.errors);
    const s = this.findSession(id);
    if (!s) return;
    s.status = 'skipped'; s.skipReason = res.value.reason; s.skipNote = res.value.note;
    this.persist();
  }

  clearSessionStatus(id) {
    const s = this.findSession(id);
    if (!s) return;
    s.status = null; s.skipReason = null; s.skipNote = '';
    this.persist();
  }

  applyAdjustment(id, adjustment) {
    const s = this.findSession(id);
    if (!s || !adjustment) return;
    s.adjustment = { applied: true, to: adjustment.to, reason: adjustment.reason, appliedAt: this.today() };
    this.persist();
  }

  revertAdjustment(id) {
    const s = this.findSession(id);
    if (!s) return;
    s.adjustment = null;
    this.persist();
  }

  // ---------- 食事 ----------
  addMeal(input) {
    const res = validateMeal(input, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    const now = new Date().toISOString();
    const meal = { id: newId(), ...res.value, createdAt: now, updatedAt: now };
    this.state.meals.push(meal);
    this.persist();
    return meal;
  }

  updateMeal(id, input) {
    const m = this.state.meals.find((x) => x.id === id);
    if (!m) throw new Error('記録が見つかりません');
    const res = validateMeal({ ...m, ...input }, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    Object.assign(m, res.value, { updatedAt: new Date().toISOString() });
    this.persist();
    return m;
  }

  deleteMeal(id) {
    this.state.meals = this.state.meals.filter((m) => m.id !== id);
    this.persist();
  }

  /** よく食べるメニューからワンタップで記録（factor: 量の倍率） */
  addMealFromPreset(presetId, date, slot, factor = 1) {
    const p = this.state.mealPresets.find((x) => x.id === presetId);
    if (!p) throw new Error('メニューが見つかりません');
    const meal = this.addMealSilently({ date, slot, name: p.name, amount: amountLabel(p.amount, factor), presetId: p.id, ...scaleNutrients(p, factor) });
    p.uses = (p.uses || 0) + 1;
    this.persist();
    return meal;
  }

  addMealSilently(input) {
    const res = validateMeal(input, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    const now = new Date().toISOString();
    const meal = { id: newId(), ...res.value, createdAt: now, updatedAt: now };
    this.state.meals.push(meal);
    return meal;
  }

  /** 前日の同じ区分の食事をコピー */
  copyMeals(fromDate, toDate, slot) {
    const src = this.state.meals.filter((m) => m.date === fromDate && (!slot || m.slot === slot));
    if (!src.length) return 0;
    for (const m of src) this.addMealSilently({ ...m, date: toDate });
    this.persist();
    return src.length;
  }

  savePreset(id, input) {
    const res = validatePreset(input);
    if (!res.ok) throw new ValidationError(res.errors);
    if (id) {
      const p = this.state.mealPresets.find((x) => x.id === id);
      if (!p) throw new Error('メニューが見つかりません');
      Object.assign(p, res.value);
    } else {
      this.state.mealPresets.push({ id: newId(), ...res.value, uses: 0, builtin: false });
    }
    this.persist();
  }

  deletePreset(id) {
    this.state.mealPresets = this.state.mealPresets.filter((p) => p.id !== id);
    this.persist();
  }

  // ---------- 毎日のコンディション ----------
  upsertRecovery(date, input) {
    const res = validateRecovery({ ...input, date }, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    const { date: d, ...v } = res.value;
    this.state.recovery[d] = { ...v, updatedAt: new Date().toISOString() };
    this.persist();
    return this.state.recovery[d];
  }

  deleteRecovery(date) {
    delete this.state.recovery[date];
    this.persist();
  }

  // ---------- 筋トレ ----------
  addStrength(input) {
    const res = validateStrength(input, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    const now = new Date().toISOString();
    const s = { id: newId(), ...res.value, createdAt: now, updatedAt: now };
    this.state.strength.push(s);
    this.state.strength.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    this.persist();
    return s;
  }

  updateStrength(id, input) {
    const s = this.state.strength.find((x) => x.id === id);
    if (!s) throw new Error('記録が見つかりません');
    const res = validateStrength(input, { today: this.today() });
    if (!res.ok) throw new ValidationError(res.errors);
    Object.assign(s, res.value, { updatedAt: new Date().toISOString() });
    this.state.strength.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    this.persist();
    return s;
  }

  deleteStrength(id) {
    this.state.strength = this.state.strength.filter((s) => s.id !== id);
    this.persist();
  }

  // ---------- 設定 ----------
  updateSettings(patch) {
    const s = this.state.settings;
    const raceChanged = !!patch.race && (patch.race.date !== s.race.date || patch.race.targetTimeSec !== s.race.targetTimeSec);
    if (patch.race) Object.assign(s.race, patch.race);
    if (patch.nutrition) Object.assign(s.nutrition, patch.nutrition);
    this.persist();
    return { raceChanged };
  }

  setWeightPlan(milestones, source = 'custom') {
    const res = validateMilestones(milestones);
    if (!res.ok) throw new ValidationError(res.errors);
    this.state.settings.weightPlan.milestones = res.value;
    this.state.settings.weightPlan.source = source;
    this.persist();
  }

  // ---------- バックアップ ----------
  exportJSON() {
    return JSON.stringify({ ...JSON.parse(serialize(this.state)), records: this.weightStore.getRecords(), exportedAt: new Date().toISOString() }, null, 2);
  }

  /** バックアップから復元。体重は既存の記録に追加・上書きする（削除はしない） */
  importJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('JSON の形式が正しくありません'); }
    const state = parseState(data, this.today(), this.state.weights);
    this.storage.setItem(`wt-condition-before-import-${Date.now()}`, serialize(this.state));
    for (const r of Array.isArray(data.records) ? data.records : []) {
      if (validateWeight(r).ok) this.weightStore.upsertWeight(r.date, Math.round(r.weight * 10) / 10);
    }
    this.state = state;
    this.state.weights = weightsFromRecords(this.weightStore.getRecords());
    this.applyProfile();
    this.persist();
  }
}
