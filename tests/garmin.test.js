import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapActivity, mapSleep, mapHrv, mapDailyHeartRate, mapDailySummary, mergeDaily, mergeGarminData,
  asList, schemaOf, activityToRunInput, garminSignals, isRunType, pick, inferRunType,
} from '../js/core/garmin.js';
import { Repo } from '../js/data/repo.js';

class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

// Garmin Connect で一般的な応答の形（項目名は公式に公開されていないため想定）
export const ACT = {
  activityId: 111, activityName: '朝ラン', startTimeLocal: '2026-12-01 06:12:03',
  activityType: { typeKey: 'running' }, distance: 8012.3, duration: 2550.4, movingDuration: 2540,
  averageHR: 152, maxHR: 171, averageRunningCadenceInStepsPerMinute: 176.4, elevationGain: 21,
  calories: 520, aerobicTrainingEffect: 3.24, anaerobicTrainingEffect: 1.1, activityTrainingLoad: 120.6,
};

test('アクティビティの変換（m→km、秒、心拍など）', () => {
  const a = mapActivity(ACT);
  assert.deepEqual(
    { id: a.id, date: a.date, typeKey: a.typeKey, distanceKm: a.distanceKm, durationSec: a.durationSec, avgHr: a.avgHr, maxHr: a.maxHr, cadence: a.cadence, aerobicTE: a.aerobicTE },
    { id: '111', date: '2026-12-01', typeKey: 'running', distanceKm: 8.01, durationSec: 2550, avgHr: 152, maxHr: 171, cadence: 176, aerobicTE: 3.2 },
  );
  assert.equal(mapActivity({ foo: 1 }), null, '必須項目がなければ null');
  assert.equal(mapActivity({ activityId: 1, startTimeLocal: '2026-12-01T06:00:00.0', activityType: { typeKey: 'cycling' } }).distanceKm, null);
});

test('種別の判定', () => {
  assert.ok(isRunType('running') && isRunType('treadmill_running') && isRunType('trail_running'));
  assert.ok(!isRunType('cycling') && !isRunType('strength_training') && !isRunType(null));
});

test('睡眠・HRV・心拍・日別サマリー', () => {
  const s = mapSleep({ dailySleepDTO: { calendarDate: '2026-12-01', sleepTimeSeconds: 25920, sleepScores: { overall: { value: 82 } } }, avgOvernightHrv: 58.4, restingHeartRate: 48 });
  assert.deepEqual(s, { date: '2026-12-01', sleepHours: 7.2, sleepScore: 82, hrv: 58, hrvStatus: null, restingHr: 48 });
  const h = mapHrv({ calendarDate: '2026-12-01', lastNightAvg: 55, weeklyAvg: 60, baseline: { balancedLow: 56, balancedUpper: 70 }, status: 'UNBALANCED' });
  assert.equal(h.hrv, 55); assert.equal(h.hrvBaselineLow, 56); assert.equal(h.hrvStatus, 'UNBALANCED');
  assert.equal(mapHrv({ hrvSummary: { calendarDate: '2026-12-01', lastNightAvg: 60 } }).hrv, 60, 'hrvSummary の入れ子にも対応');
  assert.equal(mapDailyHeartRate({ calendarDate: '2026-12-01', restingHeartRate: 47, lastSevenDaysAvgRestingHeartRate: 48 }).restingHr7d, 48);
  const d = mapDailySummary({ calendarDate: '2026-12-01', bodyBatteryHighestValue: 85, bodyBatteryLowestValue: 20, averageStressLevel: 30, totalSteps: 12000 });
  assert.deepEqual([d.bodyBatteryHigh, d.bodyBatteryLow, d.stressAvg, d.steps], [85, 20, 30, 12000]);
  // Personal API の実際の形（入れ子）
  const v2 = mapDailySummary({ calendarDate: '2026-12-01', bodyBattery: { maxValue: 90, minValue: 15 }, stress: { avgLevel: 28 }, heartRate: { restingValue: 46 }, movement: { steps: { value: 9000 } } });
  assert.deepEqual([v2.bodyBatteryHigh, v2.bodyBatteryLow, v2.stressAvg, v2.restingHr, v2.steps], [90, 15, 28, 46, 9000]);
  assert.equal(mapDailySummary({ calendarDate: '2026-12-01', movement: { steps: { unknown: 1 } } }).steps, null, '形が違えば null');
});

