#!/usr/bin/env node
// Garmin に「練習メニュー（ワークアウト）」を書き込めるかの確認用（GitHub Actions から手動実行）。
// テスト用のワークアウトを作成 → カレンダーに登録 → すぐ削除する。ログには HTTP ステータスだけを出す。
import { HttpError } from './lib/firestore.mjs';
import { addDays, todayStr } from '../js/core/date.js';

const base = () => process.env.GARMIN_BASE_URL || 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
const log = (m) => console.log(m);

const RUN = { sportTypeId: 1, sportTypeKey: 'running' };
export const TEST_WORKOUT = {
  workoutName: 'WT 接続テスト（自動で削除されます）',
  sportType: RUN,
  workoutSegments: [{
    segmentOrder: 1, sportType: RUN,
    workoutSteps: [{
      type: 'ExecutableStepDTO', stepOrder: 1,
      stepType: { stepTypeId: 3, stepTypeKey: 'interval' },
      endCondition: { conditionTypeId: 3, conditionTypeKey: 'distance' }, endConditionValue: 1000,
      targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' },
    }],
  }],
};

async function call(token, method, path, body) {
  const res = await fetch(base() + path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, NK: 'NT' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* 本文は出さない */ }
  return { status: res.status, json, keys: json && typeof json === 'object' ? Object.keys(json).slice(0, 15).join(',') : '' };
}

export async function main(env = process.env) {
  const apiKey = env.GARMIN_API_KEY?.trim();
  if (!apiKey) { log('::warning::GARMIN_API_KEY が未設定'); return 0; }
  const tr = await fetch(base() + TOKEN_PATH, { method: 'POST', headers: { Accept: '*/*', Authorization: `ApiKey ${apiKey}` } });
  if (!tr.ok) throw new HttpError('garmin token', tr.status);
  const token = (await tr.text()).trim();

  // どの窓口が使えるかを、読み取りだけで確かめる（ステータスのみ）
  const t = env.TODAY || todayStr();
  const [y, m] = t.split('-').map(Number);
  const hosts = ['', 'https://connectapi.garmin.com', 'https://connect.garmin.com/modern/proxy'];
  const paths = [
    '/workout-service/workouts?start=0&limit=1', '/workout-service/workouts', `/calendar-service/year/${y}/month/${m - 1}`,
    '/trainingplan-service/trainingplan/plans', '/workout-service/workout/0',
  ];
  for (const h of hosts) for (const pth of paths) {
    let st; try { st = (await fetch((h || base()) + pth, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, NK: 'NT' }, signal: AbortSignal.timeout(15000) })).status; } catch (e) { st = e.name; }
    log(`GET ${h ? new URL(h).host : 'personal'} ${pth.split('?')[0]}: ${st}`);
  }
  const created = await call(token, 'POST', '/workout-service/workout', TEST_WORKOUT);
  log(`create workout: HTTP ${created.status} [${created.keys}]`);
  const id = created.json?.workoutId;
  if (!id) { log('RESULT: 書き込み不可'); return 0; }
  const date = addDays(env.TODAY || todayStr(), 1);
  const sch = await call(token, 'POST', `/workout-service/schedule/${id}`, { date });
  log(`schedule workout: HTTP ${sch.status} [${sch.keys}]`);
  const sid = sch.json?.workoutScheduleId;
  if (sid) log(`unschedule: HTTP ${(await call(token, 'DELETE', `/workout-service/schedule/${sid}`)).status}`);
  log(`delete workout: HTTP ${(await call(token, 'DELETE', `/workout-service/workout/${id}`)).status}`);
  log(`RESULT: 作成 OK / カレンダー登録 ${sid ? 'OK' : 'NG'}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((c) => { process.exitCode = c; }).catch((e) => { log(`::error::${e instanceof HttpError ? e.message : e.name}`); process.exitCode = 1; });
}
