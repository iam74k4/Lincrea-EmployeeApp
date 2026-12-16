// 金券（L-Connec+）のサインインのあとの、本人の確かめ（src/vouchers/vouchersSource.ts の finishVouchersSignIn）:
// サインインを端末に残すのは、L-Connec+ の自分（/users/me）のメールアドレスが、EZCraft にログインしている人の勤怠（TiMS）の
// メールアドレスと同じときだけ。別の人なら取り消して（Cognito の revoke）断り、勤怠を読めなかったときも、確かめないまま残さない。
// 審査用のデモは、L-Connec+ にも EZCraft にも何も送らない。
// 通信（expo/fetch）・キーチェーン・勤怠の社員の読み込みは試験用の置き換え。中身は作り物（実際の社員・メールアドレスは使わない）。
import type { Session } from '../auth/login';
import { LCONNECT_API_URL, LCONNECT_AUTH_URL, LCONNECT_URL } from '../core/config';
import type { TimsPerson } from '../models/attendance';

type Init = { method?: string; headers?: Record<string, string>; body?: string; credentials?: string };
type Reply = { status: number; body?: unknown } | 'network';

const mockFetch = jest.fn();
const mockTimsPerson = jest.fn();
const mockKeychain = new Map<string, string>();
/** キーチェーンに書いた名前（書いた順。あとで消しても残る） */
const mockStored: string[] = [];

// モジュールの中の控え（メモリのトークン・覚えた自分）を毎回まっさらにするので、置き換えは外の関数に取り次ぐ形にする
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockStored.push(key);
    mockKeychain.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    mockKeychain.delete(key);
  },
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  getRandomBytes: (n: number) => new Uint8Array(n).fill(7),
  digestStringAsync: async () => 'ab+/cd==',
}));
jest.mock('../server/ezcraft/tims/common', () => ({
  ...jest.requireActual('../server/ezcraft/tims/common'),
  fetchTimsPerson: (...args: unknown[]) => mockTimsPerson(...args),
}));

// ---------------------------------------------------------------- 見本

const TOKEN = `${LCONNECT_AUTH_URL}/oauth2/token`;
const REVOKE = `${LCONNECT_AUTH_URL}/oauth2/revoke`;
const ME = `${LCONNECT_API_URL}/users/me`;

const TARO = 'bs000001';
const WRONG_ACCOUNT = 'EZCraft にログインしている人と別のアカウントで、L-Connec+ にサインインしました。ご自身の Microsoft アカウントでサインインしてください。';
const CHECK_FAILED = 'ご本人の確認ができませんでした。通信環境の良い場所で、もう一度サインインしてください。';

/** ログインしている人（テストごとに新しいもの。勤怠の社員は、セッションごとに覚えられる） */
const session = (username = TARO): Session => ({ username });

function timsPerson(email: string): TimsPerson {
  const assignment = { deptId: 'D10', deptName: '見本部', empClass: '一般', approver1: { empNo: 'bs000002', name: '見本 上司' }, approver2: { empNo: 'bs000003', name: '見本 部長' } };
  return {
    empNo: TARO,
    name: '見本 太郎',
    kana: 'ミホン タロウ',
    isValid: true,
    switchDate: null,
    before: assignment,
    after: assignment,
    isApprover: false,
    email,
    retireDate: null,
    useStartDate: null,
    isAdmin: false,
    dataAll: false,
  };
}

/** L-Connec+ の自分（/users/me の返事） */
const lconnectMe = (email: string) => ({ bs: TARO, name: '見本 太郎', dept: '見本部', email, dept_code: 'D10', position: '10', available_bank_account: '0', default_bank_account: '0' });

// ---------------------------------------------------------------- 通信の代わり

/** 送ったもの（順に） */
let sent: { url: string; init: Init; keptThen: string | null }[] = [];
/** 口ごとの返事（なければ 404） */
let replies: Record<string, Reply> = {};