test('配列の取り出し・値の結合・期間外の削除', () => {
  assert.equal(asList([1, 2]).length, 2);
  assert.equal(asList({ hrvSummaries: [1] }, 'hrvSummaries').length, 1);
  assert.equal(asList({ x: 1, list: [1, 2, 3] }).length, 3);
  assert.equal(asList(null).length, 0);
  const daily = {};
  mergeDaily(daily, { date: '2026-12-01', sleepHours: 7, hrv: null });
  mergeDaily(daily, { date: '2026-12-01', hrv: 58 });
  assert.deepEqual(daily['2026-12-01'], { sleepHours: 7, hrv: 58 });
  const merged = mergeGarminData(
    { activities: [{ id: 'old', date: '2026-01-01', startTimeLocal: '2026-01-01 06:00' }, { id: '1', date: '2026-11-30', startTimeLocal: '2026-11-30 06:00', distanceKm: 5 }], daily: { '2026-01-01': { hrv: 1 }, '2026-11-30': { hrv: 50 } } },
    { activities: [{ id: '1', date: '2026-11-30', startTimeLocal: '2026-11-30 06:00', distanceKm: 6 }], daily: { '2026-11-30': { sleepHours: 7 } } },
    '2026-12-01',
  );
  assert.equal(merged.activities.length, 1, '120日より前は削除・同じ id は1件');
  assert.equal(merged.activities[0].distanceKm, 6, '新しい取得分を優先');
  assert.deepEqual(merged.daily['2026-11-30'], { hrv: 50, sleepHours: 7 });
  assert.equal(merged.daily['2026-01-01'], undefined);
});

test('schemaOf は項目名と型だけ（値を含まない）', () => {
  const sc = schemaOf({ a: 152, b: { c: '朝ラン' }, list: [{ d: true }] }).join('\n');
  assert.match(sc, /a: number/);
  assert.match(sc, /b\.c: string/);
  assert.match(sc, /list\[\]\.d: boolean/);
  assert.ok(!sc.includes('152') && !sc.includes('朝ラン'));
  assert.equal(pick({ a: { b: 0 } }, 'a.b'), 0);
});

test('ラン記録への変換: 予定に近い距離なら計画の種類、違えば距離で推定', () => {
  const a = mapActivity(ACT); // 8.01km
  assert.equal(activityToRunInput(a, { type: 'threshold', distanceKm: 8 }).type, 'threshold');
  assert.equal(activityToRunInput({ ...a, distanceKm: 2.93 }, { type: 'threshold', distanceKm: 8 }).type, 'easy', '予定 8km の日の 3km は閾値走ではない');
  assert.equal(activityToRunInput({ ...a, distanceKm: 18 }, { type: 'threshold', distanceKm: 8 }).type, 'long');
  assert.equal(activityToRunInput(a, { type: 'rest', distanceKm: 0 }).type, 'easy');
  assert.equal(activityToRunInput({ ...a, distanceKm: 18 }).type, 'long');
  assert.equal(activityToRunInput({ ...a, name: '〇〇ハーフ大会' }).type, 'race');
  assert.equal(activityToRunInput(a).externalId, 'garmin:111');
  assert.equal(activityToRunInput({ ...a, maxHr: 100 }).maxHr, null, '平均より低い最大心拍は捨てる');
});

test('体調の注意: HRV 低下・安静時心拍上昇・Body Battery 低下', () => {
  assert.equal(garminSignals({ '2026-12-01': { hrv: 50, hrvBaselineLow: 55 } }, '2026-12-01').length, 1);
  assert.equal(garminSignals({ '2026-12-01': { hrvStatus: 'BALANCED', hrv: 60, hrvBaselineLow: 55 } }, '2026-12-01').length, 0);
  assert.equal(garminSignals({ '2026-12-01': { restingHr: 56, restingHr7d: 48 } }, '2026-12-01').length, 1);
  const prev = { '2026-11-28': { restingHr: 48 }, '2026-11-29': { restingHr: 47 }, '2026-11-30': { restingHr: 49 } };
  assert.equal(garminSignals({ ...prev, '2026-12-01': { restingHr: 51 } }, '2026-12-01').length, 0);
  assert.equal(garminSignals({ '2026-12-01': { bodyBatteryHigh: 25 } }, '2026-12-01').length, 1);
  assert.equal(garminSignals(null, '2026-12-01').length, 0);
});

const garminJson = (activities, daily = {}) => JSON.stringify({ version: 1, activities, daily });

test('アプリへの取り込み: ランを追加し、同じものは二重に取り込まない', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  const a = mapActivity(ACT);
  const cycling = { ...a, id: '222', typeKey: 'cycling' };
  assert.equal(repo.receiveGarmin(garminJson([a, cycling]), '2026-12-01T00:00:00Z', null), 1, 'ランだけ取り込む');
  const run = repo.state.runs[0];
  assert.equal(run.source, 'garmin');
  assert.equal(run.type, 'easy', '12/1 の計画（ジョグ＋流し・6km）に近い距離なので計画の種類を使う');
  assert.equal(run.durationSec, 2550);
  assert.equal(run.garmin.aerobicTE, 3.2);
  assert.equal(repo.receiveGarmin(garminJson([a]), '2026-12-01T01:00:00Z', null), 0, '2回目は追加しない');
  assert.equal(repo.state.runs.length, 1);
});

test('アプリへの取り込み: 手入力済みのランとは紐付けて重複させない', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  repo.addRun({ date: '2026-12-01', type: 'threshold', distanceKm: 8, durationSec: 2560, rpe: 7 });
  repo.receiveGarmin(garminJson([mapActivity(ACT)]), 'x', null);
  assert.equal(repo.state.runs.length, 1);
  assert.equal(repo.state.runs[0].externalId, 'garmin:111');
  assert.equal(repo.state.runs[0].avgHr, 152, '心拍を補完');
  assert.equal(repo.state.runs[0].rpe, 7, '手入力の RPE は残す');
});

