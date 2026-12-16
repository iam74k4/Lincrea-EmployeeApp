// App Store Connect API を呼ぶ（.github/testflight/ のスクリプトで使う。Node の組み込みだけ。よそのライブラリを鍵のそばで動かさない）。
//   ASC_KEY_ID・ASC_ISSUER_ID・ASC_KEY_PATH（AuthKey.p8 の場所）を入れておく
import { Buffer } from 'node:buffer';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const API = 'https://api.appstoreconnect.apple.com/v1';

/** App Store Connect API の鍵（JWT。10 分だけ使える） */
function token() {
  const now = Math.floor(Date.now() / 1000);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ alg: 'ES256', kid: process.env.ASC_KEY_ID, typ: 'JWT' })}.${part({
    iss: process.env.ASC_ISSUER_ID,
    iat: now,
    exp: now + 10 * 60,
    aud: 'appstoreconnect-v1',
  })}`;
  const key = createPrivateKey(readFileSync(process.env.ASC_KEY_PATH));
  const signature = sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  return `${body}.${signature.toString('base64url')}`;
}

// 長く待つスクリプトもあるので、鍵は 8 分ごとに作り直す
let current = null;
function auth() {
  if (!current || Date.now() > current.until) current = { value: token(), until: Date.now() + 8 * 60 * 1000 };
  return current.value;
}

/** 1 回呼ぶ。path は /apps… か、前の答えの links.next（https://…）。断られたら、状態の番号（status）の付いた Error を投げる */
export async function api(method, path, body) {
  const url = path.startsWith('https://') ? path : `${API}${path}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${auth()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const error = new Error(`${method} ${url.replace(API, '')}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    error.status = res.status;
    throw error;
  }
  return res.status === 204 ? null : res.json();
}

/** 一覧を最後のページまで読む（data と included を 1 つにまとめる） */
export async function all(path) {
  const data = [];
  const included = [];
  let next = path;
  while (next) {
    const page = await api('GET', next);
    data.push(...page.data);
    included.push(...(page.included ?? []));
    next = page.links?.next;
  }
  return { data, included };
}
