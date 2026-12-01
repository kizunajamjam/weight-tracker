#!/usr/bin/env node
// Garmin Connect（Personal API）→ Firestore 同期スクリプト（GitHub Actions で定期実行）
//
// 必要な環境変数（GitHub の Secrets から渡す）:
//   GARMIN_API_KEY            Garmin Connect で作成した Personal API Key
//   FIREBASE_SERVICE_ACCOUNT  Firestore に書き込むサービスアカウントの JSON キー
//   FIREBASE_UID              アプリでログインしている自分のユーザー ID
// 任意:
//   SYNC_DAYS      アクティビティを取得する日数（既定 7）
//   DAILY_DAYS     睡眠・HRV などを取得する日数（既定 3）
//   DEBUG_SCHEMA   '1' で Garmin の応答の「項目名と型」だけをログに出す（値は出さない）
//   TODAY          テスト用（YYYY-MM-DD）
//
// 注意: このリポジトリは公開なので、実行ログは誰でも見られる。
//       ログには件数・HTTP ステータス・項目名以外（体重・心拍などの値）を絶対に出さないこと。
//
// 外部パッケージは使わない（Node 20 以降の fetch と crypto のみ）。

import { HttpError, parseServiceAccount, googleAccessToken, readJsonField, writeFields } from './lib/firestore.mjs';
import { addDays, todayStr } from '../js/core/date.js';
import {
  mapActivity, mapSleep, mapHrv, mapDailyHeartRate, mapDailySummary, mapVo2max, mergeDaily,
  mergeGarminData, asList, schemaOf,
} from '../js/core/garmin.js';

// テストで差し替えられるよう、URL は呼び出し時に環境変数から読む
const garminBase = () => process.env.GARMIN_BASE_URL || 'https://personal.connectapi.garmin.com';
const GARMIN_TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
const TIMEOUT_MS = 30000;

const log = (msg) => console.log(msg);
const warn = (msg) => console.log(`::warning::${msg}`);

// ---------------- Garmin ----------------

