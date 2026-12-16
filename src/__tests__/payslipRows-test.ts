// 給与・賞与の明細と源泉徴収票の読み込み（src/server/ezcraft/payslip/payslip.ts）: 一覧と明細を引く条件（社員番号は暗号にして引く・
// 支給日の前の明細は管理者だけ）、行をアプリの形に直す所（知らない種類と読めない支給日は出さない・升目と源泉徴収票の復号）、
// 見た記録に書く行、閲覧パスワードを確かめる URL を確かめる。
// 読む口（getData）・見た記録の口（insertOutside）・ページの鍵（pageSecrets）は差し替える。鍵・社員番号・金額・名前は作り物。
// 明細の値とパスワードは、ログに出さない（出していないことも確かめる）。
import { japanInstant } from '../core/clock';
import { PageBlowfish } from '../server/ezcraft/payslip/blowfish';
import { pageSecrets } from '../server/ezcraft/payslip/pageSecrets';
import {
  checkPayslipPassword,
  fetchIsPayslipAdmin,
  fetchKyuyo,
  fetchPayslipHeader,
  fetchPayslipList,
  fetchSyoyo,
  fetchWithholding,
  insertPayslipLog,
  KYUYO_CELLS,
  payslipCipher,
  SYOYO_CELLS,
} from '../server/ezcraft/payslip/payslip';
import { PAYSLIP_MAIN } from '../server/ezcraft/screens';
import { getData, getUrlStatus, ShapeError } from '../server/ezcraft/session/client';
import { insertOutside } from '../server/ezcraft/session/write';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('../server/ezcraft/session/client', () => ({ ...jest.requireActual('../server/ezcraft/session/client'), getData: jest.fn(), getUrlStatus: jest.fn() }));
jest.mock('../server/ezcraft/session/write', () => ({ ...jest.requireActual('../server/ezcraft/session/write'), insertOutside: jest.fn() }));
jest.mock('../server/ezcraft/payslip/pageSecrets', () => ({ ...jest.requireActual('../server/ezcraft/payslip/pageSecrets'), pageSecrets: jest.fn() }));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;
const mockedUrlStatus = getUrlStatus as jest.MockedFunction<typeof getUrlStatus>;
const mockedInsert = insertOutside as jest.MockedFunction<typeof insertOutside>;
const mockedSecrets = pageSecrets as jest.MockedFunction<typeof pageSecrets>;

// ---------------------------------------------------------------- 見本

const KEY = 'sample-key-0123';
const EMP = 'bs000001';
const bf = new PageBlowfish(KEY);
/** 暗号にした社員番号（表は、これで引く） */
const ENC = bf.encrypt64(EMP);
const enc = (text: string) => bf.encrypt64(text);

const rows = (list: Record<string, unknown>[]) => ({ rows: list, truncated: false });
const sqlText = (nth = 0) => mockedGetData.mock.calls[nth][0].text.replace(/\s+/g, ' ');
/** 文の中に、部分が何回あるか */
const count = (text: string, part: string) => text.split(part).length - 1;

let logs: jest.SpyInstance[] = [];
/** ログに出した字（すべて） */
const logged = () => JSON.stringify(logs.flatMap((spy) => spy.mock.calls));

beforeEach(() => {
  jest.clearAllMocks();
  mockedGetData.mockReset();
  mockedGetData.mockResolvedValue(rows([]));
  mockedSecrets.mockReset();
  mockedSecrets.mockResolvedValue({ key: KEY, check: { url: 'https://example.com/api/check', appid: 'sample-appid' } });
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => {}));
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------- 一覧