const requests = () => sent.map((s) => `${s.init.method ?? 'GET'} ${s.url}`);
const formOf = (init: Init) => Object.fromEntries(new URLSearchParams(init.body ?? ''));
const kept = () => JSON.parse(mockKeychain.get('lconnect.account') ?? 'null') as { owner: string; refresh: string } | null;

/** モジュールを、まっさらに読み込む（金券の読み先・サインインのシートの頼み・通信の失敗の型） */
function fresh() {
  let source!: typeof import('../vouchers/vouchersSource');
  let sheet!: typeof import('../vouchers/vouchersSignIn');
  let http!: typeof import('../server/http');
  jest.isolateModules(() => {
    // まっさらな読み込みは require でしかできない（テストの中の import() は使えない）
    /* eslint-disable @typescript-eslint/no-require-imports */
    source = require('../vouchers/vouchersSource');
    sheet = require('../vouchers/vouchersSignIn');
    http = require('../server/http');
    /* eslint-enable @typescript-eslint/no-require-imports */
  });
  return { source, sheet, http };
}

/** Cognito の画面を開き、戻り先の URL（コードと、開いたときの state）を作る */
async function callbackUrl(source: ReturnType<typeof fresh>['source'], code = 'the-code'): Promise<string> {
  const state = new URL(await source.startVouchersSignIn()).searchParams.get('state');
  return `${LCONNECT_URL}/idpcallback?code=${code}&state=${state}`;
}

/** 最初の画面が読むもの（所有金券・判定待ちの件数・履歴）の返事を置く */
function serveHome() {
  replies[`${LCONNECT_API_URL}/money-ticket/balance`] = { status: 200, body: [{ amounts: 3000, expire: '2027-03-31' }] };
  replies[`${LCONNECT_API_URL}/money-ticket/approval/count?status=UNDECIDED`] = { status: 200, body: { count: 2 } };
  replies[`${LCONNECT_API_URL}/money-ticket/history`] = { status: 200, body: [] };
}

/** サインインのシートが頼まれるまで待つ */
async function untilSheet(sheet: ReturnType<typeof fresh>['sheet']) {
  for (let i = 0; i < 50 && !sheet.vouchersSignInRequested(); i++) await new Promise((resolve) => setImmediate(resolve));
  expect(sheet.vouchersSignInRequested()).toBe(true);
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {}); // 開発中だけの通信の記録（パスと状態）は出さない
  sent = [];
  mockKeychain.clear();
  mockStored.length = 0;
  mockTimsPerson.mockReset();
  mockTimsPerson.mockResolvedValue(timsPerson('taro@example.com'));
  replies = {
    [TOKEN]: { status: 200, body: { id_token: 'id-1', access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'Bearer' } },
    [ME]: { status: 200, body: lconnectMe('taro@example.com') },
    [REVOKE]: { status: 200, body: '' },
  };
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url: string, init: Init = {}) => {
    sent.push({ url, init, keptThen: mockKeychain.get('lconnect.account') ?? null });
    const r = replies[url] ?? { status: 404, body: {} };
    if (r === 'network') throw new TypeError('Network request failed');
    return { url, status: r.status, ok: r.status >= 200 && r.status < 300, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})) };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------- 本人のとき

