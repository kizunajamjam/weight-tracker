import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadState, migrate, parseState, serialize, weightsFromRecords, STATE_KEY, SCHEMA_VERSION } from '../js/data/storage.js';
import { Repo, memoryWeightStore } from '../js/data/repo.js';

class MemStorage {
  constructor(init = {}) { this.m = new Map(Object.entries(init)); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

const RECORDS = [{ date: '2026-11-20', weight: 70.6 }, { date: '2026-11-28', weight: 70.2 }, { date: '2026-11-29', weight: 'x' }];

test('weightsFromRecords: 既存 records を変換し不正値を除外', () => {
  assert.deepEqual(weightsFromRecords(RECORDS), { '2026-11-20': { weight: 70.6 }, '2026-11-28': { weight: 70.2 } });
});

test('初回: 空の state を作り、最新体重から希望の減量計画を作る', () => {
  const st = new MemStorage();
  const s = loadState(st, '2026-11-30', weightsFromRecords(RECORDS));
  assert.equal(s.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(s.settings.weightPlan.milestones.map((m) => m.weight), [70.2, 65.2, 65.2]);
  const saved = JSON.parse(st.getItem(STATE_KEY));
  assert.equal(saved.weights, undefined, '体重は保存しない（records が正）');
});

test('希望値が変わったら、希望の計画だけ同じ開始日・開始体重で作り直す（安全・カスタムはそのまま）', () => {
  const old = (source) => ({ schemaVersion: SCHEMA_VERSION, runs: [], planSessions: [], settings: { weightPlan: {
    desiredSteps: [{ months: 1, lossKg: 4.5 }, { months: 1, lossKg: 1.0 }], source,
    milestones: [{ date: '2026-11-25', weight: 70.0 }, { date: '2026-12-25', weight: 65.5 }, { date: '2027-01-25', weight: 64.5 }] } } });
  const a = migrate(old('desired'), '2026-12-01');
  assert.ok(a.changed);
  assert.deepEqual(a.state.settings.weightPlan.milestones, [{ date: '2026-11-25', weight: 70 }, { date: '2026-12-25', weight: 65 }, { date: '2027-01-25', weight: 65 }]);
  assert.equal(a.state.settings.weightPlan.desiredSteps[0].lossKg, 5);
  const c = migrate(old('custom'), '2026-12-01');
  assert.equal(c.state.settings.weightPlan.milestones[1].weight, 65.5, 'カスタムは変えない');
  assert.equal(migrate(a.state, '2026-12-02').changed, false, '2回目は何もしない');
});

test('既存の体重記録（weight_records）には触れない', () => {
  const st = new MemStorage({ weight_records: JSON.stringify(RECORDS) });
  new Repo(st, () => '2026-11-30', { weightStore: memoryWeightStore(RECORDS) });
  assert.equal(st.getItem('weight_records'), JSON.stringify(RECORDS));
});

test('移行は冪等・新しすぎるスキーマは拒否', () => {
  const st = new MemStorage();
  const s1 = loadState(st, '2026-11-30');
  const { changed } = migrate(JSON.parse(st.getItem(STATE_KEY)), '2026-12-01');
  assert.equal(changed, false);
  assert.ok(s1);
  assert.throws(() => migrate({ schemaVersion: 99 }, '2026-11-30'));
});

test('不足キーを補完（将来の項目追加に強い）', () => {
  const { state } = migrate({ schemaVersion: 1, settings: { race: { date: '2027-01-31', targetTimeSec: 5400, distanceKm: 21.0975, name: 'x' } }, runs: [], planSessions: [] }, '2026-11-30');
  assert.equal(state.settings.nutrition.deficitKcal, 500);
  assert.ok(Array.isArray(state.meals));
});

test('壊れた JSON は退避して作り直す', () => {
  const st = new MemStorage({ [STATE_KEY]: '{broken' });
  loadState(st, '2026-11-30');
  assert.ok([...st.m.keys()].some((k) => k.startsWith(`${STATE_KEY}-corrupt-`)));
});

test('parseState: 不正データを拒否', () => {
  assert.throws(() => parseState('nope', '2026-11-30'));
  assert.throws(() => parseState(JSON.stringify({ foo: 1 }), '2026-11-30'));
  assert.throws(() => parseState(JSON.stringify({ schemaVersion: 1, runs: [] }), '2026-11-30'));
});

test('Repo: 体重は weightStore（既存 records）に保存され、身長・目標体重も既存設定を使う', () => {
  const ws = memoryWeightStore(RECORDS.slice(0, 2), { heightCm: 170, goalWeight: 64 });
  const repo = new Repo(new MemStorage(), () => '2026-11-30', { weightStore: ws });
  assert.equal(repo.settings.body.heightCm, 170);
  assert.equal(repo.settings.body.targetWeight, 64);
  repo.upsertWeight('2026-11-30', '69.84');
  assert.deepEqual(ws.getRecords().at(-1), { date: '2026-11-30', weight: 69.8 });
  assert.equal(repo.state.weights['2026-11-30'].weight, 69.8);
  assert.throws(() => repo.upsertWeight('2026-12-01', 70), /未来/);
  assert.throws(() => repo.upsertWeight('2026-11-30', 301));
  repo.deleteWeight('2026-11-30');
  assert.equal(ws.getRecords().length, 2);
});

test('Repo: 初回の計画生成は updatedAt を進めない（クラウドのデータを優先するため）', () => {
  const pushed = [];
  const repo = new Repo(new MemStorage(), () => '2026-11-30', { onPersist: (j, u) => pushed.push(u) });
  assert.ok(repo.state.planSessions.length > 30);
  assert.equal(repo.state.meta.updatedAt, '');
  assert.equal(pushed.length, 0);
  repo.addRun({ date: '2026-11-30', type: 'easy', distanceKm: 8, durationSec: 2700 });
  assert.equal(pushed.length, 1);
  assert.ok(repo.state.meta.updatedAt);
});

test('同期: 新しいほうを採用（最後に更新した端末が優先）', () => {
  const phone = new Repo(new MemStorage(), () => '2026-12-01');
  const pc = new Repo(new MemStorage(), () => '2026-12-01');
  // PC は未編集 → クラウドが空なら送らない
  assert.equal(pc.receiveRemote(null, ''), 'same');
  phone.addRun({ date: '2026-12-01', type: 'threshold', distanceKm: 8, durationSec: 2550 });
  // スマホの変更が PC に届く
  assert.equal(pc.receiveRemote(phone.serialized(), phone.state.meta.updatedAt), 'adopted');
  assert.equal(pc.state.runs.length, 1);
  assert.equal(pc.state.runs[0].id, phone.state.runs[0].id);
  // 同じデータが戻ってきても何もしない（自分の書き込みの反映）
  assert.equal(pc.receiveRemote(phone.serialized(), phone.state.meta.updatedAt), 'same');
  // ローカルのほうが新しい → 送り返す
  pc.state.meta.updatedAt = '2999-01-01T00:00:00.000Z';
  assert.equal(pc.receiveRemote(phone.serialized(), phone.state.meta.updatedAt), 'push');
  // クラウドに condition がなく、ローカルに変更がある → 送る
  assert.equal(phone.receiveRemote(null, ''), 'push');
});

test('同期データ・バックアップには体重を含めない／取り込みで体重を追加', () => {
  const ws = memoryWeightStore(RECORDS.slice(0, 2));
  const repo = new Repo(new MemStorage(), () => '2026-11-30', { weightStore: ws });
  assert.equal(JSON.parse(serialize(repo.state)).weights, undefined);
  const backup = JSON.parse(repo.exportJSON());
  assert.equal(backup.records.length, 2);
  backup.records.push({ date: '2026-11-30', weight: 69.5 });
  backup.runs.push({ id: 'r1', date: '2026-11-30', type: 'easy', distanceKm: 5, durationSec: 1800 });
  const ws2 = memoryWeightStore([{ date: '2026-10-01', weight: 72 }]);
  const repo2 = new Repo(new MemStorage(), () => '2026-11-30', { weightStore: ws2 });
  repo2.importJSON(JSON.stringify(backup));
  assert.equal(ws2.getRecords().length, 4, '既存の体重は消さずに追加');
  assert.equal(repo2.state.runs.length, 1);
});

test('Repo: 予定のスキップ・調整・再生成', () => {
  const repo = new Repo(new MemStorage(), () => '2026-11-30');
  const s = repo.state.planSessions.find((x) => x.date === '2026-12-01');
  repo.skipSession(s.id, { reason: 'pain', note: '膝' });
  assert.equal(repo.findSession(s.id).status, 'skipped');
  assert.throws(() => repo.skipSession(s.id, { reason: 'xxx' }));
  const s2 = repo.state.planSessions.find((x) => x.date === '2026-12-02');
  repo.applyAdjustment(s2.id, { to: { type: 'rest', distanceKm: 0 }, reason: 'test' });
  assert.equal(repo.findSession(s2.id).adjustment.applied, true);
  repo.regeneratePlan();
  assert.ok(repo.findSession(s.id), 'スキップ済みは保持');
});

test('Repo: ラン記録の CRUD とバリデーション', () => {
  const repo = new Repo(new MemStorage(), () => '2026-11-30');
  const r = repo.addRun({ date: '2026-11-30', type: 'easy', distanceKm: '8', durationSec: 2700, rpe: 4, fatigue: 2, painLevel: 0 });
  repo.updateRun(r.id, { ...r, distanceKm: 9 });
  assert.equal(repo.state.runs[0].distanceKm, 9);
  assert.throws(() => repo.addRun({ date: '2026-11-30', type: 'easy', distanceKm: 10, durationSec: 600 }), /速すぎ/);
  assert.throws(() => repo.addRun({ date: '2026-11-30', type: 'easy', distanceKm: 5, durationSec: 1800, avgHr: 150, maxHr: 140 }), /最大心拍/);
  repo.deleteRun(r.id);
  assert.equal(repo.state.runs.length, 0);
});

test('v1 → v2: 第2段階のデータ枠とよく食べるメニュー（ソイプロテイン等）を追加', () => {
  const v1 = { schemaVersion: 1, settings: {}, runs: [{ id: 'a', date: '2026-12-01', type: 'easy', distanceKm: 5, durationSec: 1800 }], planSessions: [], meta: { updatedAt: 'x' } };
  const st = new MemStorage({ [STATE_KEY]: JSON.stringify(v1) });
  const s = loadState(st, '2026-12-02');
  assert.equal(s.schemaVersion, 2);
  assert.equal(s.runs.length, 1, '既存のラン記録は保持');
  assert.ok(s.mealPresets.some((p) => p.name === 'ソイプロテイン' && p.amount === '20g'));
  assert.deepEqual(s.meals, []);
  assert.deepEqual(s.recovery, {});
  assert.ok(st.getItem(`${STATE_KEY}-backup-v1`), '移行前のデータを退避');
});

test('Repo: 食事（プリセット・倍率・コピー・編集・削除）', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-02');
  const soy = repo.state.mealPresets.find((p) => p.name === 'ソイプロテイン');
  repo.addMealFromPreset(soy.id, '2026-12-02', 'breakfast');
  repo.addMealFromPreset(soy.id, '2026-12-02', 'dinner', 1.5);
  assert.equal(repo.state.meals.length, 2);
  assert.equal(repo.state.meals[1].protein, 23.4);
  assert.equal(repo.state.meals[1].amount, '20g ×1.5');
  assert.equal(soy.uses, 2);
  const m = repo.addMeal({ date: '2026-12-01', slot: 'lunch', name: '定食', amount: '1人前', kcal: 650, protein: 30, fat: 18, carbs: 90, salt: 3.5 });
  assert.equal(repo.copyMeals('2026-12-01', '2026-12-02', 'lunch'), 1);
  repo.updateMeal(m.id, { kcal: 700 });
  assert.equal(repo.state.meals.find((x) => x.id === m.id).kcal, 700);
  assert.throws(() => repo.addMeal({ date: '2026-12-02', slot: 'lunch', name: '' }));
  repo.deleteMeal(m.id);
  assert.equal(repo.state.meals.length, 3);
  repo.savePreset(null, { name: '自家製カレー', amount: '1皿', kcal: 750, protein: 25, fat: 22, carbs: 110, salt: 3 });
  assert.ok(repo.state.mealPresets.some((p) => p.name === '自家製カレー'));
});

test('Repo: 作り置きの弁当を先の日に入れて、次の日へコピー（7日先まで）', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-06');
  repo.addMeal({ date: '2026-12-07', slot: 'lunch', name: '手作り弁当', amount: '1個', kcal: 600, protein: 30, fat: 15, carbs: 80, salt: 2 });
  for (const d of ['2026-12-08', '2026-12-09', '2026-12-10']) assert.equal(repo.copyMeals(repo.state.meals.at(-1).date, d, 'lunch'), 1);
  assert.deepEqual(repo.state.meals.map((m) => m.date), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
  assert.throws(() => repo.addMeal({ date: '2026-12-14', slot: 'lunch', name: '弁当' }), /7日先/);
});

test('Repo: コンディションと筋トレ', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-02');
  repo.upsertRecovery('2026-12-02', { sleepHours: 7, fatigue: 2, condition: 4 });
  assert.equal(repo.state.recovery['2026-12-02'].sleepHours, 7);
  repo.upsertRecovery('2026-12-02', { sleepHours: 6.5, fatigue: 3 });
  assert.equal(repo.state.recovery['2026-12-02'].sleepHours, 6.5);
  assert.throws(() => repo.upsertRecovery('2026-12-03', { sleepHours: 7 }), /未来/);
  repo.deleteRecovery('2026-12-02');
  assert.equal(repo.state.recovery['2026-12-02'], undefined);
  const s = repo.addStrength({ date: '2026-12-02', items: [{ name: 'スクワット', category: 'lower', unit: 'reps', sets: 3, reps: 15 }] });
  repo.updateStrength(s.id, { ...s, items: [...s.items, { name: 'プランク', category: 'core', unit: 'sec', sets: 3, reps: 45 }] });
  assert.equal(repo.state.strength[0].items.length, 2);
  repo.deleteStrength(s.id);
  assert.equal(repo.state.strength.length, 0);
});

test('設定: 自動のときは範囲外の手入力の赤字を保存しない', async () => {
  const { validateSettings } = await import('../js/core/validation.js');
  const r = validateSettings({ raceDate: '2027-01-31', targetTimeSec: 5700, deficitKcal: 5000, deficitAuto: true });
  assert.ok(r.ok);
  assert.equal(r.value.deficitKcal, null);
  assert.equal(validateSettings({ raceDate: '2027-01-31', targetTimeSec: 5700, deficitKcal: 5000, deficitAuto: false }).ok, false);
});