describe('一覧（fetchPayslipList）', () => {
  test('給与・賞与・源泉の 3 つの表を、暗号にした社員番号とその年で引き、支給日の新しい順に並べる', async () => {
    await fetchPayslipList(bf, EMP, 2026, '2026-12-09');
    expect(mockedGetData).toHaveBeenCalledTimes(1);
    const text = sqlText();
    for (const [table, alias] of [
      ['LP_kyuyo_01', 'K1'],
      ['LP_syoyo_01', 'S1'],
      ['LP_gensen_01', 'G1'],
    ]) {
      expect(text).toContain(
        `select ${alias}.kind, dl.pay_details, ${alias}.pay_date from ${table} ${alias}, LP_detail_list dl where ${alias}.emp_cd = '${ENC}' and dl.kind = ${alias}.kind and dl.pay_date = ${alias}.pay_date and dl.pay_year = 2026 and dl.pay_date <= '2026/12/09'`,
      );
    }
    expect(count(text, ' union ')).toBe(2);
    expect(text).toMatch(/ order by pay_date desc$/);
    expect(mockedGetData.mock.calls[0][1].screen).toEqual(PAYSLIP_MAIN);
  });

  test('社員番号は、暗号にしたものだけを SQL に入れる（そのままの社員番号は送らない）', async () => {
    await fetchPayslipList(bf, EMP, 2026, '2026-12-09');
    expect(sqlText()).not.toContain(EMP);
    expect(count(sqlText(), `'${ENC}'`)).toBe(3);
    expect(bf.decrypt64(ENC)).toBe(EMP);
  });

  test('ふつうの人には、今日までに支給された明細だけ（3 つの表のどれにも条件を付ける）。管理者（today が null）には、支給日の前の明細も', async () => {
    await fetchPayslipList(bf, EMP, 2026, '2026-12-09');
    expect(count(sqlText(0), "and dl.pay_date <= '2026/12/09'")).toBe(3);
    await fetchPayslipList(bf, EMP, 2026, null);
    expect(sqlText(1)).not.toContain('pay_date <=');
    expect(count(sqlText(1), 'dl.pay_year = 2026')).toBe(3);
  });

  test('行を一覧の形に直す: 支給日は YYYY-MM-DD にそろえ、サーバーの字のままも持つ（明細を引く条件に使う）', async () => {
    mockedGetData.mockResolvedValue(
      rows([
        { kind: '給与', pay_details: ' 2026年12月 給与 ', pay_date: '2026/12/25' },
        { kind: '賞与', pay_details: '2026年 冬季賞与', pay_date: '2026/12/5' },
        { kind: 'SAP', pay_details: '見本の支給', pay_date: '2026-7-1' },
        { kind: '源泉', pay_details: '2026年分 源泉徴収票', pay_date: ' 2026/12/25 00:00:00 ' },
        // 時刻と時差つきで返っても、日本の暦の日にする（世界標準時の 12/24 15:00 は、日本の 12/25 0:00）
        { kind: '給与', pay_details: '2026年12月 給与', pay_date: '2026-12-24T15:00:00.000Z' },
      ]),
    );
    expect(await fetchPayslipList(bf, EMP, 2026, '2026-12-31')).toEqual([
      { kind: '給与', title: '2026年12月 給与', payDate: '2026-12-25', payDateRaw: '2026/12/25' },
      { kind: '賞与', title: '2026年 冬季賞与', payDate: '2026-12-05', payDateRaw: '2026/12/5' },
      { kind: 'SAP', title: '見本の支給', payDate: '2026-07-01', payDateRaw: '2026-7-1' },
      { kind: '源泉', title: '2026年分 源泉徴収票', payDate: '2026-12-25', payDateRaw: '2026/12/25 00:00:00' },
      { kind: '給与', title: '2026年12月 給与', payDate: '2026-12-25', payDateRaw: '2026-12-24T15:00:00.000Z' },
    ]);
  });

  test('知らない種類・読めない支給日の行は出さない（ほかの行は出す）', async () => {
    mockedGetData.mockResolvedValue(
      rows([
        { kind: '退職金', pay_details: '知らない種類', pay_date: '2026/12/25' },
        { kind: '', pay_details: '種類のない行', pay_date: '2026/12/25' },
        { kind: null, pay_details: '種類のない行', pay_date: '2026/12/25' },
        { kind: '給与', pay_details: '日付のない行', pay_date: null },
        { kind: '給与', pay_details: '日付でない行', pay_date: '12月25日' },
        { kind: '給与', pay_details: '日付が数の行', pay_date: 20261225 },
        { kind: '給与', pay_details: '', pay_date: '2026/11/25' },
      ]),
    );
    expect(await fetchPayslipList(bf, EMP, 2026, '2026-12-31')).toEqual([{ kind: '給与', title: '', payDate: '2026-11-25', payDateRaw: '2026/11/25' }]);
  });

  test('明細の管理者かは、許可のある行がちょうど 1 つのとき', async () => {
    const adminWith = async (list: Record<string, unknown>[]) => {
      mockedGetData.mockResolvedValue(rows(list));
      return fetchIsPayslipAdmin(EMP);
    };
    expect(await adminWith([{ cnt: 1 }])).toBe(true);
    expect(await adminWith([{ cnt: '1' }])).toBe(true);
    expect(await adminWith([{ cnt: 0 }])).toBe(false);
    expect(await adminWith([{ cnt: 2 }])).toBe(false);
    expect(await adminWith([{ cnt: null }])).toBe(false);
    expect(await adminWith([])).toBe(false);
    expect(sqlText()).toBe("select count(*) as cnt from LP_admin where emp_cd = 'bs000001' and permit = 1");
  });
});

