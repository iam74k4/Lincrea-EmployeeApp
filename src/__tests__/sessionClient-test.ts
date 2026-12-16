// ログインのセッションで内部の口を呼ぶ（src/server/ezcraft/session/）: ページと同じ形に包んで送り、返事を確かめて渡す。
// 端末の暗号の部品は、同じ計算を Node の crypto・zlib でする物に置き換える（サーバーの側の戻し方で、送った SQL に戻ることを確かめる）。
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as expoFetch } from 'expo/fetch';

import { CHUNK_LENGTH, pack } from '../server/ezcraft/session/pack';
import { CipherUnavailableError, getData, runScreenUrl, ServerError, ShapeError, TooManyRowsError } from '../server/ezcraft/session/client';
import { forgetPassphrasesForTest } from '../server/ezcraft/session/passphrase';
import { sql } from '../server/ezcraft/session/sql';
import { forgetCsrf, pageSeedOf, recallPageSeed, rememberCsrf } from '../server/ezcraft/serverRules';
import { SessionExpiredError } from '../server/http';
import { ezcraftCipher, type EzcraftCipher } from '../platform/ezcraftCipher';
import { unpack } from './support/nodeCipher';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// 端末の部品と同じ計算（modules/ezcraft-cipher の Swift・Kotlin と同じ手順）を、Node でする
jest.mock('../platform/ezcraftCipher', () => jest.requireActual('./support/nodeCipher').cipherModule());

const mockedFetch = expoFetch as jest.MockedFunction<typeof expoFetch>;
const cipher = ezcraftCipher as jest.Mocked<EzcraftCipher>;


const ON_TIMS = { screen: { app: 'L_Tims', form: 'frmLTiMSTop' } };

const MAIN = '<!DOCTYPE html><html lang="ja" _t="token-1" _ver="1.2.3" envlabel="本番&amp;A" logocolor="#fff"><body></body></html>';

type Reply = { url: string; status?: number; text?: string };
function reply({ url, status = 200, text = '' }: Reply) {
  return { url, status, ok: status >= 200 && status < 300, text: async () => text } as unknown as Awaited<ReturnType<typeof expoFetch>>;
}
const paths = () => mockedFetch.mock.calls.map(([url]) => new URL(String(url)).pathname);
const initOf = (i: number) => mockedFetch.mock.calls[i][1] ?? {};
const fieldsOf = (i: number) => new URLSearchParams(String(initOf(i).body));

/** 内部の口が rows を返す（/main/ は MAIN を返す） */
function serve(answer: (url: string, init: RequestInit | undefined) => Reply) {
  mockedFetch.mockImplementation(async (url, init) => {
    const u = String(url);
    if (u.endsWith('/main/')) return reply({ url: u, text: MAIN });
    return reply(answer(u, init as RequestInit | undefined));
  });
}
const ok = (data: unknown, meta: unknown = {}) => (url: string) => ({ url, text: JSON.stringify({ status: 'success', meta, data }) });

