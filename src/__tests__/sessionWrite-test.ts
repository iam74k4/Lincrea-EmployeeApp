// 内部の口で DB に書く（src/server/ezcraft/session/write.ts）: ページの Db.getTable(...).insert などと同じ欄を、同じ形に包んで送る。
// 端末の暗号の部品は、同じ計算を Node の crypto・zlib でする物に置き換える（サーバーの側の戻し方で、送った中身に戻ることを確かめる）。
import { createDecipheriv, createHash } from 'crypto';
import { inflateRawSync } from 'zlib';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as expoFetch } from 'expo/fetch';

import { forgetPassphrasesForTest } from '../server/ezcraft/session/passphrase';
import { sql } from '../server/ezcraft/session/sql';
import { forgetTables, inTransaction, WriteUnknownError } from '../server/ezcraft/session/write';
import { forgetCsrf } from '../server/ezcraft/serverRules';
import { NetworkError } from '../server/http';
import { ezcraftCipher, type EzcraftCipher } from '../platform/ezcraftCipher';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// 端末の部品と同じ計算（modules/ezcraft-cipher の Swift・Kotlin と同じ手順）を、Node でする
jest.mock('../platform/ezcraftCipher', () => {
  const crypto = jest.requireActual<typeof import('crypto')>('crypto');
  const zlib = jest.requireActual<typeof import('zlib')>('zlib');
  const evp = (password: Buffer, salt: Buffer) => {
    let derived = Buffer.alloc(0);
    let block = Buffer.alloc(0);
    while (derived.length < 48) {
      block = crypto.createHash('md5').update(Buffer.concat([block, password, salt])).digest();
      derived = Buffer.concat([derived, block]);
    }
    return { key: derived.subarray(0, 32), iv: derived.subarray(32, 48) };
  };
  return {
    ezcraftCipher: {
      pbkdf2Sha256: jest.fn(async (password: string, salt: string, iterations: number, keyBytes: number) =>
        crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(salt, 'utf8'), Math.min(iterations, 1000), keyBytes, 'sha256').toString('base64'),
      ),
      deflateRawBase64: jest.fn(async (text: string) => zlib.deflateRawSync(Buffer.from(text, 'utf8')).toString('base64')),
      aesEncrypt: jest.fn(async (plaintext: string, passphrase: string) => {
        const salt = crypto.randomBytes(8);
        const { key, iv } = evp(Buffer.from(passphrase, 'utf8'), salt);
        const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
        const sealed = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
        return Buffer.concat([Buffer.from('Salted__'), salt, sealed]).toString('base64');
      }),
    },
  };
});

const mockedFetch = expoFetch as jest.MockedFunction<typeof expoFetch>;
const cipher = ezcraftCipher as jest.Mocked<EzcraftCipher>;

/** サーバーの側の戻し方（CryptoJS.AES.decrypt と zlib.inflateRawSync と同じ） */
function unpack(body: string, passphrase: string): string {
  const chunks = JSON.parse(body) as string[];
  const base64 = chunks
    .map((chunk) => {
      const raw = Buffer.from(chunk, 'base64');
      expect(raw.subarray(0, 8).toString()).toBe('Salted__');
      const salt = raw.subarray(8, 16);
      let derived = Buffer.alloc(0);
      let block = Buffer.alloc(0);
      while (derived.length < 48) {
        block = createHash('md5').update(Buffer.concat([block, Buffer.from(passphrase, 'utf8'), salt])).digest();
        derived = Buffer.concat([derived, block]);
      }
      const decipher = createDecipheriv('aes-256-cbc', derived.subarray(0, 32), derived.subarray(32, 48));
      return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
    })
    .join('');
  return inflateRawSync(Buffer.from(base64, 'base64')).toString('utf8');
}

const SCREEN = { app: 'L_Tims', form: 'frmAttendanceDtl' };
const MAIN = '<!DOCTYPE html><html lang="ja" _t="token-1" _ver="1.2.3" envlabel="本番" logocolor="#fff"><body></body></html>';