// ---------------------------------------------------------------- 明細の升目

describe('給与の明細（fetchKyuyo）', () => {
  test('升目は 164 個（R01〜R13 は 12 列、R14・R15 は 4 列）。行ごとに決まった表から読む', async () => {
    expect(KYUYO_CELLS).toHaveLength(13 * 12 + 2 * 4);
    expect(KYUYO_CELLS[0]).toBe('R01_C01');
    expect(KYUYO_CELLS.at(-1)).toBe('R15_C04');
    expect(KYUYO_CELLS).not.toContain('R14_C05');
    await fetchKyuyo(bf, EMP, '2026/12/25');
    const text = sqlText();
    const columns = text.replace(/^select /, '').replace(/ from LP_kyuyo_01 K1.*$/, '').split(', ');
    expect(columns).toHaveLength(164);
    // R01〜R03 は K1、R04〜R07 は K2、R08〜R11 は K3、R12〜R15 は K4
    const tableOf = (row: string) => [...new Set(columns.filter((c) => c.includes(`.${row}_`)).map((c) => c.slice(0, 2)))];
    expect(['R01', 'R03', 'R04', 'R07', 'R08', 'R11', 'R12', 'R15'].map(tableOf)).toEqual([['K1'], ['K1'], ['K2'], ['K2'], ['K3'], ['K3'], ['K4'], ['K4']]);
    expect(text).toContain(' from LP_kyuyo_01 K1, LP_kyuyo_02 K2, LP_kyuyo_03 K3, LP_kyuyo_09 K4 where ');
  });

  test('4 つの表を社員番号と支給日で結び、暗号にした社員番号と、一覧の支給日の字のままで引く', async () => {
    await fetchKyuyo(bf, EMP, '2026/12/25');
    const text = sqlText();
    expect(text).toMatch(
      new RegExp(
        'where K1\\.emp_cd = K2\\.emp_cd and K1\\.pay_date = K2\\.pay_date and K1\\.emp_cd = K3\\.emp_cd and K1\\.pay_date = K3\\.pay_date ' +
          "and K1\\.emp_cd = K4\\.emp_cd and K1\\.pay_date = K4\\.pay_date and K1\\.emp_cd = '[\\w+/-]+' and K1\\.pay_date = '2026/12/25'$",
      ),
    );
    expect(text).toContain(`K1.emp_cd = '${ENC}'`);
    expect(text).not.toContain(EMP);
    expect(mockedGetData.mock.calls[0][1].screen).toEqual(PAYSLIP_MAIN);
  });

  test('支給日の字は、SQL として効かないように逃がす', async () => {
    await fetchKyuyo(bf, EMP, "2026/12/25' or '1'='1");
    expect(sqlText()).toMatch(/K1\.pay_date = '2026\/12\/25\\' or \\'1\\'=\\'1'$/);
  });

  test('行がなければ null', async () => {
    expect(await fetchKyuyo(bf, EMP, '2026/12/25')).toBeNull();
  });

  test('見出しの行（R01・R04・R06・R08・R10・R12・R14）は、そのまま。ほかの行は復号する。空の升目は空', async () => {
    mockedGetData.mockResolvedValue(
      rows([
        {
          R01_C01: '見出しの見本',
          R02_C01: enc('20.00'),
          R03_C12: enc('1,234'),
          R04_C01: '支給の見出し',
          R05_C01: enc('300,000'),
          R06_C02: 12345, // 見出しの行に数が入っていても、字にするだけ
          R07_C01: enc('-5,000'),
          R09_C01: '',
          R11_C01: null,
          R13_C12: enc('0'),
          R14_C04: '合計の見出し',
          R15_C04: enc('255,000'),
        },
      ]),
    );
    const cells = await fetchKyuyo(bf, EMP, '2026/12/25');
    expect(Object.keys(cells ?? {})).toEqual(KYUYO_CELLS);
    expect(cells).toMatchObject({
      R01_C01: '見出しの見本',
      R02_C01: '20.00',
      R03_C12: '1,234',
      R04_C01: '支給の見出し',
      R05_C01: '300,000',
      R06_C02: '12345',
      R07_C01: '-5,000',
      R09_C01: '',
      R11_C01: '',
      R13_C12: '0',
      R14_C04: '合計の見出し',
      R15_C04: '255,000',
    });
    // 返事になかった升目は空
    expect(cells?.R02_C02).toBe('');
    // 明細の値は、ログに出さない
    expect(logged()).not.toContain('300,000');
    expect(logged()).not.toContain('255,000');
  });
});

