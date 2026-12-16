// L-Connec+（社内金券）の API を、アプリから直に呼ぶ。WebView は、Microsoft の画面でサインインするときだけに使う。
//
// サインインのしかた（2026-12-13 に Web 版の JS から読んだ）:
//   - L-Connec+ のサインインは AWS Cognito（ユーザープール）。Cognito の画面（LCONNECT_AUTH_URL）が、会社の Microsoft
//     （IdP「AzureAD-SAML」）へ送る。アプリは Web 版と同じクライアント（秘密の鍵はない）で、認可コード＋PKCE（S256）を使う。
//   - 戻り先は Web 版の /idpcallback だけが登録されているので、サインインの WebView がそこへ移る瞬間に止め（開かない）、
//     URL のコードを、アプリが自分でトークンに替える（Web 版のページはコードを受け取らない）。
//   - API（LCONNECT_API_URL）は、Authorization に ID トークンをそのまま付けた JSON（Web 版と同じ）。ID トークンは 1 時間で切れるので、
//     更新用のトークンで替える。更新用のトークンが切れていたら（Cognito の決まりの日数）、もう一度 Microsoft でサインインする。
//
// 端末に残すのは、更新用のトークンと、だれの（EZCraft のログインの人の）ものかだけ。キーチェーンの、この端末だけの所に置く
// （バックアップ・機種変更で移らない）。ID トークンはメモリだけ。サインインのあと、本人と確かめるまでは端末に残さない（keepSignIn）。
// 別の人のもの・ログアウトした人のものは、取り消して（Cognito の revoke）から消す。
// API へのリクエストにクッキーは付けない（L-Connec+ はトークンだけで確かめる）。
// ログに中身（トークン・名前・金額）は出さない。
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { LCONNECT_API_URL, LCONNECT_AUTH_URL, LCONNECT_CLIENT_ID, LCONNECT_IDP, LCONNECT_URL, SIGN_OUT_TIMEOUT_MS } from '../../core/config';
import { NetworkError, serverFetch, textWithin } from '../http';
import { hostOf, isMicrosoftSignInFrame, isMicrosoftSignInPage, withLoginHint } from '../microsoftSignIn';

/** L-Connec+ にサインインしていない（更新用のトークンがない・切れた）。画面はサインインのシートを出す */
export class LConnectSignInRequiredError extends Error {
  constructor(message = 'L-Connec+ にサインインしてください。') {
    super(message);
  }
}

/** L-Connec+ が「できない」と返した（status は HTTP の番号。0 はサインインの途中の失敗） */
export class LConnectError extends Error {
  constructor(
    message = 'L-Connec+ で処理できませんでした。しばらくしてから再度お試しください。',
    readonly status = 0,
  ) {
    super(message);
  }
}

/** 書き込みを送ったが、返事が来なかった（L-Connec+ が受け付けたか分からない）。同じ書き込みを、そのまま送り直さない */
export class LConnectUnsureError extends Error {
  constructor() {
    super('送信できたか確かめられませんでした。金券の画面を読み直して、反映されているか確かめてください。');
  }
}

/** 返事が思った形でなかった（L-Connec+ の作りが変わった など） */
export class LConnectShapeError extends Error {
  constructor() {
    super('L-Connec+ の応答を処理できませんでした。アプリを最新版に更新してから、再度お試しください。');
  }
}

type Options = { signal?: AbortSignal };

// ---- サインインの画面 ----

/** Cognito がサインインのあとに送る戻り先（Web 版のもの。WebView は開かずに止める） */
const CALLBACK = `${LCONNECT_URL}/idpcallback`;

/** 戻り先の URL か（サインインが済んだ・断られた。WebView は開かずに、ここで止める） */
export function isCallback(url: string): boolean {
  return url === CALLBACK || url.startsWith(`${CALLBACK}?`) || url.startsWith(`${CALLBACK}#`);
}

