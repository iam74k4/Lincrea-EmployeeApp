// L-Connec+ の領収書の置き場（S3）を読み書きする。Web 版（Amplify Storage）と同じ所・同じ名前の付け方にする。
//
// - 置き場は LCONNECT_RECEIPT_BUCKET の public/<名前>。名前は英数字 16 字＋拡張子（.jpg・.png・.pdf）。申請には名前だけを送る。
// - S3 を使う鍵は、Cognito の ID プールでもらう一時的な AWS の鍵（L-Connec+ にサインインした ID トークンを渡す。1 時間ほどで切れる）。
//   鍵はメモリにだけ置き、切れる少し前にもらい直す。
// - 置くときは、AWS の署名（SigV4）を付けて PUT する。見るときは、署名を URL に載せた 15 分だけ使える URL を作る
//   （画像は、その URL をそのまま表示する）。
// ログに鍵・署名・URL のクエリは出さない（src/server/http.ts はパスだけを出す）。
import * as Crypto from 'expo-crypto';

import { LCONNECT_IDENTITY_POOL_ID, LCONNECT_RECEIPT_BUCKET, LCONNECT_REGION, LCONNECT_USER_POOL_ID } from '../../core/config';
import { serverFetch, textWithin } from '../http';
import { idTokenForAws, jsonOf, LConnectError } from './client';

const HOST = `${LCONNECT_RECEIPT_BUCKET}.s3.${LCONNECT_REGION}.amazonaws.com`;
const IDENTITY_URL = `https://cognito-identity.${LCONNECT_REGION}.amazonaws.com/`;
const LOGIN_PROVIDER = `cognito-idp.${LCONNECT_REGION}.amazonaws.com/${LCONNECT_USER_POOL_ID}`;

/** バイト列（ArrayBuffer の上のもの。SHA-256 と通信の本文に渡せる） */
export type Bytes = Uint8Array<ArrayBuffer>;

/** 一時的な AWS の鍵 */
export type AwsKeys = { accessKeyId: string; secretKey: string; sessionToken?: string; expiresAt: number };

// ---- バイト列と SHA-256 ----

const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

function concat(a: Uint8Array, b: Uint8Array): Bytes {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data));
}

/** HMAC-SHA256（RFC 2104。expo-crypto にないので、SHA-256 から組む） */
export async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const block = new Uint8Array(64);
  block.set(key.length > 64 ? await sha256(key) : key);
  const inner = await sha256(concat(block.map((b) => b ^ 0x36), data));
  return sha256(concat(block.map((b) => b ^ 0x5c), inner));
}

/** URL の字の符号化（RFC 3986。encodeURIComponent が残す !'()* も符号にする。S3 の署名の決まり） */
export const uriEncode = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);

// ---- 署名（SigV4） ----

/** '20130524T000000Z' の形の日時と、その日付 */
export function amzDateOf(at: Date): { stamp: string; day: string } {
  const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { stamp, day: stamp.slice(0, 8) };
}

/** 署名する所（置き場の名前と地域）。試験では AWS の説明の例を使う */
export type Place = { host: string; region: string };
const BUCKET: Place = { host: HOST, region: LCONNECT_REGION };

/**
 * 署名（AWS の決まり。canonical は「正規化したリクエスト」）。
 * AWS の説明の例（examplebucket・test.txt）で確かめている（src/__tests__/lconnect-test.ts）
 */
async function signatureOf(keys: AwsKeys, region: string, at: Date, canonical: string): Promise<string> {
  const { stamp, day } = amzDateOf(at);
  const toSign = ['AWS4-HMAC-SHA256', stamp, `${day}/${region}/s3/aws4_request`, hex(await sha256(utf8(canonical)))].join('\n');
  let key = await hmac(utf8(`AWS4${keys.secretKey}`), utf8(day));
  for (const part of [region, 's3', 'aws4_request']) key = await hmac(key, utf8(part));
  return hex(await hmac(key, utf8(toSign)));
}

const credentialOf = (keys: AwsKeys, region: string, at: Date) => `${keys.accessKeyId}/${amzDateOf(at).day}/${region}/s3/aws4_request`;

