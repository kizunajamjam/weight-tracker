#!/usr/bin/env node
// 痛みの記録を1件入れて、その日のランを体調に合わせて調整する（手動の GitHub Actions から）。
// 入力は workflow_dispatch の data（"YYYY-MM-DD:部位:レベル"。例 2026-12-05:foot:2）。
// 末尾に :next を付けると、次の日のランも先に休み（足をかばう筋トレ）に替える（例 2026-12-07:foot:1:next）。
// 公開リポジトリなので、値はイベントファイルから読み、ログに出さない。
// アプリと同じ処理（Repo）で、体調の記録 → 今日の調整案（足の痛みなら休み・足をかばう筋トレ）を適用し、
// updatedAt を進めて各端末に取り込ませる。

import fs from 'node:fs';
import { HttpError, parseServiceAccount, googleAccessToken } from './lib/firestore.mjs';
import { Repo } from '../js/data/repo.js';
import { STATE_KEY } from '../js/data/storage.js';
import { buildDashboard } from '../js/core/summary.js';
import { PAIN_LOCATIONS } from '../js/core/config.js';
import { isValidDateStr, todayStr, addDays } from '../js/core/date.js';

const firestoreBase = () => process.env.FIRESTORE_BASE_URL || 'https://firestore.googleapis.com';
const log = (m) => console.log(m);

export function parseInput(s, today = todayStr()) {
  const m = String(s ?? '').trim().match(/^(\d{4}-\d{2}-\d{2}):([a-z]+):([0-3])(:next)?$/);
  if (!m || !isValidDateStr(m[1]) || m[1] > today || !PAIN_LOCATIONS[m[2]]) return null;
  return { date: m[1], painLocation: m[2], painLevel: Number(m[3]), nextDay: !!m[4] };
}

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

/**
 * condition の JSON に痛みを記録し、その日のランに調整案を適用する。{ cond, adjusted, nextAdjusted }
 * その日にすでに同じ部位でより強い痛みが記録してあれば、レベルは下げない。
 * nextDay なら、次の日のランも足の痛みの調整（休み・足をかばう筋トレ）に先に替える。
 */
export function recordPain(condJson, { date, painLocation, painLevel, nextDay = false }) {
  const storage = new MemStorage();
  storage.setItem(STATE_KEY, condJson);
  const repo = new Repo(storage, () => date);
  const prev = repo.state.recovery?.[date];
  const level = prev?.painLocation === painLocation ? Math.max(prev.painLevel ?? 0, painLevel) : painLevel;
  repo.upsertRecovery(date, { painLevel: level, painLocation });
  const vm = buildDashboard(repo.state, date);
  let adjusted = false;
  if (vm.adjustment && vm.training.session) { repo.applyAdjustment(vm.training.session.id, vm.adjustment); adjusted = true; }
  let nextAdjusted = false;
  if (nextDay) {
    const nvm = buildDashboard(repo.state, addDays(date, 1));
    // 次の日は、足の痛みによる休みだけを先に入れる（疲労などの案は、その日になってから）
    if (nvm.strength.footPain && nvm.adjustment?.to?.type === 'rest' && nvm.training.session) { repo.applyAdjustment(nvm.training.session.id, nvm.adjustment); nextAdjusted = true; }
  }
  return { cond: JSON.parse(repo.serialized()), adjusted, nextAdjusted };
}

async function main(env = process.env) {
  const ev = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const input = parseInput(ev.inputs?.data);
  if (!input) { log('::error::入力が正しくありません（YYYY-MM-DD:部位:レベル[:next]。未来の日付は不可）'); return 1; }
  const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
  const uid = env.FIREBASE_UID?.trim();
  if (!sa || !uid) { log('::error::FIREBASE_SERVICE_ACCOUNT / FIREBASE_UID が未設定です'); return 1; }
  const token = await googleAccessToken(sa);
  const url = `${firestoreBase()}/v1/projects/${encodeURIComponent(sa.project_id)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
  const res = await fetch(`${url}?mask.fieldPaths=condition`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new HttpError('firestore read', res.status);
  const doc = await res.json();
  const condStr = doc.fields?.condition?.stringValue;
  if (!condStr) { log('::error::アプリのデータ（condition）がありません'); return 1; }
  const { cond, adjusted, nextAdjusted } = recordPain(condStr, input);
  const now = cond.meta.updatedAt;
  const fields = { condition: { stringValue: JSON.stringify(cond) }, conditionUpdatedAt: { stringValue: now } };
  const mask = ['condition', 'conditionUpdatedAt'];
  const w = await fetch(`${url}?${mask.map((m) => `updateMask.fieldPaths=${m}`).join('&')}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
  });
  if (!w.ok) throw new HttpError('firestore write', w.status);
  log(`ok: 体調を記録しました${adjusted ? '（その日の予定を調整）' : '（調整する予定なし）'}${input.nextDay ? (nextAdjusted ? '・次の日のランを休みに' : '・次の日は調整する予定なし') : ''}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((c) => { process.exitCode = c; }).catch((e) => { log(`::error::${e instanceof HttpError ? e.message : e.name}`); process.exitCode = 1; });
}