describe('賞与・SAP の明細（fetchSyoyo）', () => {
  test('升目は 80 個（R01〜R06 は 12 列、R07・R08 は 4 列）。R01〜R04 は S1、R05〜R08 は S2 から読む', async () => {
    expect(SYOYO_CELLS).toHaveLength(6 * 12 + 2 * 4);
    await fetchSyoyo(bf, EMP, '2026/12/10');
    const text = sqlText();
    const columns = text.replace(/^select /, '').replace(/ from LP_syoyo_01 S1.*$/, '').split(', ');
    expect(columns).toHaveLength(80);
    expect(columns.filter((c) => c.startsWith('S1.'))).toHaveLength(4 * 12);
    expect(columns).toContain('S1.R04_C12');
    expect(columns).toContain('S2.R05_C01');
    expect(columns).toContain('S2.R08_C04');
    expect(text).toMatch(/ from LP_syoyo_01 S1, LP_syoyo_09 S2 where S1\.emp_cd = S2\.emp_cd and S1\.pay_date = S2\.pay_date and S1\.emp_cd = '[\w+/-]+' and S1\.pay_date = '2026\/12\/10'$/);
    expect(text).toContain(`S1.emp_cd = '${ENC}'`);
    expect(text).not.toContain(EMP);
  });

  test('見出しの行（R01・R03・R05・R07）は、そのまま。ほかの行は復号する。行がなければ null', async () => {
    expect(await fetchSyoyo(bf, EMP, '2026/12/10')).toBeNull();
    mockedGetData.mockResolvedValue(rows([{ R01_C01: '見出し', R02_C01: enc('500,000'), R03_C01: '控除の見出し', R04_C01: enc('80,000'), R05_C01: '合計の見出し', R06_C01: enc('420,000'), R07_C04: '見出し', R08_C04: enc('1') }]));
    const cells = await fetchSyoyo(bf, EMP, '2026/12/10');
    expect(Object.keys(cells ?? {})).toEqual(SYOYO_CELLS);
    expect(cells).toMatchObject({ R01_C01: '見出し', R02_C01: '500,000', R03_C01: '控除の見出し', R04_C01: '80,000', R05_C01: '合計の見出し', R06_C01: '420,000', R07_C04: '見出し', R08_C04: '1', R02_C02: '' });
  });
});

