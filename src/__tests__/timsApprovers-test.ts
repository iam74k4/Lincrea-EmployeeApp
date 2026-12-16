// 承認者を選ぶための社員と組織の読み込み（src/server/ezcraft/tims/approvers.ts）: 読む条件（有効な組織と社員だけ）と、行をアプリの形に
// 直す所。読んだものから承認者の候補を決める所（src/attendance/approverRules.ts）まで通して、だれが承認者に選べるかも確かめる。
// 読む口（getData）は見本を返すように差し替える。組織・名前・社員番号は作り物。
import { approverCandidates } from '../attendance/approverRules';
import type { TimsPerson } from '../models/attendance';
import { TIMS_APPLY } from '../server/ezcraft/screens';
import { getData } from '../server/ezcraft/session/client';
import { fetchApproverPool } from '../server/ezcraft/tims/approvers';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({ ...jest.requireActual('../server/ezcraft/session/client'), getData: jest.fn() }));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;

// ---------------------------------------------------------------- 見本

type RawRow = Record<string, unknown>;

/** 組織の木の行（side: 0 は切り替えの前、1 は後） */
const dept = (id: string, parent: string, lvl: number | string, side: number | string): RawRow => ({ dept_id: id, parent_id: parent, lvl, before_after: side });

/** 切り替えの後の木: 会社(1) → 本部(10) → 部(20) → 課(30)。別の本部(11) → 部(21)。前の木は、課(30) が部(21) の下 */
const DEPTS = [
  dept('1', '', 1, 1),
  dept('10', '1', 2, 1),
  dept('20', '10', 3, 1),
  dept('30', '20', 4, 1),
  dept('11', '1', 2, 1),
  dept('21', '11', 3, 1),
  dept('1', '', 1, 0),
  dept('11', '1', 2, 0),
  dept('21', '11', 3, 0),
  dept('30', '21', 4, 0),
];

type EmpPatch = { switchDt?: string | null; classBefore?: string; deptBefore?: string; dataAuth?: string | null };
function emp(no: string, classAfter: string, deptAfter: string, patch: EmpPatch = {}): RawRow {
  return {
    emp_no: no,
    emp_nm: `見本 ${no}`,
    emp_kana: `ミホン ${no}`,
    switch_dt: patch.switchDt === undefined ? '2026/10/01' : patch.switchDt,
    emp_class1: patch.classBefore ?? classAfter,
    emp_class2: classAfter,
    dept_id1: patch.deptBefore ?? deptAfter,
    dept_nm1: `前の組織 ${patch.deptBefore ?? deptAfter}`,
    dept_id2: deptAfter,
    dept_nm2: `組織 ${deptAfter}`,
    data_auth: patch.dataAuth ?? '',
  };
}

const EMPS = [
  emp('100', '一般', '30'), // 申請する人
  emp('200', '管理監督者', '30'), // 同じ課の管理監督者
  emp('300', '管理監督者', '20'), // 上の部
  emp('400', '管理監督者', '10'), // 上の本部
  emp('450', '管理監督者', '1'), // 会社
  emp('500', '管理監督者', '21', { deptBefore: '21' }), // 別の本部の部（前の木では、課の上）
  emp('600', '管理監督者', '20', { dataAuth: 'ALL' }), // 全社を見る人
  emp('700', '一般', '20'), // 上の部の一般の人
  emp('800', '一般', '21'), // 別の本部の一般の人（承認ルートの 2 人目）
  emp('900', '管理監督者', '21', { deptBefore: '20', classBefore: '一般', switchDt: '2027/01/01' }), // 年明けに別の本部へ移り、管理監督者になる人
];

/** SQL の from の表で見分けて、見本の行を返す */
function serve(rows: { switchDt?: unknown; depts?: RawRow[]; emps?: RawRow[]; truncated?: boolean } = {}) {
  mockedGetData.mockImplementation(async (q) => {
    if (/FROM TMS_DeptSwitch /.test(q.text)) return { rows: rows.switchDt === undefined ? [{ switch_dt: '2026/10/01' }] : rows.switchDt === null ? [] : [{ switch_dt: rows.switchDt }], truncated: false };
    if (/FROM TMS_Dept /.test(q.text)) return { rows: rows.depts ?? DEPTS, truncated: false };
    if (/from TMS_Emp /.test(q.text)) return { rows: rows.emps ?? EMPS, truncated: rows.truncated ?? false };
    return { rows: [], truncated: false };
  });
}

/** 申請する人（切り替えの前も後も課 30。承認ルートは 200 と 800） */
function applicant(patch: Partial<TimsPerson> = {}): TimsPerson {
  const assignment = { deptId: '30', deptName: '組織 30', empClass: '一般', approver1: { empNo: '200', name: '見本 200' }, approver2: { empNo: '800', name: '見本 800' } };
  return {
    empNo: '100',
    name: '見本 100',
    kana: 'ミホン 100',
    isValid: true,
    switchDate: '2026-10-01',
    before: { ...assignment, approver1: { empNo: '500', name: '見本 500' }, approver2: null },
    after: assignment,
    isApprover: false,
    email: '',
    retireDate: null,
    useStartDate: null,
    isAdmin: false,
    dataAll: false,
    ...patch,
  };
}

