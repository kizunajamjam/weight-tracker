#!/usr/bin/env node
// 体重の記録を1件入れて、減量計画（希望の計画）をその日・その体重から作り直す（手動の GitHub Actions から）。
// 入力は workflow_dispatch の data（"YYYY-MM-DD:体重"）。公開リポジトリなので、値はイベントファイルから読み、ログに出さない。
// - records（体重の記録の配列）: 同じ日がなければ {date, weight} を追加（ほかの記録・項目はそのまま）
// - condition（アプリの設定・記録の JSON）: settings.weightPlan を作り直し、updatedAt を進めて各端末に取り込ませる

import fs from 'node:fs';
import { HttpError, parseServiceAccount, googleAccessToken } from './lib/firestore.mjs';
import { buildDesiredPlan } from '../js/core/weight.js';
import { DEFAULT_SETTINGS } from '../js/core/config.js';

const firestoreBase = () => process.env.FIRESTORE_BASE_URL || 'https://firestore.googleapis.com';
const log = (m) => console.log(m);

export function parseInput(s) {
  const m = String(s ?? '').trim().match(/^(\d{4}-\d{2}-\d{2}):(\d{2,3}(?:\.\d)?)$/);
  if (!m) return null;
  const weight = Number(m[2]);
  return weight >= 30 && weight <= 200 ? { date: m[1], weight } : null;
}

/** condition の JSON の減量計画を作り直す（純粋関数） */
export function rebaseCondition(cond, { date, weight }, now) {
  const c = structuredClone(cond);
  const wp = c.settings.weightPlan;
  wp.desiredSteps = structuredClone(DEFAULT_SETTINGS.weightPlan.desiredSteps);
  wp.desiredVersion = DEFAULT_SETTINGS.weightPlan.desiredVersion;
  wp.milestones = buildDesiredPlan(date, weight, wp.desiredSteps);
  wp.source = 'desired';
  c.meta = { ...(c.meta ?? {}), updatedAt: now };
  return c;
}

async function main(env = process.env) {
  const ev = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const input = parseInput(ev.inputs?.data);
  if (!input) { log('::error::入力の形式が正しくありません（YYYY-MM-DD:体重）'); return 1; }
  const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
  const uid = env.FIREBASE_UID?.trim();
  if (!sa || !uid) { log('::error::FIREBASE_SERVICE_ACCOUNT / FIREBASE_UID が未設定です'); return 1; }
  const token = await googleAccessToken(sa);
  const url = `${firestoreBase()}/v1/projects/${encodeURIComponent(sa.project_id)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
  const res = await fetch(`${url}?mask.fieldPaths=records&mask.fieldPaths=condition`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new HttpError('firestore read', res.status);
  const doc = await res.json();
  const condStr = doc.fields?.condition?.stringValue;
  if (!condStr) { log('::error::アプリのデータ（condition）がありません'); return 1; }
  const now = new Date().toISOString();
  const cond = rebaseCondition(JSON.parse(condStr), input, now);

  // 体重の記録: 既存の値はそのまま（Firestore の形のまま）残し、同じ日がなければ追加
  const values = doc.fields?.records?.arrayValue?.values ?? [];
  const has = values.some((v) => v.mapValue?.fields?.date?.stringValue === input.date);
  const fields = { condition: { stringValue: JSON.stringify(cond) }, conditionUpdatedAt: { stringValue: now } };
  const mask = ['condition', 'conditionUpdatedAt'];
  if (!has) {
    const added = [...values, { mapValue: { fields: { date: { stringValue: input.date }, weight: { doubleValue: input.weight } } } }]
      .sort((a, b) => String(a.mapValue?.fields?.date?.stringValue).localeCompare(String(b.mapValue?.fields?.date?.stringValue)));
    fields.records = { arrayValue: { values: added } };
    mask.push('records');
  }
  const w = await fetch(`${url}?${mask.map((m) => `updateMask.fieldPaths=${m}`).join('&')}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
  });
  if (!w.ok) throw new HttpError('firestore write', w.status);
  log(`ok: 減量計画を作り直しました${has ? '（体重の記録はすでにありました）' : '（体重の記録を1件追加）'}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((c) => { process.exitCode = c; }).catch((e) => { log(`::error::${e instanceof HttpError ? e.message : e.name}`); process.exitCode = 1; });
}
