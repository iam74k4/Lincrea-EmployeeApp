// CoCoToru（会議室予約）の API を、アプリから直に呼ぶ。WebView は、Microsoft の画面でサインインするときだけに使う。
//
// ログインのしかた（2026-12-12 に確かめた）:
//   - API は COCOTORU_URL/api/... の JSON。返事は { status: 'success', data } か { status: 'error', error_code, error_msg, error_detail }。
//     CSRF はなく、クッキーのセッション（PHPSESSID）だけで通る。ログインしていないと 401（error_code 4001）。
//   - セッションは CoCoToru の /login/request/ から始まる SAML（シングルサインオンは COCOTORU_SSO_URL、本人の確かめは Microsoft）。
//     CoCoToru から始める。SSO や Microsoft から始めると、SSO が戻り先を知らずに止まる。
//   - SSO で「ログイン情報を保存する」を付けると、SSO に印（ttk_sso_user_key。30 日、使うたびに値が替わり、期限が延びる）が残る。
//     印があれば、/login/request/ のリダイレクトをたどるだけで入り直せる（Microsoft の画面は出ない）。なければ SSO のログイン画面に着く。
//   - 印は使うたびに替わるので、入り直しは 1 つずつ順にする（同時に 2 つ走らせると、片方が古い印を使う）。
// クッキーは端末の通信のもの（iOS は HTTPCookieStorage.shared、Android は WebView と同じ CookieManager）。
// リダイレクトは 1 回ずつ自分でたどる（follow）。iOS の expo/fetch は、最初の URL のクッキーを Cookie ヘッダーに入れたまま
// 別のホストへのリダイレクトにも送る。CoCoToru と SSO はどちらもクッキーの名前が PHPSESSID なので、SSO が CoCoToru の番号を
// 自分のセッションとして使ってしまい、ユーザー名を送ると「ログインリクエストの情報がありません」で断られる（2026-12-12 にシミュレーターで確かめた）。
// サインインの WebView は sharedCookiesEnabled で同じクッキーを使う。iOS でも、WebView が受け取ったクッキーは
// react-native-webview がアプリの通信へ写す（WKHTTPCookieStore の変化を見て HTTPCookieStorage.shared に入れる）。
// ただし、変化を見て写すのは遅れて非同期に行われ、シートが WebView を外すと間に合わない（SSO の印がアプリに届かず、
// CoCoToru のセッションが切れるたびに Microsoft のサインインに戻っていた。2026-12-13 にシミュレーターで確かめた）。
// そこで patches/react-native-webview+14.0.1.patch で、画面を読み終えたと知らせる前に WebView のクッキーをすべて写す。
// 写すのは足したものだけで、消したものは写らない。WebView は開くたびに新しい保存域を使う（cacheEnabled={false}）が、
// iOS は開くときにアプリの通信のクッキーをすべて写して始まり、Android はアプリとクッキーを共有する。
// ログアウトでは、CoCoToru・SSO・Microsoft の返事がそのクッキーを消し、そのあとアプリが端末のクッキーをすべて消す
// （src/rooms/roomsSource.ts の forgetRooms・roomsBeforeLogin、src/platform/cookies.ts）。
//
// 端末を別の人が使うときに、前の人のまま読んだり書いたりしないように:
//   - ログアウトは、入り直しの入口が SSO のログイン画面に着き（印が消えた）、CoCoToru のセッションも切れたことまで確かめる（logout が true）。
//   - サインインのあとに、CoCoToru の「自分」が、サインインに使ったメールアドレスの人かを比べる（finishSignIn）。比べられなければ通さない。
// リダイレクトをたどる先は、CoCoToru・SSO・Microsoft だけ（ほかへ送られたら止める）。
//
// 社員の一覧（users/get_list）は、メールアドレスや IC カードの番号まで返すので呼ばない。
// 自分の情報（users/get_me）は、ID と部門の ID のほかは持たない（メールアドレスは、サインインのあとに比べるだけ）。
// ログに中身（予約・名前・クッキー）は出さない。
import { COCOTORU_SSO_URL, COCOTORU_URL, MICROSOFT_LOGIN_URL } from '../../core/config';
import { pathOf, serverFetch, textWithin } from '../http';

/** CoCoToru にサインインしていない（SSO の印がない・切れた）。画面はサインインのシートを出す */
export class SignInRequiredError extends Error {
  constructor(message = 'CoCoToru にサインインしてください。') {
    super(message);
  }
}

/**
 * CoCoToru が「できない」と返した。message は画面の文（書き込みを断ったときは、CoCoToru の画面と同じく、その理由の文）。
 * detail は CoCoToru の返事の文のまま（画面にもログにも出さない）
 */