async function garminToken(apiKey) {
  const res = await fetch(garminBase() + GARMIN_TOKEN_PATH, {
    method: 'POST',
    headers: { Accept: '*/*', Authorization: `ApiKey ${apiKey}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError('garmin token', res.status);
  const token = (await res.text()).trim();
  if (token.split('.').length !== 3) throw new Error('garmin token: unexpected format');
  return token;
}

function garminClient(token, debug) {
  const printed = new Set();
  return async function get(path, label) {
    const res = await fetch(garminBase() + path, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new HttpError(label, res.status);
    const text = await res.text();
    const body = text ? JSON.parse(text) : null;
    // 項目名と型だけ（値は出さない）。区分ごとに1回だけ
    if (debug && !printed.has(label)) { printed.add(label); log(`[schema] ${label}\n  ${schemaOf(body, 3).slice(0, 250).join('\n  ')}`); }
    return body;
  };
}

/** 取得。区分ごとに失敗しても他は続ける */
export async function fetchGarmin(get, { today, syncDays, dailyDays }) {
  const stats = {};
  const out = { activities: [], daily: {} };
  const actFrom = addDays(today, -(syncDays - 1));
  const dailyFrom = addDays(today, -(dailyDays - 1));
  const dailyDates = [];
  for (let d = dailyFrom; d <= today; d = addDays(d, 1)) dailyDates.push(d);

  const section = async (name, fn) => {
    try { const n = await fn(); stats[name] = `ok (${n})`; } catch (e) { stats[name] = e instanceof HttpError ? `HTTP ${e.status}` : 'error'; }
  };

  await section('activities', async () => {
    const list = asList(await get(`/activitylist-service/activities/search/activities?start=0&limit=100&startDate=${actFrom}&endDate=${today}`, 'activities'), 'activities', 'activityList');
    out.activities = list.map(mapActivity).filter(Boolean);
    return out.activities.length;
  });
  await section('sleep', async () => {
    let n = 0;
    for (const d of dailyDates) {
      const s = mapSleep(await get(`/sleep-service/sleep/dailySleep?date=${d}`, 'sleep'));
      if (mergeDaily(out.daily, { ...s, date: s.date ?? d })[s.date ?? d]) n++;
    }
    return n;
  });
  await section('hrv', async () => {
    const list = asList(await get(`/hrv-service/hrv/daily/${dailyFrom}/${today}`, 'hrv'), 'hrvSummaries', 'summaries');
    for (const item of list) mergeDaily(out.daily, mapHrv(item));
    return list.length;
  });
  await section('heartRate', async () => {
    let n = 0;
    for (const d of dailyDates) {
      const h = mapDailyHeartRate(await get(`/wellness-service/wellness/dailyHeartRate?date=${d}`, 'heartRate'));
      mergeDaily(out.daily, { ...h, date: h.date ?? d });
      if (h.restingHr != null) n++;
    }
    return n;
  });
  await section('dailySummary', async () => {
    const list = asList(await get(`/usersummary-service/v2/dailysummaries?startDate=${dailyFrom}&endDate=${today}`, 'dailySummary'), 'data', 'dailySummaries', 'summaries');
    for (const item of list) mergeDaily(out.daily, mapDailySummary(item));
    return list.length;
  });
  await section('vo2max', async () => {
    // VO2max は毎日は変わらないので、直近30日分をまとめて取得
    const list = asList(await get(`/metrics-service/metrics/maxmet/daily/${addDays(today, -29)}/${today}`, 'vo2max'), 'data', 'maxMetData');
    let n = 0;
    for (const item of list) { const v = mapVo2max(item); if (v.date && v.vo2max != null) { mergeDaily(out.daily, v); n++; } }
    return n;
  });
  return { data: out, stats };
}

// ---------------- Firestore ----------------

/** users/{uid} の garmin* フィールドだけを更新（他のフィールドには触れない） */
async function writeGarminFields(token, projectId, uid, { data, syncedAt, error }) {
  const values = { garminSyncedAt: syncedAt, garminError: error || null };
  if (data) values.garminData = JSON.stringify(data);
  await writeFields(token, projectId, uid, values);
}

// ---------------- main ----------------

export async function main(env = process.env) {
  const apiKey = env.GARMIN_API_KEY?.trim();
  const uid = env.FIREBASE_UID?.trim();
  if (!apiKey) { warn('GARMIN_API_KEY が未設定のため同期をスキップしました'); return 0; }
  if (!env.FIREBASE_SERVICE_ACCOUNT || !uid) { warn('FIREBASE_SERVICE_ACCOUNT または FIREBASE_UID が未設定のため同期をスキップしました'); return 0; }
  const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
  if (!sa) { warn('FIREBASE_SERVICE_ACCOUNT がサービスアカウントの JSON として読めません'); return 1; }

  const today = env.TODAY || todayStr();
  const syncDays = Math.min(60, Math.max(1, Number(env.SYNC_DAYS) || 7));
  const dailyDays = Math.min(31, Math.max(1, Number(env.DAILY_DAYS) || 3));
  const syncedAt = new Date().toISOString();
  const gToken = await googleAccessToken(sa);

  let garmin;
  try {
    garmin = await garminToken(apiKey);
  } catch (e) {
    // キーの期限切れ・削除など。アプリに表示できるよう Firestore に記録する
    const code = e instanceof HttpError && [400, 401, 403].includes(e.status) ? 'auth' : 'unavailable';
    await writeGarminFields(gToken, sa.project_id, uid, { syncedAt, error: code });
    warn(code === 'auth' ? 'Garmin のキーが無効か期限切れです。キーを作り直して GARMIN_API_KEY を更新してください' : `Garmin に接続できませんでした（${e.message}）`);
    return 1;
  }

  const { data, stats } = await fetchGarmin(garminClient(garmin, env.DEBUG_SCHEMA === '1'), { today, syncDays, dailyDays });
  for (const [k, v] of Object.entries(stats)) log(`${k}: ${v}`);
  const okCount = Object.values(stats).filter((v) => v.startsWith('ok')).length;
  const existing = await readJsonField(gToken, sa.project_id, uid, 'garminData');
  const merged = mergeGarminData(existing, data, today);
  await writeGarminFields(gToken, sa.project_id, uid, { data: merged, syncedAt, error: okCount ? null : 'fetch' });
  log(`saved: activities ${merged.activities.length}, days ${Object.keys(merged.daily).length}`);
  return okCount ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    // 応答本文は出さない（個人データを含みうるため）
    console.log(`::error::同期に失敗しました: ${e instanceof HttpError ? e.message : e.name}`);
    process.exitCode = 1;
  });
}