/**
 * サインインの WebView が開いてよい画面か（Cognito の画面と、Microsoft のサインインの画面。https だけ）。
 * ほかの画面（規約などのリンク）は WebView では開かない（URL の見えないシートで、別のサイトを本物のサインインと見分けられないので）
 */
export function isSignInPage(url: string): boolean {
  return (url.startsWith('https://') && hostOf(url) === hostOf(LCONNECT_AUTH_URL)) || isMicrosoftSignInPage(url);
}

/** サインインの画面が中に埋め込む枠（iframe）を読んでよいか（サインインの画面と同じ先か、Microsoft のサインインの仕組みの先） */
export function isSignInFrame(url: string): boolean {
  return isSignInPage(url) || isMicrosoftSignInFrame(url);
}

/**
 * Cognito が送る Microsoft のサインインの入口（SAML の要求を URL に載せた GET）に、会社のメールアドレスを login_hint で付ける
 * （Microsoft の画面でユーザー名を入れ直さずに済む）。付けるのは、この入口だけ。Microsoft の画面の中の移り先（パスワードを送る
 * /login など）は POST なので、URL を替えて開き直すと GET になり、Microsoft が受け付けない（AADSTS900561）。
 * 付けられない（入口でない・もう付いている・メールアドレスでない）なら、そのまま
 */
export function withEmailHint(url: string, email: string): string {
  if (!queryOf(url).SAMLRequest) return url;
  return withLoginHint(url, email);
}

/** URL の ? のあとの値（同じ名前は最初のもの） */
export function queryOf(url: string): Record<string, string> {
  const at = url.indexOf('?');
  if (at < 0) return {};
  const out: Record<string, string> = {};
  const decoded = (text: string): string | null => {
    try {
      return decodeURIComponent(text.replace(/\+/g, ' '));
    } catch {
      return null; // % の書き方が崩れている
    }
  };
  for (const part of url.slice(at + 1).split('#')[0].split('&')) {
    const eq = part.indexOf('=');
    // 名前が読めない組は飛ばす（WebView の移り先ごとに呼ぶので、投げない）
    const key = decoded(eq < 0 ? part : part.slice(0, eq));
    if (!key || key in out) continue;
    out[key] = decoded(eq < 0 ? '' : part.slice(eq + 1)) ?? '';
  }
  return out;
}