describe('入ったのが、EZCraft にログインしている人のとき', () => {
  test('コードをトークンに替え、L-Connec+ の自分と勤怠のメールアドレスが同じなら、更新用のトークンを端末に残す', async () => {
    const { source } = fresh();
    const s = session();
    await source.finishVouchersSignIn(s, await callbackUrl(source));

    expect(requests()).toEqual([`POST ${TOKEN}`, `GET ${ME}`]);
    expect(formOf(sent[0].init)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: `${LCONNECT_URL}/idpcallback` });
    expect(sent[1].init.headers?.Authorization).toBe('id-1');
    expect(sent[1].init.credentials).toBe('omit');
    // 勤怠の社員は、ログインしている人の社員番号で引く
    expect(mockTimsPerson).toHaveBeenCalledTimes(1);
    expect(mockTimsPerson.mock.calls[0][0]).toBe(TARO);
    expect(kept()).toEqual({ owner: TARO, refresh: 'refresh-1' });
  });

  test('確かめが済むまでは、端末に残さない（自分を読むときには、まだキーチェーンにない）', async () => {
    const { source } = fresh();
    await source.finishVouchersSignIn(session(), await callbackUrl(source));
    expect(sent.map((s) => s.keptThen)).toEqual([null, null]);
    expect(kept()).not.toBeNull();
    expect(mockStored).toEqual(['lconnect.account']);
  });

  test('メールアドレスは、大文字と小文字・前後の空白の違いを同じとみなす', async () => {
    mockTimsPerson.mockResolvedValue(timsPerson('  Taro@Example.com '));
    replies[ME] = { status: 200, body: lconnectMe('TARO@example.COM') };
    const { source } = fresh();
    await source.finishVouchersSignIn(session(), await callbackUrl(source));
    expect(kept()).toEqual({ owner: TARO, refresh: 'refresh-1' });
    expect(requests()).not.toContain(`POST ${REVOKE}`);
  });

  test('残したあとの読み込みは、サインインのシートを出さず、確かめのときに読んだ自分を使う', async () => {
    serveHome();
    const { source, sheet } = fresh();
    const s = session();
    await source.finishVouchersSignIn(s, await callbackUrl(source));
    const home = await source.loadVoucherHome(s);
    expect(home).toEqual({ me: { id: TARO, name: '見本 太郎', dept: '見本部' }, lots: [{ expire: '2027-03-31', amount: 3000 }], pending: 2, history: [] });
    expect(sheet.vouchersSignInRequested()).toBe(false);
    expect(requests().filter((r) => r === `GET ${ME}`)).toHaveLength(1);
    expect(requests()).not.toContain(`POST ${REVOKE}`);
  });

  test('別の人のサインインが端末に残っていたら、読む前に取り消す。シートでサインインして本人と確かめてから、読み直す', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'bs000009', refresh: 'refresh-of-other' }));
    serveHome();
    const { source, sheet } = fresh();
    const s = session();

    const loading = source.loadVoucherHome(s);
    await untilSheet(sheet);
    // 別の人のトークンでは、L-Connec+ を一度も読まない（取り消すだけ）
    expect(requests()).toEqual([`POST ${REVOKE}`]);
    expect(formOf(sent[0].init)).toMatchObject({ token: 'refresh-of-other' });
    expect(kept()).toBeNull();

    await source.finishVouchersSignIn(s, await callbackUrl(source));
    sheet.settleVouchersSignIn('ok');
    const home = await loading;
    expect(home.me.id).toBe(TARO);
    expect(home.lots).toEqual([{ expire: '2027-03-31', amount: 3000 }]);
    expect(kept()).toEqual({ owner: TARO, refresh: 'refresh-1' });
    // サインインのあとの読み込みは、どれも新しい ID トークンで
    const api = sent.filter((x) => x.url.startsWith(LCONNECT_API_URL));
    expect(api.length).toBeGreaterThanOrEqual(4);
    expect(api.every((x) => x.init.headers?.Authorization === 'id-1')).toBe(true);
  });
});

// ---------------------------------------------------------------- 別の人のとき