// ---------------------------------------------------------------- 源泉徴収票

describe('源泉徴収票（fetchWithholding）', () => {
  test('3 つの表を社員番号と支給日で結び、暗号にした社員番号で引く。行がなければ null', async () => {
    expect(await fetchWithholding(bf, EMP, '2026/12/25')).toBeNull();
    const text = sqlText();
    expect(text).toMatch(/^select G1\.emp_nm, G1\.emp_nm_kana, /);
    expect(text).toContain('G2.jutaku_su');
    expect(text).toContain('G3.umare_hi from LP_gensen_01 G1, LP_gensen_02 G2, LP_gensen_03 G3 where ');
    expect(text).toMatch(/where G1\.emp_cd = G2\.emp_cd and G1\.pay_date = G2\.pay_date and G1\.emp_cd = G3\.emp_cd and G1\.pay_date = G3\.pay_date and G1\.emp_cd = '[\w+/-]+' and G1\.pay_date = '2026\/12\/25'$/);
    expect(text).toContain(`G1.emp_cd = '${ENC}'`);
    expect(text).not.toContain(EMP);
  });

  test('日本語の列は、復号してから decodeURI する。数の列は復号だけ。前職の会社名・住所（tekiyo_1・2）は、そのまま', async () => {
    mockedGetData.mockResolvedValue(
      rows([
        {
          emp_nm: enc(encodeURI('見本 太郎')),
          emp_nm_kana: enc(encodeURI('ミホン タロウ')),
          jusho_1: enc(encodeURI('見本県見本市 1-2-3')),
          sikyu: enc('5,000,000'),
          gensen: enc('120,000'),
          tekiyo_1: '見本商事',
          tekiyo_2: '見本県見本市',
          tekiyo_3: enc(encodeURI('見本の摘要')),
          haigu_nm: enc(encodeURI('見本 花子')),
          kojo_name_1: enc(encodeURI('見本 一郎')),
          u16_name_4: enc(encodeURI('見本 四郎')),
          umare_gengo: enc(encodeURI('平成')),
          umare_nen: enc('2'),
          jutaku_su: null,
          shaho: '',
        },
      ]),
    );
    const fields = await fetchWithholding(bf, EMP, '2026/12/25');
    expect(fields).toMatchObject({
      emp_nm: '見本 太郎',
      emp_nm_kana: 'ミホン タロウ',
      jusho_1: '見本県見本市 1-2-3',
      sikyu: '5,000,000',
      gensen: '120,000',
      tekiyo_1: '見本商事',
      tekiyo_2: '見本県見本市',
      tekiyo_3: '見本の摘要',
      haigu_nm: '見本 花子',
      kojo_name_1: '見本 一郎',
      u16_name_4: '見本 四郎',
      umare_gengo: '平成',
      umare_nen: '2',
      jutaku_su: '',
      shaho: '',
      kojo_kana_2: '', // 返事になかった列は空
    });
    // SQL で読んだ列と、返す列は同じ（44 + 44 + 19 列）
    expect(Object.keys(fields ?? {})).toHaveLength(107);
    const columns = sqlText().replace(/^select /, '').replace(/ from LP_gensen_01 G1.*$/, '').split(', ');
    expect(columns.map((c) => c.slice(3))).toEqual(Object.keys(fields ?? {}));
    // 名前・住所・金額は、ログに出さない
    for (const secret of ['見本 太郎', '見本県見本市', '5,000,000']) expect(logged()).not.toContain(secret);
  });

  test('decodeURI できない字（% のある字）は、止まらずに、復号した字のまま出す', async () => {
    mockedGetData.mockResolvedValue(rows([{ emp_nm: enc('100%'), tekiyo_3: enc('%E3%81'), sikyu: enc('50%') }]));
    const fields = await fetchWithholding(bf, EMP, '2026/12/25');
    expect(fields).toMatchObject({ emp_nm: '100%', tekiyo_3: '%E3%81', sikyu: '50%' });
  });
});

