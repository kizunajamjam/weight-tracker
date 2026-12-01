// Firestore（REST）への最小限のアクセス。GitHub Actions の同期スクリプトで共通に使う。
// 外部パッケージは使わない（Node 20 以降の fetch と crypto のみ）。
// users/{uid} の指定したフィールドだけを更新し、アプリの他のデータ（records・condition など）には触れない。

import { createSign } from 'node:crypto';

const TIMEOUT_MS = 30000;
// テストで差し替えられるよう、URL は呼び出し時に環境変数から読む
const googleTokenUrl = () => process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const firestoreBase = () => process.env.FIRESTORE_BASE_URL || 'https://firestore.googleapis.com';

export class HttpError extends Error {
  constructor(where, status) { super(`${where}: HTTP ${status}`); this.status = status; }
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** FIREBASE_SERVICE_ACCOUNT（JSON 文字列）を検証して返す。不正なら null */
export function parseServiceAccount(text) {
  try {
    const sa = JSON.parse(text);
    return sa && sa.client_email && sa.private_key && sa.project_id ? sa : null;
  } catch { return null; }
}

/** サービスアカウントの鍵で Google のアクセストークンを得る（JWT を自前で署名） */
export async function googleAccessToken(sa) {
  const url = googleTokenUrl();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: url, iat: now, exp: now + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError('google token', res.status);
  return (await res.json()).access_token;
}

function docUrl(projectId, uid) {
  return `${firestoreBase()}/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
}

/** users/{uid} の文字列フィールド（JSON）を読む。ドキュメントやフィールドがなければ null */
export async function readJsonField(token, projectId, uid, field) {
  const res = await fetch(`${docUrl(projectId, uid)}?mask.fieldPaths=${field}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError('firestore read', res.status);
  const s = (await res.json()).fields?.[field]?.stringValue;
  try { return s ? JSON.parse(s) : null; } catch { return null; }
}

/**
 * users/{uid} の指定フィールドだけを更新する（他のフィールドには触れない）。
 * @param {Record<string, string|null>} values 文字列は stringValue、null は nullValue として保存
 */
export async function writeFields(token, projectId, uid, values) {
  const fields = {};
  for (const [k, v] of Object.entries(values)) fields[k] = v == null ? { nullValue: null } : { stringValue: String(v) };
  const qs = Object.keys(values).map((m) => `updateMask.fieldPaths=${m}`).join('&');
  const res = await fetch(`${docUrl(projectId, uid)}?${qs}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError('firestore write', res.status);
}