export class CoCoToruError extends Error {
  constructor(
    message = 'CoCoToru で処理できませんでした。しばらくしてから再度お試しください。',
    readonly detail = '',
  ) {
    super(message);
  }
}

/** 返事が思った形でなかった（CoCoToru の作りが変わった など） */
export class CoCoToruShapeError extends Error {
  constructor() {
    super('CoCoToru の応答を処理できませんでした。アプリを最新版に更新してから、再度お試しください。');
  }
}

/** サインインした人が、サインインに使ったメールアドレスの人と違った。signedOut は、その人の CoCoToru からログアウトできたか */
export class WrongAccountError extends Error {
  constructor(readonly signedOut: boolean) {
    super('入力したメールアドレスと、サインインしたアカウントが一致しません。メールアドレスを確認して、再度サインインしてください。');
  }
}

type Options = { signal?: AbortSignal };

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** リダイレクトをたどった結果、CoCoToru の画面に着いたか（SSO のログイン画面や、CoCoToru のログインの途中ではなく） */
export function landedOnCoCoToru(url: string): boolean {
  return hostOf(url) === hostOf(COCOTORU_URL) && !pathOf(url).startsWith('/login');
}

/** アプリがたどってよい先（CoCoToru・SSO・Microsoft のサインイン）。https だけ */
function isOurPage(url: string): boolean {
  return url.startsWith('https://') && [COCOTORU_URL, COCOTORU_SSO_URL, MICROSOFT_LOGIN_URL].some((base) => hostOf(url) === hostOf(base));
}

/**
 * Microsoft のサインインの画面のホスト（Entra ID・シームレス SSO・Microsoft アカウント・多要素認証の登録・パスワードのリセット）。
 * microsoft.com・live.com 全体は入れない（サインインでない画面を、URL の見えないシートで開かないように）
 */
const MICROSOFT_SIGN_IN_HOSTS = new Set([
  'login.microsoftonline.com',
  'login.microsoft.com',
  'login.windows.net',
  'device.login.microsoftonline.com',
  'autologon.microsoftazuread-sso.com',
  'login.live.com',
  'account.live.com',
  'mysignins.microsoft.com',
  'passwordreset.microsoftonline.com',
  'account.activedirectory.windowsazure.com',
]);

/** サインインの画面の中に埋め込まれる枠（iframe）のホスト: Microsoft のサインインの仕組みのもの */
const MICROSOFT_FRAME_HOSTS = /(^|\.)(microsoftonline\.com|microsoft\.com|live\.com|microsoftazuread-sso\.com|windowsazure\.com|windows\.net|msauth\.net|msftauth\.net)$/;

/**
 * サインインの WebView が開いてよい画面か（CoCoToru・SSO・Microsoft のサインインの画面。https だけ）。
 * ほかの画面（規約などのリンク）は WebView では開かない（URL の見えないシートで、別のサイトを本物のサインインと見分けられないので）
 */
export function isSignInPage(url: string): boolean {
  return url.startsWith('https://') && (isOurPage(url) || MICROSOFT_SIGN_IN_HOSTS.has(hostOf(url)));
}

/**
 * サインインの画面が中に埋め込む枠（iframe）を読んでよいか: サインインの画面と同じ先か、Microsoft のサインインの仕組みの先（https）。
 * ページが自分で作る空の枠（about:blank・about:srcdoc）もよい。ほかの先は読まない
 */
export function isSignInFrame(url: string): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  return isSignInPage(url) || (url.startsWith('https://') && MICROSOFT_FRAME_HOSTS.test(hostOf(url)));
}

// ---- リダイレクト ----

/** たどるリダイレクトの数の上限（CoCoToru → SSO → CoCoToru で 4〜5 回） */
const MAX_HOPS = 10;

type Init = { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal };

const CONNECT_FAILED = 'CoCoToru に接続できませんでした。しばらくしてから再度お試しください。';

/**
 * リダイレクトを 1 回ずつたどり、着いた URL と返事を返す。1 回ずつ送るので、行き先ごとに、その行き先のクッキーだけが付く。
 * 行き先から先は GET で送る（CoCoToru と SSO のリダイレクトは、どれも 302 で次の画面へ送るもの）。
 * CoCoToru・SSO・Microsoft のほかへは送らない（送られたら CoCoToruError）
 */