describe('入ったのが、別の人のとき', () => {
  beforeEach(() => {
    replies[ME] = { status: 200, body: lconnectMe('hanako@example.com') };
  });

  test('サインインを取り消して（Cognito の revoke）、端末に残さず、別のアカウントだと伝える', async () => {
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow(WRONG_ACCOUNT);

    expect(requests()).toEqual([`POST ${TOKEN}`, `GET ${ME}`, `POST ${REVOKE}`]);
    expect(formOf(sent[2].init)).toMatchObject({ token: 'refresh-1' });
    expect(sent[2].init.credentials).toBe('omit');
    expect(kept()).toBeNull();
    // 途中でも、端末には一度も置いていない（置いてから消したのでもない）
    expect(mockStored).toEqual([]);
  });

  test('そのあとの読み込みは、別の人のトークンでは読まない（サインインのシートを頼み、閉じたら「サインインが必要」）', async () => {
    const { source, sheet, http } = fresh();
    const s = session();
    await expect(source.finishVouchersSignIn(s, await callbackUrl(source))).rejects.toThrow(WRONG_ACCOUNT);
    const before = sent.length;

    const loading = source.loadVoucherHome(s);
    const outcome = loading.then(
      () => null,
      (e: unknown) => e,
    );
    await untilSheet(sheet);
    sheet.settleVouchersSignIn('cancel');
    const error = await outcome;
    expect(error).toBeInstanceOf(http.SignInDeclinedError);
    expect((error as Error).message).toBe(source.VOUCHERS_SIGN_IN_NEEDED);
    // L-Connec+ の API には、何も送っていない（トークンがないので、送る前に止まる）
    expect(sent.slice(before).filter((x) => x.url.startsWith(LCONNECT_API_URL))).toEqual([]);
  });

  test('取り消しの通信ができなくても、端末には残さず、別のアカウントだと伝える', async () => {
    replies[REVOKE] = 'network';
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow(WRONG_ACCOUNT);
    expect(kept()).toBeNull();
  });

  test('同じ人の前のサインインが端末に残っていても、別の人で入り直したら、端末には何も残さない', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: TARO, refresh: 'refresh-old' }));
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow(WRONG_ACCOUNT);
    expect(kept()).toBeNull();
    expect(formOf(sent.at(-1)!.init)).toMatchObject({ token: 'refresh-1' });
  });
});

// ---------------------------------------------------------------- 確かめられないとき

describe('本人かを確かめられないとき', () => {
  test('勤怠の社員を読めなかったら（通信）、確かめないまま残さず、取り消して断る', async () => {
    const { source, http } = fresh();
    mockTimsPerson.mockRejectedValue(new http.NetworkError());
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow(CHECK_FAILED);
    expect(requests()).toContain(`POST ${REVOKE}`);
    expect(formOf(sent.find((x) => x.url === REVOKE)!.init)).toMatchObject({ token: 'refresh-1' });
    expect(kept()).toBeNull();
    expect(mockStored).toEqual([]);
  });

  test('勤怠の社員を読めなかったら（EZCraft のログインが切れた）、同じく残さない', async () => {
    const { source, http } = fresh();
    mockTimsPerson.mockRejectedValue(new http.SessionExpiredError());
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow(CHECK_FAILED);
    expect(requests()).toContain(`POST ${REVOKE}`);
    expect(kept()).toBeNull();
    expect(mockStored).toEqual([]);
  });

  test('L-Connec+ の自分を読めなかったら、残さず、取り消して断る', async () => {
    replies[ME] = { status: 500, body: { message: 'Internal Server Error' } };
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow('L-Connec+ で処理できませんでした');
    expect(requests()).toContain(`POST ${REVOKE}`);
    expect(kept()).toBeNull();
    expect(mockStored).toEqual([]);
  });

  test('L-Connec+ の自分に社員番号がなければ（作りが変わった）、残さず、取り消して断る', async () => {
    replies[ME] = { status: 200, body: { name: '見本 太郎', email: 'taro@example.com' } };
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow('L-Connec+ の応答を処理できませんでした');
    expect(requests()).toContain(`POST ${REVOKE}`);
    expect(kept()).toBeNull();
  });

  test('コードをトークンに替えられなければ、勤怠も L-Connec+ の自分も読まず、何も残さない', async () => {
    replies[TOKEN] = { status: 400, body: { error: 'invalid_grant' } };
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(session(), await callbackUrl(source))).rejects.toThrow('サインインできませんでした');
    expect(requests()).toEqual([`POST ${TOKEN}`]);
    expect(mockTimsPerson).not.toHaveBeenCalled();
    expect(kept()).toBeNull();
  });

  test('開いたサインインのものでない戻り先（state が違う・コードがない）は、何も送らずに断る', async () => {
    const { source } = fresh();
    await source.startVouchersSignIn();
    await expect(source.finishVouchersSignIn(session(), `${LCONNECT_URL}/idpcallback?code=x&state=other`)).rejects.toThrow('サインインできませんでした');
    const url = await callbackUrl(source);
    await expect(source.finishVouchersSignIn(session(), url.replace('code=the-code&', ''))).rejects.toThrow('サインインできませんでした');
    expect(sent).toEqual([]);
    expect(kept()).toBeNull();
  });
});

