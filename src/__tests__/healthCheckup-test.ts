// 健康診断（src/server/ezcraft/health.ts）: 予約・受診・配偶者の受診の登録と取り消しで、健診の行（mc_checkup）に書く列と、
// 書く行を選ぶ条件（年度と社員の 1 行だけ）、1 つのトランザクションで書くこと、断るときに何も書かないこと、知らせのメールの宛先、
// 読んだ行をアプリの形に直す所を確かめる。
// 読む口（getData）とメールの口（sendMail）は見本を返すように差し替え、書き込みの口（inTransaction の Writer）は呼ばれた中身を覚えるだけにする。
// 中身は作り物（実際の社員・健診機関・メールアドレスは使わない）。
import {
  cancelReservation,
  cancelResult,
  cancelSpouse,
  fetchCheckupForm,
  fetchHealthHome,
  fetchMarried,
  insertReservation,
  saveResult,
  saveSpouse,
  sendHealthMail,
  updateReservation,
  type ReservationInput,
  type ResultInput,
  type SpouseInput,
} from '../server/ezcraft/health';
import { HEALTH_MAIN } from '../server/ezcraft/screens';
import { execSql, getData, postWrite, sendMail, transaction } from '../server/ezcraft/session/client';
import { forgetTables, inTransaction, type Writer } from '../server/ezcraft/session/write';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({
  ...jest.requireActual('../server/ezcraft/session/client'),
  getData: jest.fn(),
  sendMail: jest.fn(),
  execSql: jest.fn(),
  postWrite: jest.fn(),
  transaction: jest.fn(),
}));
jest.mock('../server/ezcraft/session/write', () => ({ ...jest.requireActual('../server/ezcraft/session/write'), inTransaction: jest.fn() }));

const m = <T extends (...args: never[]) => unknown>(f: T) => f as unknown as jest.Mock;

// ---------------------------------------------------------------- 見本

const EMP = 'bs000001';
const YEAR = '2026';
const TODAY = '2026-12-09';
/** 書く行を選ぶ条件（年度は数、社員は文字） */
const ONE_ROW = "nend = 2026 and emp_id = 'bs000001'";
const NOT_FOUND = '健診のデータが見つかりませんでした。人事総務本部にご確認ください。';

const PERSON = { empId: EMP, name: '見本　太郎', honbuName: '見本本部', deptName: '見本チーム', deptCode: 'D0100' };

function reservation(patch: Partial<ReservationInput> = {}): ReservationInput {
  return {
    person: PERSON,
    year: YEAR,
    termId: '262',
    acct: EMP,
    acctName: '見本 太郎',
    course: 'B',
    dueDate: '2027-01-15',
    agencyKind: '1',
    agencyName: '見本保健センター',
    today: TODAY,
    ...patch,
  };
}

function result(patch: Partial<ResultInput> = {}): ResultInput {
  return {
    empId: EMP,
    year: YEAR,
    acct: EMP,
    acctName: '見本 太郎',
    checkupDate: '2027-01-15',
    agencyKind: '3',
    agencyName: '見本クリニック',
    adjusted: '0',
    reported: '1',
    today: TODAY,
    ...patch,
  };
}

function spouse(patch: Partial<SpouseInput> = {}): SpouseInput {
  return {
    empId: EMP,
    year: YEAR,
    acct: EMP,
    acctName: '見本 太郎',
    date: '2027-02-03',
    agencyKind: '2',
    agencyName: '見本第二保健センター',
    name: '見本 花子',
    adjusted: '1',
    today: TODAY,
    ...patch,
  };
}

// ---------------------------------------------------------------- 書き込みを覚える

type Row = Record<string, string | number | null>;
type Update = { table: string; row: Row; where: string };
type Transaction = { screen: unknown; tables: string[]; updates: Update[]; others: string[] };

let transactions: Transaction[] = [];
/** 書き込みで変わった行の数（0 にすると、健診の行がないとき） */
let affected = 1;

function fakeWriter(t: Transaction): Writer {
  const other = (name: string) => () => {
    t.others.push(name);
    return Promise.resolve({ affectedRows: 1, transId: 77, autoNum: null });
  };
  return {
    transId: 77,
    insert: other('insert'),
    update: (table, row, where) => {
      t.updates.push({ table, row, where: where.text });
      return Promise.resolve({ affectedRows: affected, transId: 77, autoNum: null });
    },
    upsert: other('upsert'),
    deleteWhere: other('deleteWhere'),
    delIns: other('delIns'),
  };
}

