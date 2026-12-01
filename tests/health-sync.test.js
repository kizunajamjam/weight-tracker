// 歩数の受信スクリプトを Google・Firestore のモックサーバーに対して動かす
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { main } from '../scripts/health-sync.mjs';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ project_id: 'demo', client_email: 'sync@demo.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });

async function withServer(fn) {
  const state = { patches: [], doc: JSON.stringify({ version: 1, steps: { '2026-11-29': 7000 } }) };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = new URL(req.url, 'http://x');
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.pathname === '/token') return json(200, { access_token: 'gtoken' });
    if (url.pathname.includes('/documents/users/')) {
      if (req.method === 'GET') return json(200, { fields: { healthData: { stringValue: state.doc } } });
      state.patches.push({ mask: url.searchParams.getAll('updateMask.fieldPaths'), fields: JSON.parse(body).fields });
      return json(200, {});
    }
    json(404, {});
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.GOOGLE_TOKEN_URL = `${base}/token`;
  process.env.FIRESTORE_BASE_URL = base;
  const logs = [];
  const orig = console.log;
  console.log = (m) => logs.push(String(m));
  try { return { code: await fn(), state, logs }; } finally { console.log = orig; server.close(); }
}

test('イベントファイルから歩数を読み、healthData だけを更新。ログに値を出さない', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-'));
  const ev = path.join(dir, 'event.json');
  fs.writeFileSync(ev, JSON.stringify({ inputs: { data: '2026-12-01:8234,2026-11-30:10234' } }));
  const { code, state, logs } = await withServer(() => main({ FIREBASE_SERVICE_ACCOUNT: SA, FIREBASE_UID: 'user-1', TODAY: '2026-12-01', GITHUB_EVENT_PATH: ev }));
  assert.equal(code, 0);
  const p = state.patches[0];
  assert.deepEqual(p.mask.sort(), ['healthData', 'healthSyncedAt'], '他のフィールドには触れない');
  assert.deepEqual(JSON.parse(p.fields.healthData.stringValue).steps, { '2026-11-29': 7000, '2026-11-30': 10234, '2026-12-01': 8234 });
  const all = logs.join('\n');
  for (const v of ['8234', '10234', '7000', 'user-1']) assert.ok(!all.includes(v), `ログに ${v} が含まれる`);
  assert.ok(all.includes('received: 2 days'));
});

test('形式が不正なら保存せず失敗（ショートカットの設定ミスに気づけるように）', async () => {
  const { code, state, logs } = await withServer(() => main({ FIREBASE_SERVICE_ACCOUNT: SA, FIREBASE_UID: 'u', TODAY: '2026-12-01', HEALTH_DATA: 'こんにちは' }));
  assert.equal(code, 1);
  assert.equal(state.patches.length, 0);
  assert.ok(logs.some((l) => l.includes('形式')));
});

test('Secrets 未設定なら失敗', async () => {
  assert.equal(await main({ HEALTH_DATA: '2026-12-01:1' }), 1);
});