async function follow(url: string, init: Init = {}, timeoutMs?: number): Promise<{ url: string; res: Awaited<ReturnType<typeof serverFetch>> }> {
  let current = url;
  let request: Init = init;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const res = await serverFetch(current, { ...request, credentials: 'include', redirect: 'manual' }, timeoutMs);
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) return { url: current, res };
    current = new URL(location, current).toString();
    if (!isOurPage(current)) throw new CoCoToruError(CONNECT_FAILED);
    request = { signal: init.signal };
  }
  throw new CoCoToruError(CONNECT_FAILED);
}

// ---- 入り直し ----

let reentry: Promise<void> | null = null;

/**
 * SSO の印で入り直す（Microsoft の画面なし）。印がない・切れていたら SignInRequiredError。
 * 同時に呼ばれたら 1 つにまとめる（印は使うたびに替わるので、2 つ同時に使わない）
 */
export function signInAgain(): Promise<void> {
  reentry ??= (async () => {
    try {
      const { url } = await follow(`${COCOTORU_URL}/login/request/`);
      if (!landedOnCoCoToru(url)) throw new SignInRequiredError();
    } finally {
      reentry = null;
    }
  })();
  return reentry;
}

/** ログインが切れていた（もう一度送る） */
const EXPIRED = Symbol('expired');

/** 送って、ログインが切れていたら一度だけ入り直して送り直す。入り直しても切れていたら SignInRequiredError */
async function withReentry<T>(send: () => Promise<T | typeof EXPIRED>): Promise<T> {
  const first = await send();
  if (first !== EXPIRED) return first;
  await signInAgain();
  const second = await send();
  if (second === EXPIRED) throw new SignInRequiredError();
  return second;
}

// ---- API ----

/** 返事の本文から data を取り出す（失敗の返事は CoCoToruError） */
export function dataOf<T>(text: string): T {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new CoCoToruShapeError();
  }
  if (!body || typeof body !== 'object') throw new CoCoToruShapeError();
  const reply = body as { status?: unknown; data?: unknown; error_msg?: unknown; error_detail?: unknown };
  if (reply.status === 'success') return reply.data as T;
  if (reply.status === 'error') throw new CoCoToruError(undefined, [reply.error_msg, reply.error_detail].filter((s) => typeof s === 'string' && s).join(' '));
  throw new CoCoToruShapeError();
}

/**
 * API の返事が、ログインが切れていたものか（401）。リダイレクト（3xx）も切れていた扱いにする: API はたどらない
 * （iOS の expo/fetch は、たどった先にも最初の URL のクッキーを送るので、CoCoToru のセッションをほかへ渡さない）
 */
function isExpired(status: number): boolean {
  return status === 401 || (status >= 300 && status < 400);
}

/** API を読む（GET /api/<path>）。ログインが切れていたら、一度だけ入り直して読み直す */
export function getJson<T>(path: string, options: Options = {}): Promise<T> {
  return withReentry(async () => {
    const res = await serverFetch(`${COCOTORU_URL}/api/${path}`, { credentials: 'include', redirect: 'manual', headers: { Accept: 'application/json' }, signal: options.signal });
    if (isExpired(res.status)) return EXPIRED;
    return dataOf<T>(await textWithin(res));
  });
}

/**
 * API へ書く（POST /api/<path> に JSON、または DELETE）。ログインが切れていたら（401。書かれていない）、一度だけ入り直して送り直す。
 * CoCoToru が断ったら（重なり・期間の外など）、CoCoToru の画面と同じく、その理由（error_detail）を画面の文にする
 */