/** 1 つのトランザクションで、健診の表だけに、update を 1 回だけしたこと。その 1 回を返す */
function theUpdate(): Update {
  expect(transactions).toHaveLength(1);
  const [t] = transactions;
  expect(t.screen).toEqual(HEALTH_MAIN);
  expect(t.tables).toEqual(['mc_checkup']);
  expect(t.others).toEqual([]); // 行を足さない・消さない（行は人事が先に作っている）
  expect(t.updates).toHaveLength(1);
  expect(t.updates[0].table).toBe('mc_checkup');
  return t.updates[0];
}

/** 空（''）にする列 */
const clearedOf = (row: Row) =>
  Object.keys(row)
    .filter((c) => row[c] === '')
    .sort();

/** getData に送った SQL の文（送った順） */
const queries = () => m(getData).mock.calls.map(([q]) => (q as { text: string }).text);

/** 表ごとの見本の行を返す（SQL の from の表で見分ける） */
function serveRows(byTable: Record<string, Record<string, unknown>[]>) {
  m(getData).mockImplementation(async (q: { text: string }) => {
    const table = Object.keys(byTable).find((t) => new RegExp(`from ${t}( |$)`, 'i').test(q.text));
    return { rows: table ? byTable[table] : [], truncated: false };
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  transactions = [];
  affected = 1;
  forgetTables();
  m(inTransaction).mockImplementation(async (screen: unknown, tables: readonly string[], work: (w: Writer) => Promise<unknown>) => {
    const t: Transaction = { screen, tables: [...tables], updates: [], others: [] };
    transactions.push(t);
    return work(fakeWriter(t));
  });
  m(getData).mockResolvedValue({ rows: [], truncated: false });
  m(sendMail).mockResolvedValue(undefined);
});

// ---------------------------------------------------------------- 予約

describe('予約の登録・更新・取り消し', () => {
  test('新しい予約は、年度と社員の 1 行に、所属・予約の欄・登録した人と日を書く', async () => {
    await insertReservation(reservation());
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(row).toMatchObject({
      nend: 2026,
      emp_id: EMP,
      term_id: '262',
      internal_dept_cd: 'D0100',
      honbu: '見本本部',
      team: '見本チーム',
      checkup_emp_id_reserv: EMP,
      checkup_emp_nm_reserv: '見本 太郎',
      reserved_f: '1',
      checkup_course_reserv: 'B',
      checkup_due_date: '2027/01/15',
      agency_type_reserv: '直営',
      agency_kubun_reserv: '1',
      agency_name_reserv: '見本保健センター',
      reserv_input_date: '2026/12/09',
      ins_date: '2026/12/09',
      ins_id: EMP,
    });
    // 知らせのメールを送った日は、送り直せるように空に戻す
    expect(row.mail_send_date).toBe('');
    expect(row.mail_send_date2).toBe('');
    // 新しい予約では、更新した人と日・受診の欄は書かない
    expect(row).not.toHaveProperty('upd_date');
    expect(row).not.toHaveProperty('upd_id');
    expect(row).not.toHaveProperty('checkuped_f');
    expect(row).not.toHaveProperty('checkup_date');
  });

  test('予約の更新は、予約の欄と更新した人と日だけ（所属・期間 ID・登録した人と日は書き直さない）', async () => {
    await updateReservation(reservation({ course: 'C', dueDate: '2027-02-01', agencyKind: '3', agencyName: '見本クリニック' }));
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(Object.keys(row).sort()).toEqual(
      [
        'nend',
        'emp_id',
        'checkup_emp_id_reserv',
        'checkup_emp_nm_reserv',
        'reserved_f',
        'checkup_course_reserv',
        'checkup_due_date',
        'agency_type_reserv',
        'agency_kubun_reserv',
        'agency_name_reserv',
        'reserv_input_date',
        'mail_send_date',
        'upd_date',
        'upd_id',
      ].sort(),
    );
    expect(row).toMatchObject({
      reserved_f: '1',
      checkup_course_reserv: 'C',
      checkup_due_date: '2027/02/01',
      agency_type_reserv: 'その他',
      agency_kubun_reserv: '3',
      agency_name_reserv: '見本クリニック',
      upd_date: '2026/12/09',
      upd_id: EMP,
    });
  });

  test('健診機関の種別の名前: 1・2 は直営、3 はその他、選んでいなければ空', async () => {
    const typeOf = async (agencyKind: ReservationInput['agencyKind']) => {
      transactions = [];
      await insertReservation(reservation({ agencyKind }));
      return theUpdate().row.agency_type_reserv;
    };
    expect(await typeOf('1')).toBe('直営');
    expect(await typeOf('2')).toBe('直営');
    expect(await typeOf('3')).toBe('その他');
    expect(await typeOf('')).toBe('');
  });

  test('予約の取り消しは、予約と受診の欄を空にする。健診種別と、受診済み・精算・提出のしるしには触れない', async () => {
    await cancelReservation(EMP, YEAR);
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(row.nend).toBe(2026);
    expect(row.emp_id).toBe(EMP);
    expect(clearedOf(row)).toEqual(
      [
        'checkup_emp_id_reserv',
        'checkup_emp_nm_reserv',
        'reserved_f',
        'checkup_due_date',
        'agency_type_reserv',
        'agency_kubun_reserv',
        'agency_name_reserv',
        'checkup_emp_id',
        'checkup_emp_nm',
        'checkup_date',
        'agency_type',
        'agency_kubun',
        'agency_name',
        'reserv_input_date',
        'result_input_date',
        'mail_send_date',
        'ins_date',
        'ins_id',
        'upd_date',
        'upd_id',
      ].sort(),
    );
    // 空にする列と、行を選ぶ 2 列のほかは書かない
    expect(Object.keys(row)).toHaveLength(22);
    for (const kept of ['checkup_course_reserv', 'checkup_course', 'checkuped_f', 'ajusted_f', 'reported_f', 'spouse_checkup', 'spouse_nm', 'marital_sts']) {
      expect(row).not.toHaveProperty(kept);
    }
  });
});

// ---------------------------------------------------------------- 受診

describe('受診の登録・取り消し', () => {
  test('受診の登録は、受診の欄・精算と提出のしるし・更新した人と日を書く（予約の欄には触れない）', async () => {
    await saveResult(result());
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(row).toEqual({
      nend: 2026,
      emp_id: EMP,
      checkup_emp_id: EMP,
      checkup_emp_nm: '見本 太郎',
      checkuped_f: '1',
      checkup_date: '2027/01/15',
      agency_type: 'その他',
      agency_kubun: '3',
      agency_name: '見本クリニック',
      ajusted_f: '0',
      reported_f: '1',
      result_input_date: '2026/12/09',
      mail_send_date2: '',
      upd_date: '2026/12/09',
      upd_id: EMP,
    });
  });

  test('精算のしるしは、読んだ値をそのまま書き戻す', async () => {
    await saveResult(result({ adjusted: '2', reported: '0' }));
    expect(theUpdate().row).toMatchObject({ ajusted_f: '2', reported_f: '0' });
  });

  test('受診の取り消しは、受診の欄としるしを空にし、更新した人と日を書く（予約の欄は残す）', async () => {
    await cancelResult(EMP, YEAR, 'bs000002', TODAY);
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(clearedOf(row)).toEqual(
      ['checkup_emp_id', 'checkup_emp_nm', 'checkup_date', 'agency_type', 'agency_kubun', 'agency_name', 'checkuped_f', 'ajusted_f', 'reported_f', 'result_input_date'].sort(),
    );
    expect(row).toMatchObject({ nend: 2026, emp_id: EMP, upd_date: '2026/12/09', upd_id: 'bs000002' });
    expect(Object.keys(row)).toHaveLength(14);
    for (const kept of ['reserved_f', 'checkup_due_date', 'agency_name_reserv', 'checkup_course_reserv', 'spouse_checkup']) {
      expect(row).not.toHaveProperty(kept);
    }
  });
});

// ---------------------------------------------------------------- 配偶者

describe('配偶者の受診の登録・取り消し', () => {
  test('配偶者の受診の登録は、配偶者の欄だけを書く（本人の予約・受診の欄には触れない）', async () => {
    await saveSpouse(spouse());
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(row).toEqual({
      nend: 2026,
      emp_id: EMP,
      spouse_checkup_emp_id: EMP,
      spouse_checkup_emp_nm: '見本 太郎',
      spouse_checkup: '1',
      spouse_checkup_date: '2027/02/03',
      spouse_agency_type: '直営',
      spouse_agency_kubun: '2',
      spouse_agency_name: '見本第二保健センター',
      spouse_nm: '見本 花子',
      spouse_ajusted_f: '1',
      spouse_result_input_date: '2026/12/09',
      upd_date: '2026/12/09',
      upd_id: EMP,
    });
  });

  test('配偶者の受診の取り消しは、配偶者の欄を空にする。配偶者の名前は残す', async () => {
    await cancelSpouse(EMP, YEAR, EMP, TODAY);
    const { row, where } = theUpdate();
    expect(where).toBe(ONE_ROW);
    expect(clearedOf(row)).toEqual(
      [
        'spouse_checkup_emp_id',
        'spouse_checkup_emp_nm',
        'spouse_checkup_date',
        'spouse_agency_type',
        'spouse_agency_kubun',
        'spouse_agency_name',
        'spouse_checkup',
        'spouse_ajusted_f',
        'spouse_result_input_date',
      ].sort(),
    );
    expect(row).toMatchObject({ nend: 2026, emp_id: EMP, upd_date: '2026/12/09', upd_id: EMP });
    expect(Object.keys(row)).toHaveLength(13);
    for (const kept of ['spouse_nm', 'checkuped_f', 'checkup_date', 'reserved_f']) {
      expect(row).not.toHaveProperty(kept);
    }
  });
});

// ---------------------------------------------------------------- 行を選ぶ条件と、断るとき

describe('書く行を選ぶ条件と、断るとき', () => {
  const writes: [string, (empId: string, year: string) => Promise<void>][] = [
    ['予約の登録', (empId, year) => insertReservation(reservation({ person: { ...PERSON, empId }, year }))],
    ['予約の更新', (empId, year) => updateReservation(reservation({ person: { ...PERSON, empId }, year }))],
    ['予約の取り消し', (empId, year) => cancelReservation(empId, year)],
    ['受診の登録', (empId, year) => saveResult(result({ empId, year }))],
    ['受診の取り消し', (empId, year) => cancelResult(empId, year, EMP, TODAY)],
    ['配偶者の受診の登録', (empId, year) => saveSpouse(spouse({ empId, year }))],
    ['配偶者の受診の取り消し', (empId, year) => cancelSpouse(empId, year, EMP, TODAY)],
  ];

  test.each(writes)('%s: 行を選ぶのは受診者（登録した人ではない）。社員番号の字は SQL として効かないように逃がす', async (_name, write) => {
    await write("x' or '1'='1", YEAR);
    const { row, where } = theUpdate();
    expect(where).toBe("nend = 2026 and emp_id = 'x\\' or \\'1\\'=\\'1'");
    expect(row.emp_id).toBe("x' or '1'='1"); // 行の値は、そのまま（SQL ではない）
  });

  test.each(writes)('%s: 年度が 4 桁の数でなければ、トランザクションを始めずに断る', async (_name, write) => {
    for (const year of ['', '26', '20266', '2026 or 1=1', '２０２６']) {
      await expect(write(EMP, year)).rejects.toThrow('受診年度が正しくありません');
    }
    expect(inTransaction).not.toHaveBeenCalled();
  });

  test.each(writes)('%s: 1 行も変わらなければ（健診の行がない）、トランザクションの中で投げる', async (_name, write) => {
    affected = 0;
    await expect(write(EMP, YEAR)).rejects.toThrow(NOT_FOUND);
    expect(transactions).toHaveLength(1);
    expect(transactions[0].updates).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- 本物のトランザクションの口で

describe('トランザクション（session/write.ts の inTransaction をそのまま使う）', () => {
  /** 口を呼んだ順 */
  let steps: string[] = [];
  const COLUMNS = ['nend', 'emp_id', 'reserved_f', 'checkup_due_date', 'agency_name_reserv', 'upd_id'].map((col_id) => ({ tbl_no: 3, col_id, col_tp: 'item' }));

  beforeEach(() => {
    steps = [];
    const actual = jest.requireActual<typeof import('../server/ezcraft/session/write')>('../server/ezcraft/session/write');
    m(inTransaction).mockImplementation(actual.inTransaction);
    m(execSql).mockImplementation(async (q: { text: string }) => {
      if (q.text === 'select #ezc_user_info') return { id: 'USR1', organization_id: 'ORG-1' };
      if (q.text.startsWith('select * from ez_table')) return [{ tbl_no: 3, tbl_tp: 'Table', tbl_id: 'mc_checkup' }];
      if (q.text.startsWith('select * from ez_column')) return COLUMNS;
      return [];
    });
    m(transaction).mockImplementation(async (op: string, transId: number | null) => {
      steps.push(`${op} ${transId ?? '-'}`);
      return { affectedRows: 0, transId: op === 'beginTrans' ? 42 : transId, autoNum: null };
    });
    m(postWrite).mockImplementation(async (op: string) => {
      steps.push(op);
      return { affectedRows: affected, transId: 42, autoNum: null };
    });
  });

  test('始める → update を 1 回 → commit。update は、そのトランザクションの番号と条件を付けて、健診の画面から送る', async () => {
    await updateReservation(reservation());
    expect(steps).toEqual(['beginTrans -', 'update', 'commit 42']);
    const [op, plain, sealed, screen] = m(postWrite).mock.calls[0] as [string, [string, string][], { name: string; text: string }, unknown];
    expect(op).toBe('update');
    expect(screen).toEqual(HEALTH_MAIN);
    const fields = new Map(plain);
    expect(fields.get('whe')).toBe(ONE_ROW);
    expect(fields.get('transId')).toBe('42');
    expect(JSON.parse(fields.get('tbl_obj') ?? '{}')).toMatchObject({ tblId: 'mc_checkup', orgId: 'ORG-1', usrId: 'USR1' });
    expect(sealed.name).toBe('upd_data');
    // 1 行だけ。表の定義にある列だけを送る
    expect(JSON.parse(sealed.text)).toEqual([{ nend: 2026, emp_id: EMP, reserved_f: '1', checkup_due_date: '2027/01/15', agency_name_reserv: '見本保健センター', upd_id: EMP }]);
    for (const call of m(transaction).mock.calls) expect(call[2]).toEqual(HEALTH_MAIN);
  });

  test('健診の行がなければ（1 行も変わらない）、commit せずに rollBack して断る', async () => {
    affected = 0;
    await expect(cancelReservation(EMP, YEAR)).rejects.toThrow(NOT_FOUND);
    expect(steps).toEqual(['beginTrans -', 'update', 'rollBack 42']);
  });

  test('年度が正しくなければ、表の定義も読まず、何も送らない', async () => {
    await expect(saveResult(result({ year: 'abcd' }))).rejects.toThrow('受診年度が正しくありません');
    expect(steps).toEqual([]);
    expect(execSql).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- 知らせのメール

describe('知らせのメールの宛先', () => {
  const ADDRS = {
    mailsend_f0: '1',
    email_addr: 'self@example.com',
    mailsend_f1: '1',
    email_addr1: 'boss1@example.com',
    mailsend_f2: '0',
    email_addr2: 'boss2@example.com',
    mailsend_f3: '1',
    email_addr3: '',
  };
  const ADMINS = [{ email_addr: 'admin1@example.com' }, { email_addr: '' }, { email_addr: 'admin2@example.com' }];
  const sent = () => m(sendMail).mock.calls.map(([mail]) => mail);

  test('本人と上長のうち「送る」の人を To に、人事担当を Cc に。「送らない」の人・アドレスのない人は入れない', async () => {
    serveRows({ v_mc_getmailaddr: [ADDRS], v_mc_checkup_admin: ADMINS });
    await sendHealthMail(EMP, YEAR, TODAY, '件名の見本', '本文の見本');
    expect(sent()).toEqual([{ to: ['self@example.com', 'boss1@example.com'], cc: ['admin1@example.com', 'admin2@example.com'], subject: '件名の見本', text: '本文の見本' }]);
    expect(m(sendMail).mock.calls[0][1]).toEqual(HEALTH_MAIN);
  });

  test('宛先は、その年度のその社員のものを引く。人事担当は、今日が期間の中で、権限 9 で「送る」の人', async () => {
    await sendHealthMail("x'y", YEAR, TODAY, '件名', '本文');
    const [addrs, admins] = queries();
    expect(addrs).toContain('from v_mc_getmailaddr where nend = ');
    expect(addrs).toContain("emp_id = 'x\\'y'");
    expect(admins).toContain("from v_mc_checkup_admin where start_date <= '2026/12/09' and end_date >= '2026/12/09' and kengen_kbn = '9' and mailsend_f = '1'");
    for (const [, options] of m(getData).mock.calls) expect(options).toEqual({ screen: HEALTH_MAIN });
  });

  test('To がだれもいなければ、人事担当を To にも入れる', async () => {
    serveRows({ v_mc_getmailaddr: [{ ...ADDRS, mailsend_f0: '0', mailsend_f1: '0', mailsend_f3: '0' }], v_mc_checkup_admin: ADMINS });
    await sendHealthMail(EMP, YEAR, TODAY, '件名', '本文');
    expect(sent()[0]).toMatchObject({ to: ['admin1@example.com', 'admin2@example.com'], cc: ['admin1@example.com', 'admin2@example.com'] });
  });

  test('宛先の行がなくても、人事担当には送る', async () => {
    serveRows({ v_mc_checkup_admin: [{ email_addr: 'admin1@example.com' }] });
    await sendHealthMail(EMP, YEAR, TODAY, '件名', '本文');
    expect(sent()[0]).toMatchObject({ to: ['admin1@example.com'], cc: ['admin1@example.com'] });
  });

  test('宛先を読めなければ、メールの口は呼ばない', async () => {
    m(getData).mockRejectedValue(new Error('読めない'));
    await expect(sendHealthMail(EMP, YEAR, TODAY, '件名', '本文')).rejects.toThrow('読めない');
    expect(sendMail).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- 読んだ行をアプリの形に直す

describe('読み込み', () => {
  const PERSON_ROW = { emp_cd: EMP, last_nm: '見本', first_nm: '太郎', honbu_nm: '見本本部', dept_nm: '見本チーム', internal_dept_cd: 'D0100' };
  const CHECKUP_ROW = {
    reserved_f: '1',
    checkuped_f: 1,
    ajusted_f: '2',
    reported_f: 1,
    checkup_course: 'A',
    checkup_course_reserv: 'B',
    checkup_due_date: '2027/01/15',
    agency_kubun_reserv: '1',
    agency_name_reserv: ' 見本保健センター ',
    // DB の日付を、サーバーが UTC の時刻にして返したもの（日本の 1 月 20 日）
    checkup_date: '2027-01-19T15:00:00.000Z',
    agency_kubun: 3,
    agency_name: '見本クリニック',
    marital_sts: '1',
    spouse_checkup: '1',
    spouse_checkup_date: '2027-02-03',
    spouse_agency_kubun: '9', // 知らない種別
    spouse_agency_name: null,
    spouse_nm: '見本 花子',
    tjk_dependent: '1',
    spouse_ajusted_f: '2',
  };

  test('最初の画面: 受付中の年度は今日で引き、新しい年度を先に。年度でない値と、文のないお知らせは出さない', async () => {
    serveRows({
      mc_checkup_nend: [{ nend: 2026 }, { nend: '2027' }, { nend: null }, { nend: 'x' }],
      mc_checkup_notice: [
        { notice_class: '重要', notice_date: '2026/12/01', notice: ' 見本のお知らせ ' },
        { notice_class: '', notice_date: '日付でない', notice: '日付の読めないお知らせ' },
        { notice_class: '重要', notice_date: '2026/11/01', notice: '' },
      ],
    });
    const home = await fetchHealthHome(TODAY);
    expect(home.years).toEqual(['2027', '2026']);
    expect(home.notices).toEqual([
      { kind: '重要', date: '2026-12-01', text: '見本のお知らせ' },
      { kind: '', date: '日付でない', text: '日付の読めないお知らせ' },
    ]);
    expect(queries()[0]).toBe("select nend from mc_checkup_nend where mc_start_date <= '2026/12/09' and mc_end_date >= '2026/12/09'");
    expect(queries()[1]).toContain('ORDER BY notice_date DESC LIMIT 5');
  });

  test('配偶者がいるか: 健診の行がなければ null。しるしが 1 のときだけ「いる」', async () => {
    expect(await fetchMarried(EMP, YEAR)).toBeNull();
    serveRows({ mc_checkup: [{ marital_sts: '1' }] });
    expect(await fetchMarried(EMP, YEAR)).toBe(true);
    serveRows({ mc_checkup: [{ marital_sts: '0' }] });
    expect(await fetchMarried(EMP, YEAR)).toBe(false);
    serveRows({ mc_checkup: [{ marital_sts: null }] });
    expect(await fetchMarried(EMP, YEAR)).toBe(false);
    expect(queries()[0]).toBe("select marital_sts from mc_checkup where emp_id = 'bs000001' and nend = 2026");
    await expect(fetchMarried(EMP, '2026;')).rejects.toThrow('受診年度が正しくありません');
  });

  test('所属は、予約は期間 ID で、受診と配偶者は年度で絞る。健診の行は年度と社員で引く', async () => {
    await fetchCheckupForm(EMP, YEAR, { termId: '262' });
    expect(queries()).toEqual([
      "select * from v_mc_getDept2 where emp_cd = 'bs000001' and term_id = 262",
      "select * from mc_checkup where emp_id = 'bs000001' and nend = 2026",
      'select start_date, end_date from mc_checkup_nend where nend = 2026',
    ]);
    m(getData).mockClear();
    await fetchCheckupForm(EMP, YEAR, { year: true });
    expect(queries()[0]).toBe("select * from v_mc_getDept2 where emp_cd = 'bs000001' and nend = 2026");
  });

  test('期間 ID・年度が数でなければ、何も読まずに断る', async () => {
    for (const termId of ['', '26', '2622', '26a', '262 or 1=1']) {
      await expect(fetchCheckupForm(EMP, YEAR, { termId })).rejects.toThrow('期間 ID が正しくありません');
    }
    await expect(fetchCheckupForm(EMP, 'abcd', { year: true })).rejects.toThrow('受診年度が正しくありません');
    expect(getData).not.toHaveBeenCalled();
  });

  test('所属・健診の行・年度の期間がなければ、その欄は null', async () => {
    expect(await fetchCheckupForm(EMP, YEAR, { year: true })).toEqual({ person: null, checkup: null, period: null });
    // 期間は、始めと終わりの両方が読めたときだけ
    serveRows({ mc_checkup_nend: [{ start_date: '2026/04/01', end_date: null }] });
    expect((await fetchCheckupForm(EMP, YEAR, { year: true })).period).toBeNull();
  });

  test('所属と健診の行をアプリの形に直す（名前は全角の空白でつなぐ。日付は日本の暦の日。知らない種別は空）', async () => {
    serveRows({ v_mc_getDept2: [PERSON_ROW], mc_checkup: [CHECKUP_ROW], mc_checkup_nend: [{ start_date: '2026/04/01', end_date: '2027-03-30T15:00:00.000Z' }] });
    const form = await fetchCheckupForm(EMP, YEAR, { year: true });
    expect(form.person).toEqual(PERSON);
    expect(form.period).toEqual({ start: '2026-04-01', end: '2027-03-31' });
    expect(form.checkup).toEqual({
      year: YEAR,
      reserved: true,
      checkedUp: true,
      adjusted: '2',
      reported: '1',
      course: 'B', // 予約の健診種別が先
      dueDate: '2027-01-15',
      reserveAgencyKind: '1',
      reserveAgencyName: '見本保健センター',
      checkupDate: '2027-01-20',
      agencyKind: '3',
      agencyName: '見本クリニック',
      married: true,
      spouse: { registered: true, date: '2027-02-03', agencyKind: '', agencyName: '', name: '見本 花子', dependent: '1', adjusted: '2' },
    });
  });

  test('予約の健診種別がなければ、割り当ての健診種別。どちらも知らない値なら空。空の行は「まだ何もない」', async () => {
    serveRows({ mc_checkup: [{ ...CHECKUP_ROW, checkup_course_reserv: '' }] });
    expect((await fetchCheckupForm(EMP, YEAR, { year: true })).checkup?.course).toBe('A');
    serveRows({ mc_checkup: [{ ...CHECKUP_ROW, checkup_course_reserv: 'Z', checkup_course: 'a' }] });
    expect((await fetchCheckupForm(EMP, YEAR, { year: true })).checkup?.course).toBe('');
    serveRows({ mc_checkup: [{}] });
    expect((await fetchCheckupForm(EMP, YEAR, { year: true })).checkup).toEqual({
      year: YEAR,
      reserved: false,
      checkedUp: false,
      adjusted: '',
      reported: '',
      course: '',
      dueDate: '',
      reserveAgencyKind: '',
      reserveAgencyName: '',
      checkupDate: '',
      agencyKind: '',
      agencyName: '',
      married: false,
      spouse: { registered: false, date: '', agencyKind: '', agencyName: '', name: '', dependent: '', adjusted: '' },
    });
  });
});