// ---------------------------------------------------------------- ヘッダー

describe('明細のヘッダー（fetchPayslipHeader）', () => {
  const serve = (by: { emp?: Record<string, unknown>[]; disp?: Record<string, unknown>[]; post?: Record<string, unknown>[] }) =>
    mockedGetData.mockImplementation(async (q) => {
      if (/ from LP_DISP_NAME /.test(q.text)) return rows(by.disp ?? []);
      if (/ from emp /.test(q.text)) return rows(by.emp ?? []);
      return rows(by.post ?? []);
    });

  test('名前は「姓 名」。表示名があれば差し替える。所属と役職は、その日のもの', async () => {
    serve({ emp: [{ last_nm: '見本', first_nm: '太郎' }], post: [{ dept_name: ' 見本部 ', post_name: '主任' }] });
    expect(await fetchPayslipHeader(EMP, '2026-12-25')).toEqual({ name: '見本 太郎', dept: '見本部', post: '主任' });
    serve({ emp: [{ last_nm: '見本', first_nm: '太郎' }], disp: [{ disp_name: '旧姓 太郎' }], post: [{ dept_name: '見本部', post_name: '主任' }] });
    expect((await fetchPayslipHeader(EMP, '2026-12-25')).name).toBe('旧姓 太郎');
    // 表示名が空なら、社員の表の名前
    serve({ emp: [{ last_nm: '見本', first_nm: '太郎' }], disp: [{ disp_name: '  ' }] });
    expect(await fetchPayslipHeader(EMP, '2026-12-25')).toEqual({ name: '見本 太郎', dept: '', post: '' });
  });

  test('社員の行がなければ名前は空。名しかなくても、前後に空白を残さない', async () => {
    serve({});
    expect(await fetchPayslipHeader(EMP, '2026-12-25')).toEqual({ name: '', dept: '', post: '' });
    serve({ emp: [{ last_nm: null, first_nm: '太郎' }] });
    expect((await fetchPayslipHeader(EMP, '2026-12-25')).name).toBe('太郎');
  });

  test('所属と役職は、支給日がその期間に入る行を引く（日付は YYYY/MM/DD。社員番号は逃がす）', async () => {
    serve({});
    await fetchPayslipHeader("x'y", '2026-12-25');
    const texts = mockedGetData.mock.calls.map(([q]) => q.text.replace(/\s+/g, ' '));
    expect(texts).toHaveLength(3);
    expect(texts[0]).toBe("select last_nm, first_nm from emp where emp_cd = 'x\\'y'");
    expect(texts[1]).toBe("select disp_name from LP_DISP_NAME where emp_cd = 'x\\'y'");
    expect(texts[2]).toContain("where rr.emp_cd = 'x\\'y' and rr.dept_cd = d.dept_cd and rr.c_post_cd = p.post_cd and rr.rank_cd = r.rank_cd and rr.from_date <= '2026/12/25' and rr.to_date >= '2026/12/25'");
    // 読むのは所属と役職の名前だけ（等級は読まない）
    expect(texts[2]).toMatch(/^select d\.dept_name, p\.post_name from /);
  });
});

// ---------------------------------------------------------------- 見た記録

