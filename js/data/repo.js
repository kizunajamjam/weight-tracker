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
import { progressionFor } from '../core/progression.js';
import { generatePlan, mergeRegeneratedPlan, PLAN_TEMPLATE_VERSION, weeklyVolumeCap, fitWeekToCap, phaseFor } from '../core/plan.js';
import { parseSoccerSchedule, arrangeAroundSoccer } from '../core/soccer.js';
import { weekStart, addDays } from '../core/date.js';
import { isRunType, activityToRunInput, inferRunType } from '../core/garmin.js';

const GARMIN_CACHE_KEY = 'wt-garmin';
const HEALTH_CACHE_KEY = 'wt-health';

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
    this.garmin = this.loadGarminCache();
    this.health = this.loadCache(HEALTH_CACHE_KEY);
    this.attachExternal();
    if (!this.state.meta.planGeneratedAt && this.state.planSessions.length === 0) {
      this.state.planSessions = this.buildPlan(weekStart(todayFn()));
      this.state.meta.planGeneratedAt = todayFn();
      this.state.meta.planTemplateVersion = PLAN_TEMPLATE_VERSION;
      // 自動生成は「ユーザーの変更」ではないので updatedAt を進めない（クラウドの既存データを優先させるため）
      saveState(this.storage, this.state);
    }
    this.upgradePlanTemplate();
    this.applyWeeklyVolume();
  }

  /** 計画のひな形が新しくなったら、未着手の予定だけ作り直す（記録済み・編集済み・サッカーは残す） */
  upgradePlanTemplate() {
    if ((this.state.meta.planTemplateVersion ?? 1) >= PLAN_TEMPLATE_VERSION || !this.state.planSessions.length) return false;
    this.state.meta.planTemplateVersion = PLAN_TEMPLATE_VERSION;
    this.rebuildPlan();
    this.saveQuietly();
    return true;
  }

  /**
   * 自動の調整（ひな形の更新・週の距離）を保存する。ユーザーの変更ではないので updatedAt を進めず、
   * クラウドへも送らない（古いデータの端末が、起動しただけで新しいクラウドのデータを上書きしないように）。
   * 各端末は同じ記録から同じ結果を計算する。
   */
  saveQuietly() {
    saveState(this.storage, this.state);
    this.notify();
  }

  /**
   * 週の始め（その週に初めて開いたとき）に、今週の距離を実際に走った量に合わせる。
   * 上限 = 前週の実績と直近3週の平均の大きいほう × 1.2（走り始めは 18km）
   * @returns {number} 変更した予定の数
   */
  /** 今週の距離の上限（回復週・調整期は前週の8割まで。それ以外は前週の調子で増やし方を決める） */
  volumeCapFor(ws) {
    const lighter = ['回復週', '調整期'].includes(phaseFor(ws, this.state.settings.race.date));
    const pg = lighter ? { mode: 'lighter', factor: 1.2, maxStepKm: Infinity, reason: null } : progressionFor(this.state, ws);
    return { ...weeklyVolumeCap(this.state.runs, ws, { lighter, factor: pg.factor, maxStepKm: pg.maxStepKm }), mode: pg.mode, reason: pg.reason };
  }

  applyWeeklyVolume() {
    const ws = weekStart(this.today());
    if (this.state.meta.volumeWeek === ws || !this.state.planSessions.length) return 0;
    const changed = this.fitThisWeek(ws);
    this.saveQuietly();
    return changed;
  }

  /** 実績に合わせて週の距離を減らすか（設定でオフにすると計画どおりの距離） */
  get followActual() { return this.state.settings.training?.followActual !== false; }

  /** 今週の距離を上限に収める（オフのときは収めない）。変えた予定の数 */
  fitThisWeek(ws) {
    const { cap, prev, mode, reason } = this.volumeCapFor(ws);
    this.state.meta.volumeWeek = ws;
    if (!this.followActual) {
      this.state.meta.volumeCap = { week: ws, cap, prev, applied: false, mode: 'off', reason: null };
      return 0;
    }
    // ロング走の距離を自分で決めているときは、ロング走は縮めず、ほかのランで調整する
    const keepTypes = this.state.settings.training?.longKm ? ['long'] : [];
    const fit = fitWeekToCap(this.state.planSessions, ws, cap, this.today(), { keepTypes });
    this.state.planSessions = fit.sessions;
    this.state.meta.volumeCap = { week: ws, cap, prev, applied: fit.changed > 0, mode, reason };
    return fit.changed;
  }

  /** 週の距離を実績に合わせるかを切り替え、未着手の予定を作り直す（オフにすると、減らしていた距離が元に戻る） */
  setFollowActual(on) {
    this.state.settings.training.followActual = Boolean(on);
    this.rebuildPlan();
    this.persist();
  }

  /** ロング走の距離を決める（null で計画どおり）。未着手の予定を作り直す */
  setLongKm(km) {
    const v = Number(km);
    this.state.settings.training.longKm = Number.isFinite(v) && v >= 10 && v <= 30 ? Math.round(v) : null;
    this.rebuildPlan();
    this.persist();
  }

  /** 平日に走れる最大の距離（null で制限なし）。未着手の予定を作り直す */
  setWeekdayMaxKm(km) {
    const v = Number(km);
    this.state.settings.training.weekdayMaxKm = Number.isFinite(v) && v >= 3 && v <= 30 ? Math.round(v) : null;
    this.rebuildPlan();
    this.persist();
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
      this.attachExternal();
      this.applyProfile();
      saveState(this.storage, this.state);
      // 別の端末のデータに、ひな形の更新・今週の距離の調整がまだなければ行う（どちらも保存は静かに）
      this.upgradePlanTemplate();
      if (this.state.meta.volumeWeek !== weekStart(this.today())) this.applyWeeklyVolume(); else this.notify();
      return 'adopted';
    }
    return remote < local ? 'push' : 'same';
  }

  serialized() { return serialize(this.state); }

  /** 外部から取り込んだデータ（保存・同期の対象外）を state に付ける */
  attachExternal() {
    this.state.garmin = this.garmin;
    this.state.health = this.health;
  }

  loadCache(key) {
    try {
      const c = JSON.parse(this.storage.getItem(key) || 'null');
      if (c && typeof c === 'object') return { data: c.data ?? null, syncedAt: c.syncedAt ?? '' };
    } catch { /* 壊れていれば作り直す */ }
    return { data: null, syncedAt: '' };
  }

  // ---------- iPhone ヘルスケア（歩数） ----------
  /** ショートカット → GitHub Actions が Firestore に書いた歩数を受け取る */
  receiveHealth(json, syncedAt) {
    let data = null;
    if (json) { try { data = JSON.parse(json); } catch { data = null; } }
    this.health = { data: data ?? this.health.data, syncedAt: syncedAt || this.health.syncedAt };
    this.attachExternal();
    try { this.storage.setItem(HEALTH_CACHE_KEY, JSON.stringify(this.health)); } catch { /* 容量不足でも続行 */ }
    this.notify();
  }

  // ---------- Garmin 連携 ----------
  loadGarminCache() {
    try {
      const c = JSON.parse(this.storage.getItem(GARMIN_CACHE_KEY) || 'null');
      if (c && typeof c === 'object') return { data: c.data ?? null, syncedAt: c.syncedAt ?? '', error: c.error ?? null };
    } catch { /* 壊れていれば作り直す */ }
    return { data: null, syncedAt: '', error: null };
  }

  /**
   * GitHub Actions が Firestore に書いた Garmin データを受け取る。
   * ランは記録として取り込み（重複・削除済みは除く）、睡眠・HRV などは体調判定に使う。
   * @returns {number} 新しく取り込んだラン件数
   */
  receiveGarmin(json, syncedAt, error) {
    let data = null;
    if (json) { try { data = JSON.parse(json); } catch { data = null; } }
    this.garmin = { data: data ?? this.garmin.data, syncedAt: syncedAt || this.garmin.syncedAt, error: error ?? null };
    this.attachExternal();
    try { this.storage.setItem(GARMIN_CACHE_KEY, JSON.stringify(this.garmin)); } catch { /* 容量不足でも続行 */ }
    const beforeIds = new Set(this.state.runs.map((r) => r.id));
    const before = this.state.runs.filter((r) => r.externalId?.startsWith('garmin:')).length;
    const changed = this.importGarminRuns();
    const added = this.state.runs.filter((r) => r.externalId?.startsWith('garmin:')).length - before;
    if (changed) this.persist(); else this.notify();
    // 今週の上限を決めたあとに、先週以前（上限の計算に使う3週間）のランが届いたら、上限を計算し直す
    const ws = weekStart(this.today());
    const late = this.state.runs.some((r) => !beforeIds.has(r.id) && r.date < ws && r.date >= addDays(ws, -21));
    if (late && this.state.meta.volumeWeek === ws) this.refreshWeeklyVolume();
    return added;
  }

  /** 今週の上限を計算し直す（変わったときだけ、今日以降の未着手の予定を作り直して上限をかけ直す） */
  refreshWeeklyVolume() {
    const ws = weekStart(this.today());
    if (!this.state.planSessions.length) return false;
    const { cap } = this.volumeCapFor(ws);
    if (cap === this.state.meta.volumeCap?.cap) return false;
    this.rebuildPlan();
    this.saveQuietly();
    return true;
  }

  /** Garmin のランをラン記録に取り込む（保存は呼び出し側）。同じ日の手入力の記録があれば重複させず紐付ける */
  importGarminRuns() {
    const acts = this.garmin.data?.activities ?? [];
    const ignored = new Set(this.state.meta.garminIgnored ?? []);
    const today = this.today();
    let added = 0;
    for (const a of acts) {
      if (!isRunType(a.typeKey) || !a.date || a.date > today || !(a.distanceKm > 0) || !(a.durationSec > 0)) continue;
      const extId = `garmin:${a.id}`;
      if (ignored.has(extId) || this.state.runs.some((r) => r.externalId === extId)) continue;
      // 手入力済みの同じランか（同じ日・距離の差が 10% か 0.5km 以内）
      const dup = this.state.runs.find((r) => r.date === a.date && !r.externalId
        && Math.abs(r.distanceKm - a.distanceKm) <= Math.max(0.5, a.distanceKm * 0.1));
      if (dup) {
        dup.externalId = extId;
        if (dup.avgHr == null && a.avgHr != null) dup.avgHr = a.avgHr;
        if (dup.maxHr == null && a.maxHr != null && (dup.avgHr == null || a.maxHr >= dup.avgHr)) dup.maxHr = a.maxHr;
        dup.garmin = this.garminExtras(a);
        added++;
        continue;
      }
      const res = validateRun(activityToRunInput(a, this.plannedOn(a.date)), { today });
      if (!res.ok) continue; // 異常な値（GPS の誤差など）は取り込まない
      const now = new Date().toISOString();
      this.state.runs.push({ id: newId(), ...res.value, garmin: this.garminExtras(a), createdAt: now, updatedAt: now });
      added++;
    }
    if (added) this.sortRuns();
    return added + this.retypeGarminRunsOnce();
  }

  /** その日の計画（調整後の種類・距離）。任意の練習より主練習を優先 */
  plannedOn(date) {
    const p = this.state.planSessions.find((x) => x.date === date && !x.optional) ?? this.state.planSessions.find((x) => x.date === date);
    if (!p) return null;
    return p.adjustment?.applied
      ? { type: p.adjustment.to.type, distanceKm: p.adjustment.to.distanceKm, tt: !!p.tt && p.adjustment.to.type === 'race' }
      : { type: p.type, distanceKm: p.distanceKm, tt: !!p.tt };
  }

  /**
   * 種類の推定ルールを改善する前に取り込んだ Garmin のランを、1回だけ推定し直す。
   * ユーザーが編集したラン（updatedAt が作成時と違う）は変更しない。
   */
  retypeGarminRunsOnce() {
    // 版 2: タイムトライアルの日の推定を追加
    if (this.state.meta.garminRetyped >= 2) return 0;
    this.state.meta.garminRetyped = 2;
    let changed = 0;
    for (const r of this.state.runs) {
      if (r.source !== 'garmin' || r.updatedAt !== r.createdAt) continue;
      const t = inferRunType({ distanceKm: r.distanceKm, name: r.garmin?.name }, this.plannedOn(r.date));
      if (t !== r.type) { r.type = t; changed++; }
    }
    return changed || 1; // フラグを保存するため、変更がなくても保存させる
  }

  garminExtras(a) {
    const x = { name: a.name || '', cadence: a.cadence, elevGain: a.elevGain, calories: a.calories, aerobicTE: a.aerobicTE, anaerobicTE: a.anaerobicTE, trainingLoad: a.trainingLoad, hrZones: a.hrZones };
    return Object.fromEntries(Object.entries(x).filter(([, v]) => v != null && v !== ''));
  }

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
    const prev = this.state.runs[idx];
    this.state.runs[idx] = { ...prev, ...res.value, source: prev.source ?? res.value.source, externalId: prev.externalId ?? res.value.externalId, updatedAt: new Date().toISOString() };
    this.sortRuns();
    this.persist();
    return this.state.runs[idx];
  }

  deleteRun(id) {
    const run = this.state.runs.find((r) => r.id === id);
    if (run?.externalId) this.state.meta.garminIgnored = [...(this.state.meta.garminIgnored ?? []), run.externalId].slice(-500);
    this.state.runs = this.state.runs.filter((r) => r.id !== id);
    this.persist();
  }

  sortRuns() {
    this.state.runs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt < b.createdAt ? -1 : 1)));
  }

  // ---------- トレーニング計画 ----------
  buildPlan(startDate) {
    const s = this.state.settings;
    return generatePlan({ startDate, raceDate: s.race.date, racePaceSec: this.racePaceSec(), weekdays: s.training.weekdays, longKm: s.training.longKm ?? null, weekdayMaxKm: s.training.weekdayMaxKm ?? null });
  }

  /** 未着手の予定を作り直す（保存はしない） */
  rebuildPlan() {
    const today = this.today();
    const generated = this.buildPlan(weekStart(today));
    this.state.planSessions = arrangeAroundSoccer(mergeRegeneratedPlan(this.state.planSessions, generated, today), today).sessions;
    this.state.meta.planGeneratedAt = today;
    // 作り直した今週の分にも、距離の上限をかけ直す
    this.fitThisWeek(weekStart(today));
  }

  regeneratePlan() {
    this.rebuildPlan();
    this.persist();
  }

  // ---------- サッカーの予定 ----------
  /**
   * チームの予定表から貼り付けた文字を取り込み、試合に合わせて練習を組み替える。
   * @returns {{ added: number, skipped: number, changes: Array }}
   */
  importSoccer(text) {
    const events = parseSoccerSchedule(text, this.today());
    let added = 0;
    for (const e of events) {
      if (this.state.planSessions.some((s) => s.type === 'soccer' && s.date === e.date)) continue;
      this.state.planSessions.push({ id: newId(), date: e.date, type: 'soccer', distanceKm: 0, title: e.title, detail: e.detail, optional: false, paceRange: null, generated: false, edited: true, status: null, skipReason: null, skipNote: '', adjustment: null });
      added++;
    }
    const { sessions, changes } = arrangeAroundSoccer(this.state.planSessions, this.today());
    this.state.planSessions = sessions;
    if (added || changes.length) this.persist();
    return { added, skipped: events.length - added, parsed: events.length, changes };
  }

  /** 試合に合わせて組み替え（サッカーの予定を手で追加・編集したとき） */
  rearrangeForSoccer() {
    const { sessions, changes } = arrangeAroundSoccer(this.state.planSessions, this.today());
    this.state.planSessions = sessions;
    return changes;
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
      delete s.moved; // 自分で直した予定は、自動の組み替えの対象から外す
    } else {
      this.state.planSessions.push({ id: newId(), ...res.value, paceRange: null, generated: false, edited: true, status: null, skipReason: null, skipNote: '', adjustment: null });
    }
    this.state.planSessions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (res.value.type === 'soccer') this.lastSoccerChanges = this.rearrangeForSoccer();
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

  /** AI の答えから読み取った食事をまとめて記録 */
  importMeals(list) {
    // 先に全部を確かめる（途中で失敗して一部だけ入るのを防ぐ）
    const checked = list.map((m) => {
      const res = validateMeal(m, { today: this.today() });
      if (!res.ok) throw new ValidationError(res.errors);
      return res.value;
    });
    const now = new Date().toISOString();
    for (const v of checked) this.state.meals.push({ id: newId(), ...v, createdAt: now, updatedAt: now });
    if (checked.length) this.persist();
    return checked.length;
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
    // フォームで送られた項目だけを更新する（入力欄にない睡眠時間などの既存の値は残す）
    const sent = Object.keys(input).filter((k) => k in v);
    const changed = Object.fromEntries(sent.map((k) => [k, v[k]]));
    if ('painLevel' in changed && !changed.painLevel) changed.painLocation = null;
    this.state.recovery[d] = { ...(this.state.recovery[d] ?? {}), ...changed, updatedAt: new Date().toISOString() };
    this.persist();
    return this.state.recovery[d];
  }

  deleteRecovery(date) {
    delete this.state.recovery[date];
    this.persist();
  }

  /** 週次レポートを表示した週を記録（同期して他の端末でも重ねて出さない） */
  markReportShown(week) {
    this.state.meta.reportShownWeek = week;
    this.persist();
  }

  // ---------- AI の1日の振り返り ----------
  /** 振り返りを AI に送った日を記録（まとめて送った日も） */
  markReviewsSent(dates) {
    const at = new Date().toISOString();
    for (const d of dates) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= this.today()) this.state.reviewLog[d] = at;
    this.persist();
  }

  // ---------- ストレッチ ----------
  /** その日のストレッチの完了を切り替える */
  toggleStretch(date, routineId) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > this.today()) throw new Error('日付が正しくありません');
    const cur = new Set(this.state.stretchLog[date] ?? []);
    if (cur.has(routineId)) cur.delete(routineId); else cur.add(routineId);
    if (cur.size) this.state.stretchLog[date] = [...cur]; else delete this.state.stretchLog[date];
    this.persist();
    return cur.has(routineId);
  }

  // ---------- 筋トレ ----------
  /** 時計の心拍ゾーンを、今のアプリのゾーンに合わせたことを記録 */
  markHrZonesSeen(signature) {
    this.state.meta.hrZonesSeen = signature;
    this.persist();
  }

  /** その日の、予定のメニューから記録した筋トレ（なければ null） */
  strengthForMenu(date, menuKey) {
    return this.state.strength.find((s) => s.date === date && s.menuKey === menuKey) ?? null;
  }

  /**
   * 予定のメニューの種目を、完了にする／外す（種目ごとの完了）。
   * その日のメニューの記録を1件にまとめ、種目はメニューの順に並べる。全部外したら記録を消す
   * @param {object} menu STRENGTH_MENUS の1つ
   * @param {string} date
   * @param {string[]} exerciseIds 完了にする（done=false なら外す）種目
   * @param {boolean} [done]
   * @param {number|null} [maxSets] セット数の上限（音声ガイドで減らしたとき）
   */
  setStrengthItems(menu, date, exerciseIds, done = true, maxSets = null) {
    const rec = this.strengthForMenu(date, menu.key);
    const have = new Set(rec?.items.map((i) => i.exerciseId) ?? []);
    for (const id of exerciseIds) { if (done) have.add(id); else have.delete(id); }
    const prev = Object.fromEntries((rec?.items ?? []).map((i) => [i.exerciseId, i]));
    const items = menu.items.filter((it) => have.has(it.exerciseId))
      .map((it) => {
        const p = prev[it.exerciseId];
        if (p && !exerciseIds.includes(it.exerciseId)) return { ...it, sets: p.sets, ...(p.partial ? { partial: true } : {}) }; // ほかの種目はそのまま
        if (p && !p.partial) return { ...it, sets: p.sets }; // 先に完了した種目のセット数はそのまま
        return { ...it, sets: maxSets ? Math.min(it.sets, maxSets) : it.sets };
      });
    if (!items.length) { if (rec) this.deleteStrength(rec.id); return null; }
    const input = { date, items, note: rec?.note || menu.title, menuKey: menu.key };
    return rec ? this.updateStrength(rec.id, input) : this.addStrength(input);
  }

  /**
   * 予定のメニューの種目を、1セットずつ数える（delta: +1 / -1）。
   * 予定のセット数に届いたら完了、0 になったら外す。時間がない日に1セットだけやった、などを記録できる
   */
  stepStrengthSet(menu, date, exerciseId, delta) {
    const it = menu.items.find((i) => i.exerciseId === exerciseId);
    if (!it) return null;
    const rec = this.strengthForMenu(date, menu.key);
    const cur = rec?.items.find((i) => i.exerciseId === exerciseId);
    if (delta > 0 && cur && cur.sets >= it.sets) return rec; // もう予定のセット数に届いている
    // 完了済みでセット数が予定より少ない（ガイドで減らした）とき、+1 は予定の数まで
    const next = Math.max(0, Math.min(it.sets, (cur?.sets ?? 0) + delta));
    const others = (rec?.items ?? []).filter((i) => i.exerciseId !== exerciseId);
    const byId = new Map(others.map((i) => [i.exerciseId, i]));
    if (next > 0) byId.set(exerciseId, { ...it, sets: next, ...(next < it.sets ? { partial: true } : {}) });
    const items = menu.items.filter((m) => byId.has(m.exerciseId)).map((m) => byId.get(m.exerciseId));
    if (!items.length) { if (rec) this.deleteStrength(rec.id); return null; }
    const input = { date, items, note: rec?.note || menu.title, menuKey: menu.key };
    return rec ? this.updateStrength(rec.id, input) : this.addStrength(input);
  }

  /** 予定のメニューを全部完了にする */
  addStrengthFromMenu(menu, date, maxSets = null) {
    return this.setStrengthItems(menu, date, menu.items.map((i) => i.exerciseId), true, maxSets);
  }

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
    if (patch.training) Object.assign(s.training, patch.training);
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
    this.attachExternal();
    this.state.weights = weightsFromRecords(this.weightStore.getRecords());
    this.applyProfile();
    this.persist();
  }
}