// ---------------------------------------------------------------- 比べるメールアドレスがないとき（決まり）

describe('どちらかのメールアドレスがないとき（比べられない。このシートで本人が Microsoft にサインインしたものとして使う）', () => {
  test('勤怠の社員の表にいない人は、比べずに残す', async () => {
    mockTimsPerson.mockResolvedValue(null);
    replies[ME] = { status: 200, body: lconnectMe('hanako@example.com') };
    const { source } = fresh();
    await source.finishVouchersSignIn(session(), await callbackUrl(source));
    expect(kept()).toEqual({ owner: TARO, refresh: 'refresh-1' });
  });

  test('勤怠のメールアドレスが空の人は、比べずに残す', async () => {
    mockTimsPerson.mockResolvedValue(timsPerson('  '));
    replies[ME] = { status: 200, body: lconnectMe('hanako@example.com') };
    const { source } = fresh();
    await source.finishVouchersSignIn(session(), await callbackUrl(source));
    expect(kept()).toEqual({ owner: TARO, refresh: 'refresh-1' });
  });

  test('L-Connec+ の自分にメールアドレスがなければ、比べずに残す', async () => {
    replies[ME] = { status: 200, body: lconnectMe('') };
    const { source } = fresh();
    await source.finishVouchersSignIn(session(), await callbackUrl(source));
    expect(kept()).toEqual({ owner: TARO, refresh: 'refresh-1' });
  });
});

// ---------------------------------------------------------------- 審査用のデモ

describe('審査用のデモ', () => {
  const demo = (): Session => ({ username: 'demo', demo: true });

  test('サインインを終える口が呼ばれても、L-Connec+ にも EZCraft にも何も送らず、端末にも触れない', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'bs000009', refresh: 'refresh-of-other' }));
    const { source } = fresh();
    await expect(source.finishVouchersSignIn(demo(), `${LCONNECT_URL}/idpcallback?code=x&state=y`)).rejects.toThrow('審査用のデモでは、L-Connec+ にサインインしません。');
    expect(sent).toEqual([]);
    expect(mockTimsPerson).not.toHaveBeenCalled();
    // 端末に残っていた別の人のサインインも、デモでは取り消しにいかない（何も送らない）
    expect(kept()).toEqual({ owner: 'bs000009', refresh: 'refresh-of-other' });
  });

  test('読み込みは見本を返し、サインインのシートも頼まない', async () => {
    const { source, sheet } = fresh();
    const home = await source.loadVoucherHome(demo());
    expect(home.lots.length).toBeGreaterThan(0);
    expect(source.usesSampleVouchers(demo())).toBe(true);
    expect(sheet.vouchersSignInRequested()).toBe(false);
    expect(sent).toEqual([]);
    expect(mockTimsPerson).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- サインインの画面に渡すメールアドレス

describe('サインインの画面に渡す会社のメールアドレス（expectedEmail）', () => {
  test('勤怠のメールアドレス（小文字・前後の空白なし）', async () => {
    mockTimsPerson.mockResolvedValue(timsPerson(' Taro@Example.com '));
    const { source } = fresh();
    expect(await source.expectedEmail(session())).toBe('taro@example.com');
  });

  test('勤怠にいない・読めないときは空（Microsoft の画面で入れてもらう。投げない）', async () => {
    const { source, http } = fresh();
    mockTimsPerson.mockResolvedValue(null);
    expect(await source.expectedEmail(session())).toBe('');
    mockTimsPerson.mockRejectedValue(new http.NetworkError());
    expect(await source.expectedEmail(session())).toBe('');
  });
});
