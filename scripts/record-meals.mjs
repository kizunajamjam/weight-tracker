#!/usr/bin/env node
// 同じ食事を何日かまとめて入れる（作り置きの弁当など。手動の GitHub Actions から）。
// 入力は workflow_dispatch の data（JSON）。例:
//   {"from":"2026-12-06","to":"2026-12-10","slot":"lunch","name":"弁当","amount":"1個",
//    "kcal":466,"protein":28,"fat":11.5,"carbs":65.8,"salt":1.6,"preset":true}
// preset: true なら「よく食べるメニュー」にも登録する（同じ名前がなければ）。remove: true なら取り消し。
// 公開リポジトリなので、値はイベントファイルから読み、ログに出さない。
// アプリと同じ処理（Repo）で検証して入れ、updatedAt を進めて各端末に取り込ませる。
// 同じ日・同じ区分・同じ名前の食事がすでにあれば入れない（やり直しても二重にならない）。
// remove: true なら、逆にその期間の同じ区分・同じ名前の食事を消す（間違えて入れたときの取り消し）。

import fs from 'node:fs';
import { HttpError, parseServiceAccount, googleAccessToken } from './lib/firestore.mjs';
import { Repo } from '../js/data/repo.js';
import { STATE_KEY } from '../js/data/storage.js';
import { MEAL_SLOTS, MEAL_AHEAD_DAYS } from '../js/core/meals.js';
import { addDays, isValidDateStr, todayStr } from '../js/core/date.js';

const firestoreBase = () => process.env.FIRESTORE_BASE_URL || 'https://firestore.googleapis.com';
const log = (m) => console.log(m);

/** 入力を読み取る。おかしければ null */
export function parseInput(s, today = todayStr()) {
  let d;
  try { d = JSON.parse(String(s ?? '')); } catch { return null; }
  if (!d || typeof d !== 'object') return null;
  const from = d.from ?? d.date;
  const to = d.to ?? from;
  if (!isValidDateStr(from) || !isValidDateStr(to) || to < from) return null;
  if (to > addDays(today, MEAL_AHEAD_DAYS) || from < addDays(today, -30)) return null;
  if (!MEAL_SLOTS[d.slot] || !String(d.name ?? '').trim()) return null;
  const meal = { slot: d.slot, name: d.name, amount: d.amount ?? '', kcal: d.kcal, protein: d.protein, fat: d.fat, carbs: d.carbs, salt: d.salt };
  return { from, to, meal, preset: d.preset === true, remove: d.remove === true };
}

class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

/** condition の JSON に食事を入れる。{ cond, added, skipped, presetAdded } */
export function recordMeals(condJson, { from, to, meal, preset, remove }, today = todayStr()) {
  const storage = new MemStorage();
  storage.setItem(STATE_KEY, condJson);
  const repo = new Repo(storage, () => today);
  const list = [];
  let skipped = 0;
  const name = String(meal.name).trim();
  if (remove) {
    const hit = (m) => m.date >= from && m.date <= to && m.slot === meal.slot && m.name === name;
    const removed = repo.state.meals.filter(hit).length;
    if (removed) { repo.state.meals = repo.state.meals.filter((m) => !hit(m)); repo.persist(); }
    return { cond: JSON.parse(repo.serialized()), added: 0, removed, skipped: 0, presetAdded: false };
  }
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (repo.state.meals.some((m) => m.date === d && m.slot === meal.slot && m.name === name)) { skipped++; continue; }
    list.push({ ...meal, date: d });
  }
  const added = list.length ? repo.importMeals(list) : 0; // 1つでもおかしければ何も入れない
  let presetAdded = false;
  if (preset && !repo.state.mealPresets.some((p) => p.name === name)) {
    const { slot, ...p } = meal;
    repo.savePreset(null, p);
    presetAdded = true;
  }
  return { cond: JSON.parse(repo.serialized()), added, removed: 0, skipped, presetAdded };
}

async function main(env = process.env) {
  const ev = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const input = parseInput(ev.inputs?.data);
  if (!input) { log(`::error::入力が正しくありません（JSON。日付は ${MEAL_AHEAD_DAYS}日先まで、slot は breakfast/lunch/dinner/snack）`); return 1; }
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
  let r;
  try { r = recordMeals(condStr, input); } catch (e) { log(`::error::記録できませんでした（${Object.keys(e.errors ?? {}).join(', ') || e.name}）`); return 1; }
  if (input.remove && !r.removed) { log('ok: 消すものはありません'); return 0; }
  if (!input.remove && !r.added && !r.presetAdded) { log(`ok: 入れるものはありません（すでに記録済み ${r.skipped}件）`); return 0; }
  const now = r.cond.meta.updatedAt;
  const fields = { condition: { stringValue: JSON.stringify(r.cond) }, conditionUpdatedAt: { stringValue: now } };
  const mask = ['condition', 'conditionUpdatedAt'];
  const w = await fetch(`${url}?${mask.map((m) => `updateMask.fieldPaths=${m}`).join('&')}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
  });
  if (!w.ok) throw new HttpError('firestore write', w.status);
  if (input.remove) { log(`ok: 食事を ${r.removed}件 消しました`); return 0; }
  log(`ok: 食事を ${r.added}件 記録しました${r.skipped ? `（記録済みで飛ばした ${r.skipped}件）` : ''}${r.presetAdded ? '・よく食べるメニューにも登録' : ''}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((c) => { process.exitCode = c; }).catch((e) => { log(`::error::${e instanceof HttpError ? e.message : e.name}`); process.exitCode = 1; });
}