/** 値を、URL・フォームの形（a=1&b=2）にする */
export function formOf(values: Record<string, string | number>): string {
  return Object.entries(values)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** バイト列を base64url（= なし）にする（PKCE の合言葉） */
export function base64url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += BASE64URL[(n >> 18) & 63] + BASE64URL[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += BASE64URL[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += BASE64URL[n & 63];
  }
  return out;
}

/** サインインの途中（WebView を開いてから、戻り先に着くまで）の合言葉。アプリを閉じれば消える */
let pending: { verifier: string; state: string } | null = null;

/**
 * サインインを始める: Cognito の画面の URL（Microsoft へ送る）を返す。開くのは WebView。
 * 戻り先に着いたら finishSignIn に渡す
 */
export async function startSignIn(): Promise<string> {
  const verifier = base64url(Crypto.getRandomBytes(32));
  const state = base64url(Crypto.getRandomBytes(16));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  const challenge = digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  pending = { verifier, state };
  return `${LCONNECT_AUTH_URL}/oauth2/authorize?${formOf({
    identity_provider: LCONNECT_IDP,
    redirect_uri: CALLBACK,
    response_type: 'code',
    client_id: LCONNECT_CLIENT_ID,
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
}

const SIGN_IN_FAILED = 'サインインできませんでした。再度お試しください。';

/**
 * 戻り先の URL のコードをトークンに替える。owner は、だれの（EZCraft のログインの人の）サインインか。
 * トークンはメモリにだけ置く（本人と確かめたら keepSignIn で端末に残す）
 */
export async function finishSignIn(owner: string, url: string): Promise<void> {
  const q = queryOf(url);
  const started = pending;
  pending = null;
  if (!started || !q.code || q.state !== started.state) throw new LConnectError(SIGN_IN_FAILED);
  const res = await serverFetch(`${LCONNECT_AUTH_URL}/oauth2/token`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: formOf({ grant_type: 'authorization_code', client_id: LCONNECT_CLIENT_ID, code: q.code, redirect_uri: CALLBACK, code_verifier: started.verifier }),
  });
  const text = await textWithin(res);
  if (!res.ok) throw new LConnectError(SIGN_IN_FAILED);
  const tokens = tokensOf(text);
  if (!tokens.refresh) throw new LConnectShapeError();
  await dropAccount(); // 前の人の・前のサインインのものが残っていれば消す
  account = { owner, refresh: tokens.refresh, kept: false };
  idToken = { value: tokens.id, expiresAt: tokens.expiresAt };
}

/** サインインした人を本人と確かめたら呼ぶ: 更新用のトークンを、この端末に残す（次からサインインを省く） */
export async function keepSignIn(): Promise<void> {
  if (!account || account.kept) return;
  account.kept = true;
  await saveAccount(account);
}

// ---- トークン ----

type Account = { owner: string; refresh: string; kept: boolean };

/** だれの、どの更新用のトークンか（端末に残したもの、またはサインインしたばかりのもの） */
let account: Account | null = null;
/** API に付ける ID トークン（メモリだけ） */
let idToken: { value: string; expiresAt: number } | null = null;
let loading: Promise<void> | null = null;
let renewing: Promise<string> | null = null;

const STORE_KEY = 'lconnect.account';
// この端末だけ（バックアップや機種変更で、ほかの端末に移らない）。src/auth/cognitoStorage.ts と同じ
const STORE = { keychainService: 'myapp.lconnect', keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** 期限の少し前に替える（ミリ秒） */
const EARLY_MS = 60_000;

/** トークンの返事から、ID トークン・期限・更新用のトークン（更新のときは返らないことがある）を取り出す */
export function tokensOf(text: string, now = Date.now()): { id: string; expiresAt: number; refresh: string | null } {
  let body: { id_token?: unknown; expires_in?: unknown; refresh_token?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    throw new LConnectShapeError();
  }
  if (typeof body?.id_token !== 'string' || !body.id_token) throw new LConnectShapeError();
  const seconds = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
  return { id: body.id_token, expiresAt: now + seconds * 1000, refresh: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null };
}

function loadAccount(): Promise<void> {
  loading ??= (async () => {
    try {
      const text = await SecureStore.getItemAsync(STORE_KEY, STORE);
      const value: unknown = text ? JSON.parse(text) : null;
      const saved = value as { owner?: unknown; refresh?: unknown } | null;
      if (!account && typeof saved?.owner === 'string' && typeof saved.refresh === 'string' && saved.refresh) {
        account = { owner: saved.owner, refresh: saved.refresh, kept: true };
      }
    } catch {
      // 読めなければ、サインインしていないことにする（次に Microsoft でサインインする）
    }
  })();
  return loading;
}

async function saveAccount(a: Account | null): Promise<void> {
  try {
    if (a) await SecureStore.setItemAsync(STORE_KEY, JSON.stringify({ owner: a.owner, refresh: a.refresh }), STORE);
    else await SecureStore.deleteItemAsync(STORE_KEY, STORE);
  } catch {
    // 残せなくても止めない（次にアプリを開いたときに、もう一度サインインするだけ）
  }
}

/** 端末の L-Connec+ のサインインが、だれのものか（なければ null） */
export async function signedInOwner(): Promise<string | null> {
  await loadAccount();
  return account?.owner ?? null;
}

/** この人のサインインを使う。端末に残っているのが別の人のものなら、取り消して消す（その人のまま読まない） */
export async function bindAccount(owner: string): Promise<void> {
  await loadAccount();
  if (!account || account.owner === owner) return;
  // 取り消すのは、前の人のトークンだけ。いま進めているサインイン（開いた画面の state と verifier）は、この人のものなので残す
  // （サインインの締めくくりの頭でここを通る。消すと、正しく戻ってきたサインインが「できませんでした」で落ちる）
  const started = pending;
  await signOut();
  pending = started;
}

/** いま使える ID トークン（切れていれば、更新用のトークンで替える） */
async function currentIdToken(): Promise<string> {
  await loadAccount();
  if (idToken && idToken.expiresAt - EARLY_MS > Date.now()) return idToken.value;
  return renew();
}

/** 更新用のトークンで、新しい ID トークンをもらう。同時に呼ばれたら 1 つにまとめる。切れていたら（もう使えない）消して SignInRequired */
function renew(): Promise<string> {
  renewing ??= (async () => {
    try {
      const a = account;
      if (!a) throw new LConnectSignInRequiredError();
      const res = await serverFetch(`${LCONNECT_AUTH_URL}/oauth2/token`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: formOf({ grant_type: 'refresh_token', client_id: LCONNECT_CLIENT_ID, refresh_token: a.refresh }),
      });
      const text = await textWithin(res);
      if (res.status === 400 || res.status === 401) {
        // invalid_grant（切れた・取り消された）。もう使えないので消す
        if (account === a) await dropAccount();
        throw new LConnectSignInRequiredError();
      }
      if (!res.ok) throw new LConnectError(undefined, res.status);
      const tokens = tokensOf(text);
      if (account !== a) throw new LConnectSignInRequiredError(); // 替えているあいだにサインアウトした
      if (tokens.refresh && tokens.refresh !== a.refresh) {
        a.refresh = tokens.refresh;
        if (a.kept) await saveAccount(a);
      }
      idToken = { value: tokens.id, expiresAt: tokens.expiresAt };
      return tokens.id;
    } finally {
      renewing = null;
    }
  })();
  return renewing;
}

/** メモリと端末から、トークンを消す */
async function dropAccount(): Promise<void> {
  account = null;
  idToken = null;
  await saveAccount(null);
}

/**
 * L-Connec+ からサインアウトする: 更新用のトークンを取り消し（Cognito の revoke。できなくても止めない）、端末からも消す。
 * Cognito と Microsoft の画面のクッキーは、ログアウトのときにアプリが端末のクッキーごと消す（src/platform/cookies.ts）
 */
export async function signOut(): Promise<void> {
  await loadAccount();
  const a = account;
  pending = null;
  await dropAccount();
  if (!a) return;
  try {
    await serverFetch(
      `${LCONNECT_AUTH_URL}/oauth2/revoke`,
      {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formOf({ token: a.refresh, client_id: LCONNECT_CLIENT_ID }),
      },
      SIGN_OUT_TIMEOUT_MS,
    );
  } catch {
    // 取り消せなくても、端末からは消した（トークンは Cognito の決まりの日数で切れる）
  }
}

// ---- API ----

/** 返事の本文（JSON）を読む */
export function jsonOf<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new LConnectShapeError();
  }
}

/**
 * API を読む（GET LCONNECT_API_URL<path>）。ID トークンを付け、切れていたら（401）一度だけ替えて読み直す。
 * 404 は null（申請・受け渡しが見つからない）。ほかの失敗は LConnectError
 */
export async function getJson<T>(path: string, query: Record<string, string | number> = {}, options: Options = {}): Promise<T | null> {
  const qs = formOf(query);
  const url = `${LCONNECT_API_URL}${path}${qs ? `?${qs}` : ''}`;
  const send = (token: string) => serverFetch(url, { credentials: 'omit', headers: { Authorization: token, Accept: 'application/json' }, signal: options.signal });
  let res = await send(await currentIdToken());
  if (res.status === 401) {
    idToken = null;
    res = await send(await renew());
    if (res.status === 401) throw new LConnectSignInRequiredError();
  }
  const text = await textWithin(res);
  if (res.status === 404) return null;
  if (!res.ok) throw new LConnectError(undefined, res.status);
  return jsonOf<T>(text);
}

/** L-Connec+ が断ったときの文（Web 版も、返事の message をそのまま出す）。L-Connec+ の文がなければ null */
function refusalTextOf(text: string): string | null {
  try {
    const message = (JSON.parse(text) as { message?: unknown } | null)?.message;
    // Web 版と同じく L-Connec+ の文を見せる（日本語の文だけ。英語は API Gateway などの決まりの返事）
    if (typeof message === 'string' && /[\u3040-\u30ff\u4e00-\u9fff]/.test(message)) return message.trim();
  } catch {
    // 本文が JSON でない（API Gateway の決まりの返事など）
  }
  return null;
}

/**
 * API に書く（POST・PUT LCONNECT_API_URL<path>、本文は JSON）。ID トークンを付け、切れていたら（401）一度だけ替えて送り直す
 * （401 は API Gateway が手前で断ったもので、L-Connec+ はまだ何もしていない）。L-Connec+ が断ったときは、その文で投げる。
 * 書き込みを送り始めてから返事の頭が届くまでに通信が止まったとき（待ちきれない・切れた。アプリか API Gateway が）は、
 * 受け付けたか分からないので、送り直さずに LConnectUnsureError を投げる。サーバーの側の失敗（5xx）も、L-Connec+ の断りの文が
 * なければ同じ（途中まで書けているかもしれない）。トークンを替えるところで止まったときは、まだ何も送っていないので、
 * ふつうの通信の失敗のまま。受け付けた返事（2xx）は、本文が読めなくても書けている（null を返す）
 */
export async function sendJson<T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<T | null> {
  const url = `${LCONNECT_API_URL}${path}`;
  const payload = JSON.stringify(body);
  const send = async (token: string) => {
    try {
      return await serverFetch(url, { method, credentials: 'omit', headers: { Authorization: token, Accept: 'application/json', 'Content-Type': 'application/json' }, body: payload }, 30_000);
    } catch (e) {
      // 送ったあとで切れたのか、つながらなかったのかは見分けられない。お金が動くので、届いたかもしれないとして扱う
      if (e instanceof NetworkError) throw new LConnectUnsureError();
      throw e;
    }
  };
  let res = await send(await currentIdToken());
  if (res.status === 401) {
    idToken = null;
    res = await send(await renew());
    if (res.status === 401) throw new LConnectSignInRequiredError();
  }
  // 504 は API Gateway が L-Connec+ の返事を待ちきれなかったもので、L-Connec+ は受け付けたかもしれない
  if (res.status === 504) throw new LConnectUnsureError();
  let text: string | null;
  try {
    text = await textWithin(res);
  } catch {
    // 返事の頭（状態の番号）は届いた。本文は読めなくてよい
    text = null;
  }
  if (res.ok) {
    // 受け付けたなら書けている。本文が JSON でなくても（空・決まりの字）、失敗にしない（送り直すと二重になる）
    try {
      return text?.trim() ? (JSON.parse(text) as T) : null;
    } catch {
      return null;
    }
  }
  const refusal = text === null ? null : refusalTextOf(text);
  if (refusal) throw new LConnectError(refusal, res.status);
  // サーバーの側の失敗（500・502・503 …）で L-Connec+ の文がないときは、途中まで書けているかもしれない。「再度お試し」にしない
  if (res.status >= 500) throw new LConnectUnsureError();
  throw new LConnectError(undefined, res.status);
}

/** 一時的な AWS の鍵を ID プールでもらうための ID トークン（切れていれば替える。領収書の置き場を読み書きするとき） */
export function idTokenForAws(): Promise<string> {
  return currentIdToken();
}