describe('見た記録（insertPayslipLog）', () => {
  test('LP_ope_log に 1 行。日と時刻は、端末の時間帯によらず日本の時刻', async () => {
    mockedInsert.mockResolvedValue({ affectedRows: 1, transId: null, autoNum: null });
    // 日本の 2026-12-09 00:30:05（UTC では前の日の 15:30:05）
    await insertPayslipLog(EMP, 'PDF表示', '2026年12月 給与', japanInstant(2026, 12, 9, 0, 30, 5));
    expect(mockedInsert).toHaveBeenCalledTimes(1);
    expect(mockedInsert).toHaveBeenCalledWith(PAYSLIP_MAIN, 'LP_ope_log', [{ ope: 'PDF表示', emp_cd: EMP, ope_date: '2026/12/09', ope_time: '00:30:05', ope_naiyo: '2026年12月 給与' }]);
  });

  test('書けなかったら投げる（待たずに先へ進むかは、呼ぶ側が決める）', async () => {
    mockedInsert.mockRejectedValue(new Error('書けない'));
    await expect(insertPayslipLog(EMP, 'メイン画面', '', japanInstant(2026, 12, 9, 12))).rejects.toThrow('書けない');
  });
});

// ---------------------------------------------------------------- 鍵と閲覧パスワード

describe('鍵と閲覧パスワード', () => {
  const PASSWORD = 'sample-pass "1"&x=y #%';

  test('明細の暗号は、ページの鍵で作る（確かめ先は要らない）', async () => {
    const cipher = await payslipCipher();
    expect(cipher.encrypt64(EMP)).toBe(ENC);
    expect(mockedSecrets).toHaveBeenCalledWith(PAYSLIP_MAIN, false, undefined);
  });

  test('閲覧パスワードは、" で囲んで（中の " は \\" に）URL の字に直し、ページの確かめ先に GET で聞く。200 なら正しい', async () => {
    mockedUrlStatus.mockResolvedValue(200);
    expect(await checkPayslipPassword('bs 0001&x', PASSWORD)).toBe(true);
    expect(mockedSecrets).toHaveBeenCalledWith(PAYSLIP_MAIN, true, undefined);
    expect(mockedUrlStatus).toHaveBeenCalledTimes(1);
    const [request, screen] = mockedUrlStatus.mock.calls[0];
    expect(request.method).toBe('GET');
    expect(screen).toEqual(PAYSLIP_MAIN);
    const url = new URL(request.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://example.com/api/check');
    // 社員番号とパスワードの字が、URL のほかの値にならない
    expect([...url.searchParams.keys()]).toEqual(['appid', 'userid', 'pw', 'devStatus']);
    expect(url.searchParams.get('appid')).toBe('sample-appid');
    expect(url.searchParams.get('userid')).toBe('bs 0001&x');
    expect(url.searchParams.get('pw')).toBe('"sample-pass \\"1\\"&x=y #%"');
    expect(url.searchParams.get('devStatus')).toBe('0');
    expect(url.hash).toBe('');
  });

  test('200 でなければ、正しくない', async () => {
    for (const status of [401, 403, 404, 500, 0]) {
      mockedUrlStatus.mockResolvedValue(status);
      expect(await checkPayslipPassword(EMP, PASSWORD)).toBe(false);
    }
  });

  test('ページから確かめ先を取り出せなければ、聞かずに投げる', async () => {
    mockedSecrets.mockResolvedValue({ key: KEY, check: null });
    await expect(checkPayslipPassword(EMP, PASSWORD)).rejects.toBeInstanceOf(ShapeError);
    expect(mockedUrlStatus).not.toHaveBeenCalled();
  });

  test('パスワードは、ログに出さない', async () => {
    mockedUrlStatus.mockResolvedValue(401);
    await checkPayslipPassword(EMP, 'sample-secret-pass');
    mockedUrlStatus.mockRejectedValue(new Error('読めない'));
    await expect(checkPayslipPassword(EMP, 'sample-secret-pass')).rejects.toThrow('読めない');
    expect(logged()).not.toContain('sample-secret-pass');
  });
});