/**
 * 見出しで署名するときの Authorization（headers は送る見出し。名前は小文字で、host も入れる）。
 * payloadHash は中身の SHA-256（16 進）か、中身を署名しない 'UNSIGNED-PAYLOAD'（S3 が受け付ける）
 */
export async function authorizationOf(keys: AwsKeys, method: string, path: string, headers: Record<string, string>, payloadHash: string, at: Date, region = LCONNECT_REGION): Promise<string> {
  const names = Object.keys(headers).sort();
  const signed = names.join(';');
  const canonical = [method, path, '', ...names.map((n) => `${n}:${headers[n].trim()}`), '', signed, payloadHash].join('\n');
  return `AWS4-HMAC-SHA256 Credential=${credentialOf(keys, region, at)},SignedHeaders=${signed},Signature=${await signatureOf(keys, region, at, canonical)}`;
}

/** 見るための URL（署名を URL に載せる。expires 秒だけ使える） */
export async function presignedUrl(keys: AwsKeys, path: string, at: Date, expires = 900, place: Place = BUCKET): Promise<string> {
  const query: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', credentialOf(keys, place.region, at)],
    ['X-Amz-Date', amzDateOf(at).stamp],
    ['X-Amz-Expires', String(expires)],
    ...(keys.sessionToken ? ([['X-Amz-Security-Token', keys.sessionToken]] as [string, string][]) : []),
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const qs = query
    .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
    .sort()
    .join('&');
  const canonical = ['GET', path, qs, `host:${place.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  return `https://${place.host}${path}?${qs}&X-Amz-Signature=${await signatureOf(keys, place.region, at, canonical)}`;
}

/** 置き場の中のパス（public/<名前>） */
const pathOf = (name: string) => `/public/${uriEncode(name)}`;

/** 置くときに送る見出し（Host は通信の仕組みが付けるので、署名にだけ入れる） */
async function putHeadersOf(keys: AwsKeys, path: string, mime: string, at: Date): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'content-type': mime,
    'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
    'x-amz-date': amzDateOf(at).stamp,
    ...(keys.sessionToken ? { 'x-amz-security-token': keys.sessionToken } : {}),
  };
  const authorization = await authorizationOf(keys, 'PUT', path, { ...headers, host: HOST }, 'UNSIGNED-PAYLOAD', at);
  return { ...headers, authorization };
}

// ---- 一時的な AWS の鍵 ----

let identityId: string | null = null;
let keys: AwsKeys | null = null;
/** もらっている途中の鍵（領収書のサムネイルが何枚もあるとき、同時に呼ばれても ID プールに頼むのは 1 回にする） */
let asking: Promise<AwsKeys> | null = null;
/** 鍵を忘れた回数（忘れる前に頼んだ返事は、覚えない） */
let generation = 0;