type Reply = { url: string; status?: number; text?: string };
function reply({ url, status = 200, text = '' }: Reply) {
  return { url, status, ok: status >= 200 && status < 300, text: async () => text } as unknown as Awaited<ReturnType<typeof expoFetch>>;
}
const calls = () => mockedFetch.mock.calls.map(([url, init]) => ({ url: new URL(String(url)), init: (init ?? {}) as RequestInit }));
const paths = () => calls().map((c) => c.url.pathname);
const fieldsOf = (path: string, nth = 0) => {
  const c = calls().filter((x) => x.url.pathname === path)[nth];
  return c.init.method === 'GET' ? c.url.searchParams : new URLSearchParams(String(c.init.body));
};
let passphrase = '';
const opened = (fields: URLSearchParams, name: string) => unpack(fields.get(name) ?? '', passphrase);

const COLUMNS = [
  { tbl_no: 7, col_id: 'work_dt', col_tp: 'item', pk: 1 },
  { tbl_no: 7, col_id: 'emp_no', col_tp: 'item', pk: 1 },
  { tbl_no: 7, col_id: 'work_tm', col_tp: 'item', pk: 0 },
];

/** サーバーの代わり。fail に書いた口は失敗を返す */
function serve(fail: Partial<Record<string, Reply['status'] | 'network'>> = {}) {
  mockedFetch.mockImplementation(async (url) => {
    const u = new URL(String(url));
    const f = fail[u.pathname];
    if (f === 'network') throw new NetworkError();
    if (typeof f === 'number') return reply({ url: u.href, status: f });
    if (u.pathname === '/main/') return reply({ url: u.href, text: MAIN });
    if (u.pathname === '/tblCmn/execSql/') {
      const sqlText = unpack(new URLSearchParams(String((mockedFetch.mock.calls.at(-1)?.[1] as RequestInit).body)).get('kei') ?? '', passphrase);
      if (sqlText === 'select #ezc_user_info') return reply({ url: u.href, text: JSON.stringify({ id: 'USR1', organization_id: 'ORG-1', last_name: 'x' }) });
      if (sqlText.startsWith('select * from ez_table')) return reply({ url: u.href, text: JSON.stringify([{ tbl_no: 7, tbl_tp: 'Table', tbl_id: 't_attendance' }]) });
      if (sqlText.startsWith('select * from ez_column')) return reply({ url: u.href, text: JSON.stringify(COLUMNS) });
      return reply({ url: u.href, text: '[]' });
    }
    if (u.pathname === '/procedure/BigData/beginTrans/') return reply({ url: u.href, text: JSON.stringify({ status: 'success', meta: { transID: '42' }, data: [] }) });
    return reply({ url: u.href, text: JSON.stringify({ status: 'success', meta: { affectedRows: 1 }, data: [] }) });
  });
}