const numbers = (list: { empNo: string }[]) => list.map((c) => c.empNo);

beforeEach(() => {
  mockedGetData.mockReset();
  serve();
});

// ---------------------------------------------------------------- 読む条件

describe('読む条件', () => {
  test('組織も社員も、有効なものだけを読む。社員はかな順。勤怠申請の画面として読む', async () => {
    await fetchApproverPool();
    expect(mockedGetData).toHaveBeenCalledTimes(3);
    const texts = mockedGetData.mock.calls.map(([q]) => q.text);
    expect(texts[0]).toBe('SELECT switch_dt FROM TMS_DeptSwitch WHERE id = 1');
    expect(texts[1]).toBe('SELECT dept_id, parent_id, lvl, before_after FROM TMS_Dept WHERE is_valid = 1 ORDER BY sort_order');
    expect(texts[2]).toMatch(/ from TMS_Emp where is_valid = 1 order by emp_kana$/);
    for (const [, options] of mockedGetData.mock.calls) expect(options.screen).toEqual(TIMS_APPLY);
  });

  test('社員の表から読むのは、候補を決めるのに要る列だけ（メールアドレス・承認ルートは読まない）', async () => {
    await fetchApproverPool();
    const columns = mockedGetData.mock.calls[2][0].text.replace(/^select /, '').replace(/ from TMS_Emp .*$/, '').split(', ');
    expect(columns).toEqual(['emp_no', 'emp_nm', 'emp_kana', 'switch_dt', 'emp_class1', 'emp_class2', 'dept_id1', 'dept_nm1', 'dept_id2', 'dept_nm2', 'data_auth']);
  });

  test('社員の一覧だけは、上限で切られても受け取る（選べる人が減るだけ）。組織の木は、切られたら受け取らない', async () => {
    await fetchApproverPool();
    const [sw, depts, emps] = mockedGetData.mock.calls.map(([, options]) => options.allowPartial);
    expect([sw, depts, emps]).toEqual([undefined, undefined, true]);
    serve({ truncated: true });
    expect((await fetchApproverPool()).employees).toHaveLength(EMPS.length);
  });

  test('画面を閉じたら止められるように、中断の合図をどの読み込みにも渡す', async () => {
    const { signal } = new AbortController();
    await fetchApproverPool({ signal });
    for (const [, options] of mockedGetData.mock.calls) expect(options.signal).toBe(signal);
  });

  test('どれか 1 つでも読めなければ、候補を作らずに投げる', async () => {
    mockedGetData.mockImplementation(async (q) => {
      if (/FROM TMS_Dept /.test(q.text)) throw new Error('読めない');
      return { rows: [], truncated: false };
    });
    await expect(fetchApproverPool()).rejects.toThrow('読めない');
  });
});

// ---------------------------------------------------------------- 行をアプリの形に直す

describe('行をアプリの形に直す', () => {
  test('組織の木は、切り替えの前（0）と後（1）に分ける。段は数にする', async () => {
    serve({
      depts: [dept('1', '', '1', '1'), dept('10', '1', 2, 1), dept(' 30 ', ' 21 ', '4', 0), dept('31', '21', 4, '0'), dept('99', '1', 2, 2), { ...dept('98', '1', 2, 0), before_after: null }],
    });
    const pool = await fetchApproverPool();
    expect(pool.after).toEqual([
      { id: '1', parentId: '', level: 1 },
      { id: '10', parentId: '1', level: 2 },
    ]);
    // 知らないしるし（2）と、しるしが空（null）の行は、どちらにも入れない（ページは before_after = 0 と = 1 の条件で読む）
    expect(pool.before).toEqual([
      { id: '30', parentId: '21', level: 4 },
      { id: '31', parentId: '21', level: 4 },
    ]);
  });

  test('切り替えの日は日付に直す。行がない・読めない日付は null', async () => {
    serve({ switchDt: '2026/10/1' });
    expect((await fetchApproverPool()).switchDate).toBe('2026-10-01');
    serve({ switchDt: '2026-09-30T15:00:00.000Z' }); // サーバーが UTC の時刻にして返した日付（日本の 10 月 1 日）
    expect((await fetchApproverPool()).switchDate).toBe('2026-10-01');
    serve({ switchDt: null });
    expect((await fetchApproverPool()).switchDate).toBeNull();
    serve({ switchDt: '未定' });
    expect((await fetchApproverPool()).switchDate).toBeNull();
  });

  test('社員は、切り替えの前（…1）と後（…2）の所属を分けて持つ。全社を見る人は data_auth が ALL のときだけ', async () => {
    serve({
      emps: [
        emp('900', '管理監督者', '21', { deptBefore: '20', classBefore: '一般', switchDt: '2027/01/01' }),
        emp('600', '管理監督者', '20', { dataAuth: 'ALL' }),
        emp('601', '管理監督者', '20', { dataAuth: 'all' }),
        emp('602', '管理監督者', '20', { dataAuth: 'DEPT' }),
        { emp_no: 603 },
      ],
    });
    const { employees } = await fetchApproverPool();
    expect(employees[0]).toEqual({
      empNo: '900',
      name: '見本 900',
      kana: 'ミホン 900',
      switchDate: '2027-01-01',
      before: { empClass: '一般', deptId: '20', deptName: '前の組織 20' },
      after: { empClass: '管理監督者', deptId: '21', deptName: '組織 21' },
      dataAll: false,
    });
    expect(employees.map((e) => [e.empNo, e.dataAll])).toEqual([
      ['900', false],
      ['600', true],
      ['601', false],
      ['602', false],
      ['603', false],
    ]);
    // 欄のない行は、空の字と null にする（投げない）
    expect(employees[4]).toEqual({
      empNo: '603',
      name: '',
      kana: '',
      switchDate: null,
      before: { empClass: '', deptId: '', deptName: '' },
      after: { empClass: '', deptId: '', deptName: '' },
      dataAll: false,
    });
  });

  test('社員の並びは、読んだ順（かな順）のまま', async () => {
    expect(numbers((await fetchApproverPool()).employees)).toEqual(EMPS.map((e) => e.emp_no));
  });
});