export function sendJson<T>(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return withReentry(async () => {
    const res = await serverFetch(`${COCOTORU_URL}/api/${path}`, {
      method,
      credentials: 'include',
      redirect: 'manual',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (isExpired(res.status)) return EXPIRED;
    const text = await textWithin(res);
    try {
      return dataOf<T>(text);
    } catch (e) {
      if (e instanceof CoCoToruError) throw new CoCoToruError(refusalOf(text) ?? e.message, e.detail);
      throw e;
    }
  });
}

/** 断った理由の文の長さの上限（画面に出すので、長すぎる文は切る） */
const MAX_REFUSAL = 200;

/** 書き込みを断った理由（CoCoToru の画面が出す文）。重なりは、アプリのほかの画面と同じ文にする。理由がなければ null */
export function refusalOf(text: string): string | null {
  let detail: unknown;
  try {
    detail = (JSON.parse(text) as { error_detail?: unknown }).error_detail;
  } catch {
    return null;
  }
  if (typeof detail !== 'string' || !detail.trim()) return null;
  if (detail.includes('既に他の予定')) return '指定の時間には既に予約があります。';
  const trimmed = detail.trim();
  return trimmed.length > MAX_REFUSAL ? `${trimmed.slice(0, MAX_REFUSAL)}…` : trimmed;
}

/** CoCoToru の画面（HTML）を読む。予約の決まり（設定）は、画面の HTML にしかない */
export function getPage(path: string, options: Options = {}): Promise<string> {
  return withReentry(async () => {
    const { url, res } = await follow(`${COCOTORU_URL}${path}`, { signal: options.signal });
    if (!landedOnCoCoToru(url)) return EXPIRED;
    if (!res.ok) throw new CoCoToruError();
    return textWithin(res);
  });
}

// ---- 自分 ----

/** CoCoToru の自分: ID（自分の予約か）と部門の ID（同じ部門の予約を変えられる会議室で、変えられるか） */
export type Me = { id: number; sections: number[] };

type RawMe = { id?: unknown; email?: unknown; public_id?: unknown; section?: unknown };

function meOf(d: RawMe | null): Me {
  if (typeof d?.id !== 'number') throw new CoCoToruShapeError();
  const sections = Array.isArray(d.section) ? d.section.flatMap((s: { id?: unknown } | null) => (typeof s?.id === 'number' ? [s.id] : [])) : [];
  return { id: d.id, sections };
}

let me: Promise<Me> | null = null;

/**
 * 自分（サインインしているあいだ覚える）。画面どうしで 1 つの問い合わせを分け合うので、呼んだ画面の中断（signal）は渡さない
 * （先に頼んだ画面が閉じても、あとから待っている画面の読み込みまで止まらないように）
 */
export function myself(): Promise<Me> {
  if (!me) {
    const asked = getJson<RawMe | null>('users/get_me').then(meOf);
    me = asked;
    asked.catch(() => {
      if (me === asked) me = null;
    });
  }
  return me;
}

/** 自分の CoCoToru の ID */
export async function myUserId(): Promise<number> {
  return (await myself()).id;
}

/**
 * サインインした人が、サインインに使ったメールアドレス（SSO のユーザー名）の人か。CoCoToru の email・public_id と、大文字小文字を区別せずに比べる。
 * 'unknown' は比べられない（CoCoToru がどちらも返さない＝作りが変わった、使ったメールアドレスが空）。通さない
 */
export function accountMatch(d: RawMe | null, userId: string): 'same' | 'other' | 'unknown' {
  const want = userId.trim().toLowerCase();
  const ids = [d?.email, d?.public_id].flatMap((v) => (typeof v === 'string' && v.trim() ? [v.trim().toLowerCase()] : []));
  if (!want || ids.length === 0) return 'unknown';
  return ids.includes(want) ? 'same' : 'other';
}

// ---- サインイン ----

export type SignInStart =
  /** SSO の印がまだ効いていて、そのまま入れた */
  | { kind: 'signedIn' }
  /** Microsoft の画面で本人を確かめる（url を WebView で開く） */
  | { kind: 'microsoft'; url: string };

/**
 * サインインを始める: SSO の段（ユーザー名）まではアプリで進め、Microsoft の画面の URL を返す。
 * 「ログイン情報を保存する」を付けて送るので、次からは Microsoft の画面なしで入り直せる（30 日、使うたびに延びる）
 */
export async function startSignIn(userId: string): Promise<SignInStart> {
  // CoCoToru から始める（SSO が戻り先を覚える）。印が効いていれば、ここで入れる
  try {
    await signInAgain();
    forgetMe();
    return { kind: 'signedIn' };
  } catch (e) {
    if (!(e instanceof SignInRequiredError)) throw e;
  }
  // SSO のシングルサインオンの画面（/login/saml/）の送り方と同じ（ページの JS は、欄をそのまま JSON にして送る）
  const res = await serverFetch(`${COCOTORU_SSO_URL}/api/login/saml_request/`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ user_id: userId, is_save_login: '1' }),
  });
  const text = await textWithin(res);
  if (!res.ok) throw new CoCoToruError(signInMessageOf(text));
  return { kind: 'microsoft', url: await microsoftUrl(userId) };
}

/** Microsoft のサインインの URL か（https の login.microsoftonline.com） */
function isMicrosoftUrl(url: string): boolean {
  return url.startsWith('https://') && hostOf(url) === hostOf(MICROSOFT_LOGIN_URL);
}