test('アプリへの取り込み: 削除したランは再取り込みしない・未来日や異常値は除外', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  const a = mapActivity(ACT);
  repo.receiveGarmin(garminJson([a]), 'x', null);
  repo.deleteRun(repo.state.runs[0].id);
  assert.equal(repo.receiveGarmin(garminJson([a]), 'y', null), 0);
  const future = { ...a, id: '333', date: '2026-12-02' };
  const gps = { ...a, id: '444', distanceKm: 8, durationSec: 600 }; // 1:15/km はありえない
  assert.equal(repo.receiveGarmin(garminJson([future, gps]), 'z', null), 0);
});

test('Garmin のデータは保存・同期用の JSON に含めない／キャッシュから復元', () => {
  const st = new MemStorage();
  const repo = new Repo(st, () => '2026-12-01');
  repo.receiveGarmin(garminJson([], { '2026-12-01': { sleepHours: 7.2 } }), '2026-12-01T00:00:00Z', null);
  assert.equal(JSON.parse(repo.serialized()).garmin, undefined);
  const repo2 = new Repo(st, () => '2026-12-01');
  assert.equal(repo2.state.garmin.data.daily['2026-12-01'].sleepHours, 7.2);
  repo2.receiveGarmin(null, '2026-12-02T00:00:00Z', 'auth');
  assert.equal(repo2.garmin.error, 'auth');
  assert.equal(repo2.garmin.data.daily['2026-12-01'].sleepHours, 7.2, 'エラー時も前回のデータは残す');
});

test('種類の推定ルール変更前に取り込んだランを1回だけ推定し直す（編集済みは変えない）', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  const now = '2026-12-01T00:00:00.000Z';
  repo.state.runs.push(
    { id: 'a', date: '2026-12-01', type: 'threshold', distanceKm: 2.93, durationSec: 1029, source: 'garmin', externalId: 'garmin:1', createdAt: now, updatedAt: now },
    { id: 'b', date: '2026-12-01', type: 'threshold', distanceKm: 2.5, durationSec: 900, source: 'garmin', externalId: 'garmin:2', createdAt: now, updatedAt: '2026-12-01T01:00:00.000Z' },
  );
  repo.receiveGarmin(garminJson([]), 's1', null);
  assert.equal(repo.state.runs.find((r) => r.id === 'a').type, 'easy');
  assert.equal(repo.state.runs.find((r) => r.id === 'b').type, 'threshold', 'ユーザーが編集したものはそのまま');
  repo.state.runs.find((r) => r.id === 'a').type = 'interval';
  repo.receiveGarmin(garminJson([]), 's2', null);
  assert.equal(repo.state.runs.find((r) => r.id === 'a').type, 'interval', '2回目以降は推定し直さない');
});

test('今週の上限を決めたあとに先週のランが届いたら、上限を計算し直して予定を戻す', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-07'); // 月曜。先週のランはまだない
  assert.equal(repo.state.meta.volumeWeek, '2026-12-07');
  const capBefore = repo.state.meta.volumeCap.cap;
  const a = mapActivity(ACT);
  const lastWeek = ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-06'].map((d, i) => ({ ...a, id: `lw${i}`, date: d, startTimeLocal: `${d} 06:00:00`, distanceKm: 8, durationSec: 8 * 330 }));
  repo.receiveGarmin(garminJson(lastWeek), 'z', null);
  assert.ok(repo.state.meta.volumeCap.cap > capBefore, `${capBefore} → ${repo.state.meta.volumeCap.cap}`);
});

test('タイムトライアルの日: 5km 前後のアクティビティだけレース、アップ・ダウンはジョグ', () => {
  const tt = { type: 'race', distanceKm: 9, tt: true };
  assert.equal(inferRunType({ distanceKm: 5.02 }, tt), 'race');
  assert.equal(inferRunType({ distanceKm: 2.0 }, tt), 'easy');
  assert.equal(inferRunType({ distanceKm: 9.1 }, tt), 'easy', '1本で記録した場合は全力区間がわからない');
  assert.equal(inferRunType({ distanceKm: 10, eventType: 'race' }, tt), 'race', 'Garmin でレースにしたものはレース');
});

test('食事のまとめて記録: 1つでもおかしければ何も記録しない', () => {
  const repo = new Repo(new MemStorage(), () => '2026-12-01');
  const ok = { date: '2026-12-01', slot: 'lunch', name: 'ごはん', amount: '', kcal: 234, protein: 3.8, fat: 0.5, carbs: 55.7, salt: 0 };
  assert.throws(() => repo.importMeals([ok, { ...ok, date: '2026-12-09' }]));
  assert.equal(repo.state.meals.length, 0);
  assert.equal(repo.importMeals([ok]), 1);
});