// ---------------------------------------------------------------- だれが承認者に選べるか（読んだものから候補を決める）

describe('だれが承認者に選べるか', () => {
  test('承認ルートの人と、自分の組織と上の組織の管理監督者。全社を見る人・一般の人・別の本部の人は選べない', async () => {
    const pool = await fetchApproverPool();
    const found = approverCandidates(pool, applicant(), '2026-12-09', false);
    // 200（同じ課）・300（部）・400（本部）・450（会社）と、承認ルートの 800（別の本部の一般の人でも、ルートの人は選べる）。
    // 900 は、この日はまだ上の部にいるが、一般（管理監督者になるのは年明け）
    expect(numbers(found)).toEqual(['200', '300', '400', '450', '800']);
    expect(found[0]).toEqual({ empNo: '200', name: '見本 200', kana: 'ミホン 200', deptName: '組織 30' });
  });

  test('社員ごとの切り替えの日より後は、その人の後の所属で決める', async () => {
    const pool = await fetchApproverPool();
    // 900 は 2027-01-01 から別の本部の管理監督者（上の組織ではない）。その前は上の部の一般の人。どちらの日も選べない
    expect(numbers(approverCandidates(pool, applicant(), '2026-12-31', false))).not.toContain('900');
    expect(numbers(approverCandidates(pool, applicant(), '2027-01-01', false))).not.toContain('900');
    // 切り替えの前の所属が管理監督者で上の部なら、切り替えの日の前だけ選べる
    serve({ emps: [...EMPS, emp('950', '一般', '21', { deptBefore: '20', classBefore: '管理監督者', switchDt: '2027/01/01' })] });
    const moved = await fetchApproverPool();
    expect(numbers(approverCandidates(moved, applicant(), '2026-12-31', false))).toContain('950');
    expect(numbers(approverCandidates(moved, applicant(), '2027-01-01', false))).not.toContain('950');
  });

  test('組織の切り替えの日より前の申請は、前の木と、前の所属・前の承認ルートで決める', async () => {
    const pool = await fetchApproverPool();
    // 前の木では、課 30 の上は 部 21 → 本部 11 → 会社 1。承認ルートは 500 だけ
    const found = approverCandidates(pool, applicant(), '2026-09-30', false);
    expect(numbers(found)).toEqual(['200', '450', '500']);
    expect(found.find((c) => c.empNo === '500')?.deptName).toBe('前の組織 21');
  });

  test('選ぶ人が管理者か全社を見る人なら、有効な社員の全員（その日の所属の名前で）', async () => {
    const pool = await fetchApproverPool();
    const found = approverCandidates(pool, applicant(), '2026-12-09', true);
    expect(numbers(found)).toEqual(EMPS.map((e) => e.emp_no));
    expect(found.find((c) => c.empNo === '900')?.deptName).toBe('前の組織 20');
  });

  test('組織の木が輪になっていても止まる。木に自分の組織がなければ、承認ルートの人だけ', async () => {
    serve({ depts: [dept('30', '20', 4, 1), dept('20', '30', 3, 1)] });
    const looped = await fetchApproverPool();
    expect(numbers(approverCandidates(looped, applicant(), '2026-12-09', false))).toEqual(['200', '300', '800']);
    serve({ depts: [] });
    const empty = await fetchApproverPool();
    expect(numbers(approverCandidates(empty, applicant(), '2026-12-09', false))).toEqual(['200', '800']);
  });
});