/**
 * SSO の Microsoft への入口（/login/saml_request/）を開き、Microsoft の画面の URL を受け取る。
 * メールアドレスを login_hint に付け、Microsoft の画面でユーザー名を入れ直さなくてよいようにする
 * （Entra ID は SAML の要求に本人を書けないので、入口の URL に login_hint を付ける。Microsoft の SAML の説明にある方法）。
 * Microsoft へのリダイレクトでなければ（作りが変わった）、SSO の入口のまま WebView で開く（ほかのサイトは開かない）
 */
async function microsoftUrl(userId: string): Promise<string> {
  const entry = `${COCOTORU_SSO_URL}/login/saml_request/`;
  const res = await serverFetch(entry, { credentials: 'include', redirect: 'manual' });
  const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
  if (!location) return entry;
  const url = new URL(location, entry).toString();
  return isMicrosoftUrl(url) ? withLoginHint(url, userId) : entry;
}

/** Microsoft のサインインの URL に、ユーザー名の見込み（login_hint）を付ける。Microsoft でない・メールアドレスでないなら、そのまま */
export function withLoginHint(url: string, userId: string): string {
  if (!/^https:\/\/login\.microsoftonline\.com\//.test(url) || !userId.includes('@') || /[?&]login_hint=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}login_hint=${encodeURIComponent(userId)}`;
}

/** SSO が断ったときの文（ページと同じ場合分け。3002: そのユーザーはシングルサインオンできない、3007: SSO の受付が切れた） */
export function signInMessageOf(text: string): string {
  let code: unknown = null;
  try {
    code = (JSON.parse(text) as { error_code?: unknown }).error_code;
  } catch {
    // 形が違うときは、ふつうの文にする
  }
  if (code === 3002) return 'このメールアドレスではサインインできません。メールアドレスを確認してください。';
  if (code === 3007) return 'サインインの有効期限が切れました。再度お試しください。';
  return 'サインインできませんでした。しばらくしてから再度お試しください。';
}

/**
 * サインインを終えたら（WebView が CoCoToru の画面に着いた・印でそのまま入れた）呼ぶ: アプリの通信で CoCoToru に入れるか、
 * 入ったのが userId（サインインに使ったメールアドレス）の人かを確かめる。違う人なら、その人の CoCoToru からログアウトして WrongAccountError。
 * recheck: 入れなかったとき、少し待って確かめ直す（WebView のクッキーがアプリの通信へ写るのを待つ。済んでいないサインインを後で確かめるときは要らない）
 */
export async function finishSignIn(userId: string, options: { recheck?: boolean } = {}): Promise<void> {
  forgetMe();
  const ask = () => getJson<RawMe | null>('users/get_me');
  let d: RawMe | null;
  try {
    d = await ask();
  } catch (e) {
    if (!(e instanceof SignInRequiredError) || options.recheck === false) throw e;
    // WebView が受け取ったクッキーをアプリの通信へ写すのは、少し遅れることがある。少し待って、一度だけ確かめ直す
    await new Promise((resolve) => setTimeout(resolve, 1000));
    d = await ask();
  }
  const found = meOf(d);
  const match = accountMatch(d, userId);
  if (match === 'other') throw new WrongAccountError(await logout());
  if (match === 'unknown') {
    // 本人か確かめられないまま使わない（ログアウトして、作りが変わったことを知らせる）
    await logout();
    throw new CoCoToruShapeError();
  }
  me = Promise.resolve(found);
}

function forgetMe(): void {
  me = null;
}

/**
 * CoCoToru からログアウトする（SSO の印も消える）。入り直しの入口が SSO のログイン画面に着き（もう入れない）、
 * CoCoToru のセッションも切れた（自分の情報を読めない）ことまで確かめて true。
 * つながらない・まだ入れる・まだ読めるなら false（呼んだ側は、ログアウトが済んでいないものとして扱う）。
 * 済んだら、Microsoft からもログアウトする（アプリの中のサインインの記録。次に別の人がサインインするとき、前の人のまま通らないように）
 */
export async function logout(): Promise<boolean> {
  forgetMe();
  try {
    await follow(`${COCOTORU_URL}/login/logout/`, {}, 5_000);
    await signInAgain();
    return false; // まだ入れた（印が消えていない）
  } catch (e) {
    if (!(e instanceof SignInRequiredError)) return false;
  }
  try {
    await getJson<unknown>('users/get_me');
    return false; // CoCoToru のセッションが残っている
  } catch (e) {
    if (!(e instanceof SignInRequiredError)) return false;
  }
  try {
    await follow(`${MICROSOFT_LOGIN_URL}/common/oauth2/v2.0/logout`, {}, 5_000);
  } catch {
    // Microsoft のログアウトは、できなくても止めない（サインインのあとに、本人かを確かめる）
  }
  return true;
}