/** Cognito の ID プールに頼む（AWS の JSON の口。署名は要らない） */
async function askIdentity<T>(target: string, body: unknown): Promise<T> {
  const res = await serverFetch(IDENTITY_URL, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityService.${target}` },
    body: JSON.stringify(body),
  });
  const text = await textWithin(res);
  if (!res.ok) throw new LConnectError('領収書の置き場に接続できませんでした。しばらくしてから再度お試しください。', res.status);
  return jsonOf<T>(text);
}

/** 一時的な AWS の鍵（切れる 5 分前までは、もらったものを使う。もらっている途中なら、それを待つ） */
export function awsKeys(now: number): Promise<AwsKeys> {
  if (keys && keys.expiresAt - 5 * 60_000 > now) return Promise.resolve(keys);
  if (!asking) {
    const asked = askKeys(now, generation);
    asking = asked;
    const done = () => {
      if (asking === asked) asking = null;
    };
    asked.then(done, done);
  }
  return asking;
}

async function askKeys(now: number, asked: number): Promise<AwsKeys> {
  const logins = { [LOGIN_PROVIDER]: await idTokenForAws() };
  let id = identityId;
  if (!id) {
    const got = await askIdentity<{ IdentityId?: string }>('GetId', { IdentityPoolId: LCONNECT_IDENTITY_POOL_ID, Logins: logins });
    if (!got.IdentityId) throw new LConnectError();
    id = got.IdentityId;
    if (asked === generation) identityId = id;
  }
  const got = await askIdentity<{ Credentials?: { AccessKeyId?: string; SecretKey?: string; SessionToken?: string; Expiration?: number } }>('GetCredentialsForIdentity', {
    IdentityId: id,
    Logins: logins,
  });
  const c = got.Credentials;
  if (!c?.AccessKeyId || !c.SecretKey || !c.SessionToken) throw new LConnectError();
  // Expiration は 1970 年からの秒（AWS の JSON の決まり）
  const fresh: AwsKeys = { accessKeyId: c.AccessKeyId, secretKey: c.SecretKey, sessionToken: c.SessionToken, expiresAt: (c.Expiration ?? now / 1000 + 600) * 1000 };
  if (asked === generation) keys = fresh; // 途中で忘れた（サインインし直した・ログアウトした）なら、覚えない
  return fresh;
}

/** 鍵を忘れる（サインインし直した・ログアウトした） */
export function forgetAwsKeys(): void {
  generation += 1;
  identityId = null;
  keys = null;
  asking = null;
  urls.clear();
}

// ---- 置く・見る ----

const NAME_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const EXTENSION_OF: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'application/pdf': '.pdf' };

/** 置き場の名前（Web 版と同じく、英数字 16 字＋拡張子） */
export function receiptNameOf(random: Uint8Array, mime: string): string {
  return Array.from(random.slice(0, 16), (b) => NAME_CHARS[b % NAME_CHARS.length]).join('') + (EXTENSION_OF[mime] ?? '');
}

/** 領収書を置く（画像は JPEG か PNG、ほかに PDF）。置いた名前を返す（申請に、この名前を送る） */
export async function putReceipt(bytes: Bytes, mime: string): Promise<string> {
  if (!EXTENSION_OF[mime]) throw new Error('領収書は、JPEG・PNG の画像か PDF を添付してください。');
  const name = receiptNameOf(Crypto.getRandomBytes(16), mime);
  const path = pathOf(name);
  const now = new Date();
  const headers = await putHeadersOf(await awsKeys(now.getTime()), path, mime, now);
  const res = await serverFetch(`https://${HOST}${path}`, { method: 'PUT', credentials: 'omit', headers, body: bytes }, 60_000);
  await textWithin(res);
  if (!res.ok) throw new LConnectError('領収書を送れませんでした。しばらくしてから再度お試しください。', res.status);
  return name;
}

/** 作った URL の控え（置き場の名前 → URL と、使い回してよい時刻）。鍵を忘れるときに一緒に忘れる */
const urls = new Map<string, { url: string; until: number }>();
/** URL を使い回す長さ（URL は 15 分使える。画像を取りにいく時間を残す） */
const URL_REUSE_MS = 10 * 60_000;

/**
 * 領収書を見る URL（15 分だけ使える）。作ってから 10 分は同じ URL を返す: 署名は作るたびに変わるので、毎回作ると
 * 端末が画像を覚えていても別の画像として取り直す（一覧に戻るたび・読み直すたびに、元の大きさの写真を取り直す）
 */
export async function receiptUrl(name: string): Promise<string> {
  const now = new Date();
  const kept = urls.get(name);
  if (kept && kept.until > now.getTime()) return kept.url;
  const asked = generation;
  const k = await awsKeys(now.getTime());
  const url = await presignedUrl(k, pathOf(name), now);
  // URL は、署名に使った鍵が切れると使えなくなる。途中で鍵を忘れた（サインインし直した・ログアウトした）なら覚えない
  const until = Math.min(now.getTime() + URL_REUSE_MS, k.expiresAt - 2 * 60_000);
  if (asked === generation && until > now.getTime()) {
    if (urls.size >= 200) for (const [key, v] of urls) if (v.until <= now.getTime()) urls.delete(key);
    if (urls.size < 200) urls.set(name, { url, until });
  }
  return url;
}
