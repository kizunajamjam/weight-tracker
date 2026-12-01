#!/usr/bin/env node
// iPhone ヘルスケアの歩数を Firestore に保存する（GitHub Actions の手動実行 = ショートカットから呼ばれる）
//
// 歩数データは workflow_dispatch の入力 `data`（例: '2026-12-01:8234,2026-11-30:10234'）で届く。
// このリポジトリは公開なので、入力をステップの env に書くと実行ログに表示されてしまう。
// そのため、イベントファイル（GITHUB_EVENT_PATH）から直接読み取り、ログには件数しか出さない。
//
// 必要な環境変数（Secrets）: FIREBASE_SERVICE_ACCOUNT, FIREBASE_UID
// テスト用: HEALTH_DATA（イベントファイルの代わり）, TODAY

import { readFileSync } from 'node:fs';
import { todayStr } from '../js/core/date.js';
import { parseStepsInput, mergeHealthData } from '../js/core/health.js';
import { HttpError, parseServiceAccount, googleAccessToken, readJsonField, writeFields } from './lib/firestore.mjs';

const log = (msg) => console.log(msg);
const warn = (msg) => console.log(`::warning::${msg}`);

function readInput(env) {
  if (env.HEALTH_DATA != null) return env.HEALTH_DATA;
  if (!env.GITHUB_EVENT_PATH) return '';
  try { return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).inputs?.data ?? ''; } catch { return ''; }
}

export async function main(env = process.env) {
  const uid = env.FIREBASE_UID?.trim();
  const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT ?? '');
  if (!sa || !uid) { warn('FIREBASE_SERVICE_ACCOUNT または FIREBASE_UID が未設定です'); return 1; }

  const today = env.TODAY || todayStr();
  const { entries, rejected } = parseStepsInput(readInput(env), today);
  log(`received: ${entries.length} days${rejected ? `, rejected ${rejected}` : ''}`);
  if (!entries.length) {
    warn('歩数のデータが読み取れませんでした。ショートカットの送信内容の形式（例: 2026-12-01:8234）を確認してください');
    return 1;
  }
  const token = await googleAccessToken(sa);
  const existing = await readJsonField(token, sa.project_id, uid, 'healthData');
  const merged = mergeHealthData(existing, entries, today);
  await writeFields(token, sa.project_id, uid, { healthData: JSON.stringify(merged), healthSyncedAt: new Date().toISOString() });
  log(`saved: ${Object.keys(merged.steps).length} days`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.log(`::error::保存に失敗しました: ${e instanceof HttpError ? e.message : e.name}`);
    process.exitCode = 1;
  });
}