beforeEach(async () => {
  forgetCsrf();
  forgetPassphrasesForTest();
  forgetTables();
  await AsyncStorage.clear();
  mockedFetch.mockReset();
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  cipher.pbkdf2Sha256.mockImplementation(async () => {
    passphrase = 'pass-for-test';
    return passphrase;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('inTransaction（ページの beginTrans → 書く → commit と同じ）', () => {
  it('人と表の定義を execSql で読み、beginTrans・insert・commit をページと同じ欄で送る', async () => {
    serve();
    const result = await inTransaction(SCREEN, ['t_attendance'], (w) =>
      w.insert('t_attendance', [{ work_dt: '2026/12/09', emp_no: 'E1', work_tm: 480, not_a_column: 'x' }]),
    );
    expect(result.affectedRows).toBe(1);
    expect(paths()).toEqual([
      '/main/',
      '/tblCmn/execSql/',
      '/tblCmn/execSql/',
      '/tblCmn/execSql/',
      '/procedure/BigData/beginTrans/',
      '/procedure/BigData/insert/',
      '/procedure/BigData/commit/',
    ]);
    // 表の定義は、ページの getTable と同じ物（人と組織の ID・列の定義）
    expect(opened(fieldsOf('/tblCmn/execSql/', 1), 'kei')).toBe("select * from ez_table where org_id = 'ORG-1' and tbl_id = 't_attendance' and is_deleted = false");
    const insert = fieldsOf('/procedure/BigData/insert/');
    expect(JSON.parse(insert.get('tbl_obj') ?? '')).toEqual({ tblId: 't_attendance', tblTp: 'Table', tblNo: 7, orgId: 'ORG-1', usrId: 'USR1', colDef: COLUMNS, _ezc_pageId: -1 });
    // 表の列だけに絞って、包んで送る
    expect(JSON.parse(opened(insert, 'ins_data'))).toEqual([{ work_dt: '2026/12/09', emp_no: 'E1', work_tm: 480 }]);
    expect(insert.get('isTryAutoNum')).toBe('false');
    expect(insert.get('transId')).toBe('42');
    expect(insert.get('base64[target]')).toBe('ins_data');
    expect(insert.get('authAccess')).toBe('00');
    expect(fieldsOf('/procedure/BigData/commit/').get('transId')).toBe('42');
    // どの実行画面からの書き込みかを Referer で言う
    const headers = calls().find((c) => c.url.pathname === '/procedure/BigData/insert/')?.init.headers as Record<string, string>;
    expect(headers.Referer).toBe('https://lincrea-all.ezcraft.com/runapp/L_Tims/frmAttendanceDtl/');
  });

  it('update は行を包み、where はそのまま。delete は where を包み、del_data は空。delIns は物理削除してから入れる', async () => {
    serve();
    await inTransaction(SCREEN, ['t_attendance'], async (w) => {
      await w.update('t_attendance', { work_tm: 300 }, sql`where work_dt = ${'2026/12/09'}`);
      await w.deleteWhere('t_attendance', sql`emp_no = ${'E1'}`);
      await w.delIns('t_attendance', sql`work_dt = ${'2026/12/10'}`, [{ work_dt: '2026/12/10', emp_no: 'E1' }]);
    });
    const update = fieldsOf('/procedure/BigData/update/');
    expect(JSON.parse(opened(update, 'upd_data'))).toEqual([{ work_tm: 300 }]);
    expect(update.get('whe')).toBe("work_dt = '2026/12/09'");
    expect(update.get('base64[target]')).toBe('upd_data');

    const del = fieldsOf('/procedure/BigData/delete/', 0);
    expect(del.get('del_data')).toBe('[]');
    expect(opened(del, 'whe')).toBe("emp_no = 'E1'");
    expect(del.get('isDestroy')).toBe('false');
    expect(del.get('base64[target]')).toBe('whe');

    expect(fieldsOf('/procedure/BigData/delete/', 1).get('isDestroy')).toBe('true');
    expect(paths().slice(-4)).toEqual(['/procedure/BigData/delete/', '/procedure/BigData/delete/', '/procedure/BigData/insert/', '/procedure/BigData/commit/']);
  });

  it('途中で失敗したら rollBack して投げ直す（commit しない）', async () => {
    serve({ '/procedure/BigData/update/': 500 });
    await expect(inTransaction(SCREEN, ['t_attendance'], (w) => w.update('t_attendance', { work_tm: 1 }, sql`emp_no = ${'E1'}`))).rejects.toThrow();
    expect(paths()).toContain('/procedure/BigData/rollBack/');
    expect(paths()).not.toContain('/procedure/BigData/commit/');
    expect(fieldsOf('/procedure/BigData/rollBack/').get('transId')).toBe('42');
  });

  it('commit のあとで通信が切れたら、送り直さず WriteUnknownError', async () => {
    serve({ '/procedure/BigData/commit/': 'network' });
    await expect(inTransaction(SCREEN, ['t_attendance'], (w) => w.insert('t_attendance', [{ emp_no: 'E1' }]))).rejects.toBeInstanceOf(WriteUnknownError);
    expect(paths().filter((p) => p.endsWith('/insert/'))).toHaveLength(1);
  });

  it('commit がサーバーの側の失敗（500）で返っても、書けたかは分からないので WriteUnknownError（「再度お試し」にしない）', async () => {
    serve({ '/procedure/BigData/commit/': 500 });
    await expect(inTransaction(SCREEN, ['t_attendance'], (w) => w.insert('t_attendance', [{ emp_no: 'E1' }]))).rejects.toBeInstanceOf(WriteUnknownError);
    expect(paths().filter((p) => p.endsWith('/commit/'))).toHaveLength(1);
  });

  it('条件のない update・delete は送らない（全部の行を書き換えない）', async () => {
    serve();
    await expect(inTransaction(SCREEN, [], (w) => w.deleteWhere('t_attendance', sql`  where  `))).rejects.toThrow('条件がありません');
    await expect(inTransaction(SCREEN, [], (w) => w.update('t_attendance', { work_tm: 1 }, sql``))).rejects.toThrow('条件がありません');
    expect(paths()).not.toContain('/procedure/BigData/delete/');
    expect(paths()).not.toContain('/procedure/BigData/update/');
  });

  it('表の定義は覚えて使い回し、forgetTables で捨てる', async () => {
    serve();
    await inTransaction(SCREEN, ['t_attendance'], (w) => w.insert('t_attendance', [{ emp_no: 'E1' }]));
    await inTransaction(SCREEN, ['t_attendance'], (w) => w.insert('t_attendance', [{ emp_no: 'E1' }]));
    expect(paths().filter((p) => p === '/tblCmn/execSql/')).toHaveLength(3);
    forgetTables();
    await inTransaction(SCREEN, ['t_attendance'], (w) => w.insert('t_attendance', [{ emp_no: 'E1' }]));
    expect(paths().filter((p) => p === '/tblCmn/execSql/')).toHaveLength(6);
  });

  it('表の名前に英数字と _ - 以外があれば、送らずに投げる', async () => {
    serve();
    await expect(inTransaction(SCREEN, ['t_x; drop'], async () => undefined)).rejects.toThrow('表の名前');
    expect(paths()).not.toContain('/procedure/BigData/beginTrans/');
  });

  it('ログに書いた値を出さない', async () => {
    serve();
    await inTransaction(SCREEN, ['t_attendance'], (w) => w.insert('t_attendance', [{ emp_no: '秘密の番号' }]));
    expect((console.log as jest.Mock).mock.calls.flat().join('\n')).not.toContain('秘密の番号');
  });
});

describe('表の定義を読む回数', () => {
  const sqlTexts = () =>
    calls()
      .filter((c) => c.url.pathname === '/tblCmn/execSql/')
      .map((c) => unpack(new URLSearchParams(String(c.init.body)).get('kei') ?? '', passphrase).split(' where ')[0]);

  it('人を 1 回読み、表ごとの定義は並べて読む。覚えた表は次から読まない', async () => {
    serve();
    await inTransaction(SCREEN, ['t_attendance', 't_attd_mon'], async () => undefined);
    expect(sqlTexts()).toEqual(['select #ezc_user_info', 'select * from ez_table', 'select * from ez_column', 'select * from ez_table', 'select * from ez_column']);
    await inTransaction(SCREEN, ['t_attendance', 't_attd_mon'], async () => undefined);
    expect(sqlTexts()).toHaveLength(5);
  });

  it('同時に始めた書き込みも、人と同じ表を 2 度読まない', async () => {
    serve();
    await inTransaction(SCREEN, ['t_attendance'], async () => undefined);
    forgetTables();
    mockedFetch.mockClear();
    await Promise.all([inTransaction(SCREEN, ['t_attendance'], async () => undefined), inTransaction(SCREEN, ['t_attendance'], async () => undefined)]);
    expect(sqlTexts()).toEqual(['select #ezc_user_info', 'select * from ez_table', 'select * from ez_column']);
  });
});