beforeEach(async () => {
  forgetCsrf();
  forgetPassphrasesForTest();
  await AsyncStorage.clear();
  mockedFetch.mockReset();
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('pageSeedOf（暗号の種を /main/ から読む）', () => {
  it('<html> の envlabel と _ver を読み、文字参照を戻す', () => {
    expect(pageSeedOf(MAIN)).toEqual({ envlabel: '本番&A', version: '1.2.3' });
  });

  it('どちらかがなければ null。<html> の外の同じ名前は読まない', () => {
    expect(pageSeedOf('<html _t="x" _ver="1"><body envlabel="y"></body></html>')).toBeNull();
    expect(pageSeedOf('no html')).toBeNull();
  });

  it('合言葉と一緒に覚え、一緒に忘れる', () => {
    rememberCsrf(MAIN);
    expect(recallPageSeed()).toEqual({ envlabel: '本番&A', version: '1.2.3' });
    forgetCsrf();
    expect(recallPageSeed()).toBeNull();
  });
});

describe('pack（ページの base64Encoder と同じ包み方）', () => {
  it('縮めて base64 にし、AES の OpenSSL の形で暗号にした物の JSON の配列。サーバーの戻し方で元に戻る', async () => {
    const text = "select * from s_holiday where note = '元日'";
    const body = await pack(text, cipher, 'pass-1');
    expect(unpack(body, 'pass-1')).toBe(text);
  });

  it('base64 が 1 MiB を超えたら、1 MiB ごとに切って、それぞれを暗号にする', async () => {
    cipher.deflateRawBase64.mockResolvedValueOnce('A'.repeat(CHUNK_LENGTH * 2 + 5));
    const body = JSON.parse(await pack('x', cipher, 'p')) as string[];
    expect(body).toHaveLength(3);
    expect(cipher.aesEncrypt.mock.calls.map(([chunk]) => chunk.length)).toEqual([CHUNK_LENGTH, CHUNK_LENGTH, 5]);
  });
});

describe('getData（読み取り）', () => {
  it('/main/ で合言葉と種を読み、ページと同じ欄とヘッダーで送る。2 回目からは /main/ を読まない', async () => {
    serve(ok([{ holiday_dt: '2026-01-01' }]));
    const query = sql`select holiday_dt from s_holiday order by holiday_dt`;
    const result = await getData(query, ON_TIMS);
    expect(result).toEqual({ rows: [{ holiday_dt: '2026-01-01' }], truncated: false });
    await getData(query, ON_TIMS);
    expect(paths()).toEqual(['/main/', '/procedure/BigData/getData/', '/procedure/BigData/getData/']);

    const init = initOf(1);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-Token': 'token-1',
      // どの実行画面の読み取りかを、ページと同じく Referer で言う（ないとサーバーは 500 を返す）
      Referer: 'https://lincrea-all.ezcraft.com/runapp/L_Tims/frmLTiMSTop/',
    });
    const fields = fieldsOf(1);
    expect([...fields.keys()]).toEqual(['transId', 'base64[target]', 'base64[stringify]', 'authAccess', 'kei']);
    expect(fields.get('transId')).toBe('0');
    expect(fields.get('base64[target]')).toBe('kei');
    expect(fields.get('base64[stringify]')).toBe('false');
    // 実行画面のページと同じ決まった定数（AUTH_ACCESS.ALL_ROLE）
    expect(fields.get('authAccess')).toBe('00');
    expect(fields.has('sql')).toBe(false);

    // 合言葉は PBKDF2(envlabel, _ver)。サーバーの側で戻すと、送った SQL になる
    expect(cipher.pbkdf2Sha256).toHaveBeenCalledWith('本番&A', '1.2.3', 250_000, 32);
    const passphrase = await cipher.pbkdf2Sha256.mock.results[0].value;
    expect(unpack(fields.get('kei') ?? '', passphrase)).toBe(query.text);
    // 同じ種なら、合言葉は作り直さない
    expect(cipher.pbkdf2Sha256).toHaveBeenCalledTimes(1);
  });

  it('作った合言葉は端末に覚え、次の起動でも作り直さない（種が変わったら作り直す）', async () => {
    serve(ok([]));
    await getData(sql`select 1`, ON_TIMS);
    forgetPassphrasesForTest(); // 起動し直した
    await getData(sql`select 1`, ON_TIMS);
    expect(cipher.pbkdf2Sha256).toHaveBeenCalledTimes(1);

    forgetPassphrasesForTest();
    forgetCsrf();
    rememberCsrf(MAIN.replace('_ver="1.2.3"', '_ver="1.2.4"'));
    await getData(sql`select 1`, ON_TIMS);
    expect(cipher.pbkdf2Sha256).toHaveBeenCalledTimes(2);
  });

  it('覚えていた合言葉が断られたら（403）、/main/ を読み直して一度だけやり直す', async () => {
    rememberCsrf(MAIN.replace('token-1', 'old'));
    serve((url, init) => {
      const token = (init?.headers as Record<string, string>)['X-CSRF-Token'];
      return token === 'token-1' ? ok([{ a: 1 }])(url) : { url, status: 403 };
    });
    expect((await getData(sql`select 1`, ON_TIMS)).rows).toHaveLength(1);
    expect(paths()).toEqual(['/procedure/BigData/getData/', '/main/', '/procedure/BigData/getData/']);
  });

  it('読んだばかりの合言葉で断られたら、やり直さない', async () => {
    serve((url) => ({ url, status: 403 }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(ServerError);
    expect(paths()).toEqual(['/main/', '/procedure/BigData/getData/']);
  });

  it('ログインが切れていたら（401・ログイン画面に戻された）SessionExpiredError', async () => {
    serve((url) => ({ url, status: 401 }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(SessionExpiredError);

    forgetCsrf();
    mockedFetch.mockImplementation(async () => reply({ url: 'https://example.invalid/login/', text: '<html></html>' }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(SessionExpiredError);
  });

  it('サーバーが失敗を返したら ServerError（サーバーの文は detail にだけ入れ、画面の文にはしない）', async () => {
    serve((url) => ({ url, text: JSON.stringify({ status: 'error', error: { errMsg: "You have an error in your SQL syntax near 'x'" } }) }));
    const error = await getData(sql`select 1`, ON_TIMS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerError);
    expect((error as ServerError).detail).toContain('SQL syntax');
    expect((error as ServerError).message).not.toContain('SQL');
  });

  it('返事が思った形でなければ ShapeError', async () => {
    serve((url) => ({ url, text: '<html>not json</html>' }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(ShapeError);
    serve((url) => ({ url, text: JSON.stringify({ status: 'success', data: 'x' }) }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(ShapeError);
    serve((url) => ({ url, text: JSON.stringify({ status: 'success', data: [1, 2] }) }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(ShapeError);
  });

  it('/main/ に合言葉か種がなければ ShapeError（サーバーの作りが変わった）', async () => {
    mockedFetch.mockImplementation(async (url) => reply({ url: String(url), text: '<html _t="t"></html>' }));
    await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(ShapeError);
  });

  it('ログに SQL も返事のデータも出さない', async () => {
    serve(ok([{ secret_value: '秘密' }]));
    await getData(sql`select ${'検索の言葉'}`, ON_TIMS);
    const logged = (console.log as jest.Mock).mock.calls.flat().join('\n');
    expect(logged).not.toContain('検索の言葉');
    expect(logged).not.toContain('秘密');
    expect(logged).not.toContain('select');
  });
});

describe('getData（サーバーの上限で切られたとき）', () => {
  it('ふつうは止める（一部の行で数えたり書いたりしない）', async () => {
    serve(ok([{ holiday_dt: '2026-01-01' }], { hasNext: true }));
    await expect(getData(sql`select holiday_dt from s_holiday`, ON_TIMS)).rejects.toBeInstanceOf(TooManyRowsError);
  });

  it('allowPartial なら、読めた分を返す（一覧・検索）', async () => {
    serve(ok([{ holiday_dt: '2026-01-01' }], { hasNext: true }));
    await expect(getData(sql`select holiday_dt from s_holiday`, { ...ON_TIMS, allowPartial: true })).resolves.toEqual({ rows: [{ holiday_dt: '2026-01-01' }], truncated: true });
  });
});

describe('runScreenUrl（読み取りをする実行画面の URL）', () => {
  it('/runapp/<アプリ>/<画面>/ にする。ID に英数字と _ 以外があれば投げる（URL を組み替えさせない）', () => {
    expect(runScreenUrl({ app: 'L_Tims', form: 'frmLTiMSTop' })).toBe('https://lincrea-all.ezcraft.com/runapp/L_Tims/frmLTiMSTop/');
    expect(() => runScreenUrl({ app: '../main', form: 'x' })).toThrow();
    expect(() => runScreenUrl({ app: 'L_Tims', form: 'a/b' })).toThrow();
    expect(() => runScreenUrl({ app: '', form: 'x' })).toThrow();
  });
});

describe('暗号の部品がない端末（Expo Go など）', () => {
  it('CipherUnavailableError（通信はしない）', async () => {
    const mocked = jest.requireMock<{ ezcraftCipher: EzcraftCipher | null }>('../platform/ezcraftCipher');
    const saved = mocked.ezcraftCipher;
    mocked.ezcraftCipher = null;
    try {
      await expect(getData(sql`select 1`, ON_TIMS)).rejects.toBeInstanceOf(CipherUnavailableError);
      expect(mockedFetch).not.toHaveBeenCalled();
    } finally {
      mocked.ezcraftCipher = saved;
    }
  });
});
