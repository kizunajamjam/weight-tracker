// 同期スクリプトを、Garmin・Google・Firestore のモックサーバーに対して実際に動かす
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { main } from '../scripts/garmin-sync.mjs';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ project_id: 'demo-proj', client_email: 'sync@demo.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const JWT = 'aaa.bbb.ccc';

function startServer(state) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = new URL(req.url, 'http://x');
    state.calls.push(`${req.method} ${url.pathname}`);
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    // Garmin
    if (url.pathname.endsWith('/personal-api-key/token')) {
      if (req.headers.authorization !== 'ApiKey good-key') return json(401, { error: 'bad key' });
      res.writeHead(200); return res.end(JWT);
    }
    if (url.pathname.startsWith('/metrics-service') || url.pathname.startsWith('/activitylist-service') || url.pathname.startsWith('/sleep-service') || url.pathname.startsWith('/hrv-service') || url.pathname.startsWith('/wellness-service') || url.pathname.startsWith('/usersummary-service')) {
      if (req.headers.authorization !== `Bearer ${JWT}`) return json(401, {});
      if (url.pathname.startsWith('/activitylist-service')) return json(200, [{ activityId: 9, activityName: '秘密の朝ラン', startTimeLocal: '2026-12-01 06:00:00', activityType: { typeKey: 'running' }, distance: 10000, duration: 3000, averageHR: 153, maxHR: 170, hrTimeInZone_1: 60, hrTimeInZone_2: 1500, hrTimeInZone_3: 1200, hrTimeInZone_4: 240 }]);
      if (url.pathname.startsWith('/metrics-service')) return json(200, [{ userId: 1, generic: { calendarDate: '2026-11-30', vo2MaxPreciseValue: 51.6, vo2MaxValue: 52 } }]);
      if (url.pathname.startsWith('/sleep-service')) return json(200, { dailySleepDTO: { calendarDate: url.searchParams.get('date'), sleepTimeSeconds: 26100 } });
      if (url.pathname.startsWith('/hrv-service')) return json(500, {}); // 一部失敗しても続行する
      if (url.pathname.startsWith('/wellness-service')) return json(200, { calendarDate: url.searchParams.get('date'), restingHeartRate: 47 });
      return json(200, { data: [{ calendarDate: '2026-12-01', bodyBattery: { maxValue: 88 } }], userProfilePk: 1 });
    }
    // Google
    if (url.pathname === '/token') {
      const p = new URLSearchParams(body);
      assert.equal(p.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      assert.equal(p.get('assertion').split('.').length, 3);
      return json(200, { access_token: 'gtoken' });
    }
    // Firestore
    if (url.pathname.includes('/documents/users/')) {
      if (req.headers.authorization !== 'Bearer gtoken') return json(403, {});
      if (req.method === 'GET') return state.doc ? json(200, { fields: { garminData: { stringValue: state.doc } } }) : json(404, {});
      state.patches.push({ mask: url.searchParams.getAll('updateMask.fieldPaths'), fields: JSON.parse(body).fields });
      if (JSON.parse(body).fields.garminData) state.doc = JSON.parse(body).fields.garminData.stringValue;
      return json(200, {});
    }
    json(404, {});
  });
  return new Promise((r) => server.listen(0, () => r(server)));
}

async function run(env) {
  const state = { calls: [], patches: [], doc: null };
  const server = await startServer(state);
  const base = `http://127.0.0.1:${server.address().port}`;
  const logs = [];
  const orig = console.log;
  console.log = (m) => logs.push(String(m));
  process.env.GARMIN_BASE_URL = base;
  process.env.GOOGLE_TOKEN_URL = `${base}/token`;
  process.env.FIRESTORE_BASE_URL = base;
  try {
    // モジュール読み込み時の定数を使うため、URL は事前に設定済みの env から読み直す
    const mod = await import(`../scripts/garmin-sync.mjs?${Math.random()}`);
    const code = await mod.main({ FIREBASE_SERVICE_ACCOUNT: SA, FIREBASE_UID: 'user-1', TODAY: '2026-12-01', DAILY_DAYS: '2', ...env });
    return { code, state, logs };
  } finally {
    console.log = orig;
    server.close();
  }
}

test('未設定ならスキップ（失敗にしない）', async () => {
  assert.equal(await main({}), 0);
});

test('同期: Garmin から取得して users/{uid} の garmin フィールドだけを更新', async () => {
  const { code, state, logs } = await run({ GARMIN_API_KEY: 'good-key' });
  assert.equal(code, 0);
  const p = state.patches.at(-1);
  assert.deepEqual(p.mask.sort(), ['garminData', 'garminError', 'garminSyncedAt'], '他のフィールド（records・condition）には触れない');
  const data = JSON.parse(p.fields.garminData.stringValue);
  assert.equal(data.activities.length, 1);
  assert.equal(data.activities[0].distanceKm, 10);
  assert.equal(data.daily['2026-12-01'].sleepHours, 7.3);
  assert.equal(data.daily['2026-12-01'].restingHr, 47);
  assert.equal(data.daily['2026-12-01'].bodyBatteryHigh, 88);
  assert.equal(data.daily['2026-11-30'].vo2max, 51.6);
  assert.deepEqual(data.activities[0].hrZones, [60, 1500, 1200, 240, 0]);
  assert.ok(logs.some((l) => l === 'hrv: HTTP 500'), '一部の失敗はログに残して続行');
  // 公開ログに個人データが出ないこと
  const all = logs.join('\n');
  for (const secret of ['秘密の朝ラン', '153', '170', '47', '88', 'good-key', 'user-1', 'gtoken']) assert.ok(!all.includes(secret), `ログに ${secret} が含まれる`);
});

test('キーが無効なら garminError=auth を記録して失敗', async () => {
  const { code, state, logs } = await run({ GARMIN_API_KEY: 'bad-key' });
  assert.equal(code, 1);
  assert.equal(state.patches.at(-1).fields.garminError.stringValue, 'auth');
  assert.ok(!state.patches.at(-1).mask.includes('garminData'), 'データは消さない');
  assert.ok(logs.some((l) => l.includes('期限切れ')));
});
