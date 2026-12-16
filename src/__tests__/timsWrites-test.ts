// 勤怠・申請・承認で DB に書く物（どの表に・どの順で・どの行・どの条件で）とメールを写し取り、変わっていないかを見る。
// 読む関数は見本を返すように差し替え、書き込みの口（inTransaction の Writer）は呼ばれた中身を覚えるだけにする。
// 書く列の組み立てを動かしたときに、送る物が 1 つも変わっていないことをこの写しで確かめる。
import { japanInstant } from '../core/clock';
import { getData } from '../server/ezcraft/session/client';
import { inTransaction, type Writer } from '../server/ezcraft/session/write';
import * as common from '../server/ezcraft/tims/common';
import * as day from '../server/ezcraft/tims/day';
import * as month from '../server/ezcraft/tims/month';
import * as apply from '../server/ezcraft/tims/apply';
import { applyMonth, deleteDay, saveDay, type DayForm } from '../attendance/timsSource';
import { loadTimsMe } from '../employee/employeeSource';
import { monthTotalsOf, type DayDraft } from '../attendance/timsRules';
import { approveApply, cancelApply, rejectApply, submitApply } from '../apply/applySource';
import type { ApplyDraft } from '../apply/applyRules';
import { bulkApprove, decideMonth } from '../approval/approvalSource';
import type { AttendanceMonth, CalendarDay, DayRecord, MonthSummary, TimsPerson, WorkApply } from '../models/attendance';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../server/ezcraft/session/client', () => ({ ...jest.requireActual('../server/ezcraft/session/client'), getData: jest.fn() }));
jest.mock('../server/ezcraft/session/write', () => ({ ...jest.requireActual('../server/ezcraft/session/write'), inTransaction: jest.fn() }));
jest.mock('../server/ezcraft/tims/common', () => ({
  ...jest.requireActual('../server/ezcraft/tims/common'),
  fetchTimsPerson: jest.fn(),
  companyHolidays: jest.fn(),
  fetchSpecials: jest.fn(),
  fetchFurikyu: jest.fn(),
  sendTimsMail: jest.fn(),
}));
jest.mock('../server/ezcraft/tims/day', () => ({
  ...jest.requireActual('../server/ezcraft/tims/day'),
  fetchTimedApplies: jest.fn(),
  hasTransferApply: jest.fn(),
  isApprovedFuriSource: jest.fn(),
  fetchCompDaySource: jest.fn(),
}));
jest.mock('../server/ezcraft/tims/month', () => ({
  ...jest.requireActual('../server/ezcraft/tims/month'),
  fetchMonthRecords: jest.fn(),
  fetchLastApprovedMonth: jest.fn(),
  fetchLeaveInputs: jest.fn(),
  countCompDaysGranted: jest.fn(),
  fetchMonthApplies: jest.fn(),
  fetchMonthApplyNo: jest.fn(),
}));
jest.mock('../server/ezcraft/tims/apply', () => ({
  ...jest.requireActual('../server/ezcraft/tims/apply'),
  fetchApply: jest.fn(),
  fetchMonthApply: jest.fn(),
  fetchMonthStatus: jest.fn(),
  fetchOverlaps: jest.fn(),
  fetchCompGrants: jest.fn(),
  hasHolidayWork: jest.fn(),
  hasAttendance: jest.fn(),
  fetchHoursOfDay: jest.fn(),
  fetchApplyTypes: jest.fn(),
  fetchUsingRecords: jest.fn(),
  fetchFuriBlockers: jest.fn(),
  fetchFuriRecords: jest.fn(),
}));

const m = <T extends (...args: never[]) => unknown>(f: T) => f as unknown as jest.Mock;

// ---------------------------------------------------------------- 見本

const NOW = japanInstant(2026, 12, 9, 10, 30, 15); // 日本の時刻（書く日時は、端末の時間帯によらず日本の時刻）
const SESSION = { username: 'bs000001', demo: false } as const;

function person(empNo: string, name: string, empClass = '一般', extra: Partial<TimsPerson> = {}): TimsPerson {
  const assignment = { deptId: 'D10', deptName: '開発部', empClass, approver1: { empNo: 'bs000002', name: '上司 一' }, approver2: { empNo: 'bs000003', name: '上司 二' } };
  return {
    empNo,
    name,
    kana: 'カナ',
    isValid: true,
    switchDate: '2026-12-05',
    before: { ...assignment, deptId: 'D09', deptName: '旧部' },
    after: assignment,
    isApprover: false,
    email: `${empNo}@example.com`,
    retireDate: null,
    useStartDate: null,
    isAdmin: false,
    dataAll: false,
    ...extra,
  };
}

const ME = person('bs000001', '申請 太郎');
const BOSS1 = person('bs000002', '上司 一', '管理監督者', { isApprover: true });
const BOSS2 = person('bs000003', '上司 二', '管理監督者', { isApprover: true });
const ADMIN = person('bs000009', '管理 者', '管理監督者', { isAdmin: true });
const PEOPLE = [ME, BOSS1, BOSS2, ADMIN];

const none = { from: 0, to: 0 };

function record(date: string, patch: Partial<DayRecord> = {}): DayRecord {
  return {
    date,
    workType: '一般・平日',
    start: 540,
    end: 1080,
    breaks: [{ from: 720, to: 780 }, none, none, none],
    leave1: '',
    leave1Span: none,
    leave2: '',
    leave2Span: none,
    workMinutes: 480,
    overMinutes: 0,
    holidayWork1: 0,
    holidayWork2: 0,
    night1: 0,
    night2: 0,
    isLate: false,
    isEarlyLeave: false,
    isHolidayWork: false,
    remarks: '',
    telework: false,
    ...patch,
  };
}

function workApply(patch: Partial<WorkApply>): WorkApply {
  return {
    applyNo: 501,
    applyDate: '2026-12-01',
    applyTime: '09:00',
    empNo: ME.empNo,
    empName: ME.name,
    kind: '残業',
    title: '2026/12/01_申請 太郎_残業',
    from: '2026-12-01',
    to: null,
    transferDate: null,
    tmFrom: 1080,
    tmTo: 1140,
    reason: '理由',
    remarks: '備考',
    status: '申請中',
    approver1: { empNo: BOSS1.empNo, name: BOSS1.name },
    approve1Date: null,
    approver2: { empNo: BOSS2.empNo, name: BOSS2.name },
    approve2Date: null,
    comment: '',
    workType: '一般・平日',
    deptCode: 'D10',
    deptName: '開発部',
    ...patch,
  };
}

function summary(patch: Partial<MonthSummary> = {}): MonthSummary {
  return {
    exists: true,
    applyNo: 0,
    applyDate: '',
    applyTime: '',
    status: '',
    approver1: null,
    approve1Date: null,
    approver2: null,
    approve2Date: null,
    comment: '',
    empClass: '一般',
    deptId: 'D10',
    deptName: '開発部',
    totals: monthTotalsOf([]),
    paidLeaveRemaining: { days: 0, minutes: 0 },
    compDaysGranted: 0,
    ...patch,
  };
}

// ---------------------------------------------------------------- 書き込みを覚える

type Entry = unknown[];
let log: Entry[] = [];
let autoNum = 900;

function fakeWriter(transId: number): Writer {
  const ok = () => Promise.resolve({ affectedRows: 1, transId, autoNum: null });
  return {
    transId,
    insert: (t, rows) => (log.push(['insert', t, rows]), Promise.resolve({ affectedRows: rows.length, transId, autoNum: ++autoNum })),
    update: (t, row, where) => (log.push(['update', t, row, where.text]), ok()),
    upsert: (t, rows) => (log.push(['upsert', t, rows]), ok()),
    deleteWhere: (t, where) => (log.push(['deleteWhere', t, where.text]), ok()),
    delIns: (t, where, rows) => (log.push(['delIns', t, where.text, rows]), ok()),
  };
}

beforeEach(() => {
  log = [];
  autoNum = 900;
  jest.clearAllMocks();
  m(inTransaction).mockImplementation(async (screen: unknown, tables: readonly string[], work: (w: Writer) => Promise<unknown>) => {
    log.push(['transaction', [...tables]]);
    return work(fakeWriter(77));
  });
  m(getData).mockImplementation(async (q: { text: string }) => {
    // 日の削除で読む、消す前の行
    if (q.text.startsWith('select * from t_attendance where work_dt')) return { rows: [{ work_dt: '2026/12/02', emp_no: ME.empNo, work_tm: 480, remarks: '消す日' }], truncated: false };
    return { rows: [], truncated: false };
  });
  m(common.fetchTimsPerson).mockImplementation(async (empNo: string) => PEOPLE.find((p) => p.empNo === empNo) ?? null);
  m(common.companyHolidays).mockResolvedValue(new Set<string>());
  m(common.fetchSpecials).mockResolvedValue([]);
  m(common.fetchFurikyu).mockResolvedValue([]);
  m(common.sendTimsMail).mockImplementation(async (mail: unknown) => void log.push(['mail', mail]));
  m(day.fetchTimedApplies).mockResolvedValue([]);
  m(day.hasTransferApply).mockResolvedValue(false);
  m(day.isApprovedFuriSource).mockResolvedValue(false);
  m(day.fetchCompDaySource).mockResolvedValue(null);
  m(month.fetchMonthRecords).mockResolvedValue([
    record('2026-12-01', { overMinutes: 60, night2: 30, isLate: true, leave2: '有休（時間単位）', leave2Span: { from: 900, to: 960 } }),
    record('2026-12-05', { workType: '一般・所定休日', isHolidayWork: true, holidayWork1: 480 }),
    record('2026-12-07', { start: 0, end: 0, workMinutes: 0, leave1: '有休', breaks: [none, none, none, none] }),
  ]);
  m(month.fetchLastApprovedMonth).mockResolvedValue('2026-10');
  m(month.fetchLeaveInputs).mockResolvedValue({ grants: [{ expire: '2027-03-31', grantDays: 20, grantHours: 0 }], uses: [{ date: '2026-11-10', kind: '有休', minutes: 480 }], applies: [] });
  m(month.countCompDaysGranted).mockResolvedValue(1);
  m(month.fetchMonthApplies).mockResolvedValue({ applies: [], furiApplies: [] });
  m(month.fetchMonthApplyNo).mockResolvedValue(null);
  m(apply.fetchMonthStatus).mockResolvedValue('');
  m(apply.fetchOverlaps).mockResolvedValue([]);
  m(apply.fetchCompGrants).mockResolvedValue([{ leaveSetId: 1, grantDate: '2026-12-05', expire: '2027-01-31', grantDays: 1, numUse: 0, remaining: 1 }]);
  m(apply.hasHolidayWork).mockResolvedValue(true);
  m(apply.hasAttendance).mockResolvedValue(false);
  m(apply.fetchHoursOfDay).mockResolvedValue(0);
  m(apply.fetchApplyTypes).mockResolvedValue(
    ['残業:frmApply_zangyo', '有休:frmApply_yukyu', '有休（時間単位）:frmApply_yukyu', '代休:frmApply_daikyu', '振休:frmApply_hurikyu', '遅刻:frmApply_chikokuSotai', '早退:frmApply_chikokuSotai', '休日出勤:frmApply_kyuzitu'].map((s, i) => {
      const [type, formId] = s.split(':');
      return { id: i + 1, type, formId, leaveClass: '', timeUnit: type.includes('時間単位') };
    }),
  );
  m(apply.fetchUsingRecords).mockResolvedValue([]);
  m(apply.fetchFuriBlockers).mockResolvedValue([]);
  m(apply.fetchFuriRecords).mockResolvedValue([]);
});

// ---------------------------------------------------------------- 日の登録・削除

const choices = (late: DayForm['choices']['late'] = []): DayForm['choices'] => ({ leave1: [], leave2: [], timeLeaves: [], late });

function dayForm(date: string, workType: string, patch: Partial<DayForm> = {}): DayForm {
  return {
    person: ME,
    date,
    workType,
    empClass: '一般',
    exists: true,
    readOnly: false,
    readOnlyReason: '',
    choices: choices(),
    draft: draft(),
    copyFrom: null,
    lateLabels: [],
    overToApply: 0,
    dayApplies: null,
    ...patch,
  };
}

/** 工数の 1 行（日の登録は、勤務時間と工数の合計が合っていないと書かない） */
const line = (minutes: number) => ({ projectNo: 'P001', projectName: '案件 A', contentId: 'C1', contentName: '設計', telework: false, minutes, remark: '' });

function draft(patch: Partial<DayDraft> = {}): DayDraft {
  return {
    start: 540,
    end: 1170,
    breaks: [{ from: 720, to: 780 }, { from: 1080, to: 1095 }, none, none],
    leave1: '',
    leave1TimeUnit: false,
    leave1Span: none,
    leave2: '',
    leave2Span: none,
    lines: [
      { projectNo: 'P001', projectName: '案件 A', contentId: 'C1', contentName: '設計', telework: true, minutes: 300, remark: 'メモ' },
      { projectNo: 'P002', projectName: '案件 B', contentId: 'C2', contentName: '試験', telework: false, minutes: 135, remark: '' },
    ],
    remarks: '日の備考',
    ...patch,
  };
}

test('平日の登録（休憩・時間単位の休暇 2 つ・遅刻・工数）', async () => {
  const d = draft({ leave1: '有休（時間単位）', leave1TimeUnit: true, leave1Span: { from: 540, to: 600 }, leave2: '看護休暇（時間単位）', leave2Span: { from: 1110, to: 1170 } });
  await saveDay(SESSION, dayForm('2026-12-01', '一般・平日', { choices: choices([{ kind: '遅刻申請', time: 600 }]) }), d, NOW);
  expect(log).toMatchSnapshot();
});

test('所定休日に働いた日の登録（代休を付ける）', async () => {
  await saveDay(SESSION, dayForm('2026-12-05', '一般・所定休日'), draft({ end: 1080, breaks: [{ from: 720, to: 780 }, none, none, none], lines: [line(480)] }), NOW);
  expect(log).toMatchSnapshot();
});

test('法定休日に短く働いた日の登録（代休を外す）', async () => {
  await saveDay(SESSION, dayForm('2026-12-06', '一般・法定休日'), draft({ start: 600, end: 720, breaks: [none, none, none, none], lines: [line(120)] }), NOW);
  expect(log).toMatchSnapshot();
});

test('全日の代休の登録（工数を消し、代休の付与を使ったにする）', async () => {
  m(day.fetchCompDaySource).mockResolvedValue('2026-11-28');
  await saveDay(SESSION, dayForm('2026-12-08', '一般・平日'), draft({ leave1: '代休' }), NOW);
  expect(log).toMatchSnapshot();
});

test('振休を取った日の登録（その日の代休を消す）', async () => {
  await saveDay(SESSION, dayForm('2026-12-09', '一般・平日'), draft({ leave1: '振休' }), NOW);
  expect(log).toMatchSnapshot();
});

test('日の削除', async () => {
  await deleteDay(SESSION, dayForm('2026-12-02', '一般・平日'), NOW);
  expect(log).toMatchSnapshot();
});

// ---------------------------------------------------------------- 勤務表申請

function calendarDay(date: string, patch: Partial<CalendarDay> = {}): CalendarDay {
  return {
    date,
    workType: '一般・平日',
    offDay: false,
    spOffDay: false,
    registered: true,
    unregistered: false,
    label: '通常勤務',
    tone: 'normal',
    hint: '',
    apply: null,
    telework: false,
    lsmartHoliday: false,
    furiTo: null,
    openable: true,
    overApplyMissing: false,
    record: null,
    ...patch,
  };
}

test('勤務表の申請（空いた休日の行を補い、月の行を作り、使わなかった代休を戻し、番号を採る）', async () => {
  m(month.fetchMonthRecords).mockResolvedValue([record('2026-12-01'), record('2026-12-02')]);
  m(month.fetchMonthApplies).mockResolvedValue({ applies: [workApply({ applyNo: 610, kind: '代休', from: '2026-12-10', transferDate: '2026-11-28', status: '承認済' })], furiApplies: [] });
  const target: AttendanceMonth = {
    person: { ...ME, retireDate: '2026-12-30' },
    month: '2026-12',
    days: [
      calendarDay('2026-12-01'),
      calendarDay('2026-12-02'),
      calendarDay('2026-12-05', { offDay: true, workType: '一般・所定休日', registered: false, label: '所定休日' }),
      calendarDay('2026-12-06', { offDay: true, workType: '一般・法定休日', registered: false, label: '法定休日' }),
      calendarDay('2026-12-14', { workType: '休職', registered: false, label: '休職' }),
      calendarDay('2026-12-31', { registered: false, label: '退職' }),
    ],
    summary: summary({ exists: false, deptId: '', deptName: '' }),
    canApply: true,
    readOnly: false,
    healthHours: 0,
    notices: [],
  };
  const result = await applyMonth(SESSION, target, { empNo: BOSS1.empNo, name: BOSS1.name }, null, NOW);
  expect(result).toEqual({ applyNo: 902, mailed: true });
  expect(log).toMatchSnapshot();
});

// ---------------------------------------------------------------- 申請

function applyDraft(patch: Partial<ApplyDraft>): ApplyDraft {
  return { form: 'frmApply_zangyo', kind: '残業', from: '2026-12-01', to: '', transferDate: '', tmFrom: 1080, tmTo: 1140, reason: '理由', remarks: '備考', ...patch };
}

const FIRST = { empNo: BOSS1.empNo, name: BOSS1.name };
const SECOND = { empNo: BOSS2.empNo, name: BOSS2.name };

test.each<[string, Partial<ApplyDraft>, boolean]>([
  ['残業', {}, true],
  ['遅刻', { form: 'frmApply_chikokuSotai', kind: '遅刻', tmFrom: 600, tmTo: 0 }, false],
  ['休日出勤', { form: 'frmApply_kyuzitu', kind: '休日出勤', from: '2026-12-05', tmFrom: 540, tmTo: 1020 }, true],
  ['有休（時間単位）', { form: 'frmApply_yukyu', kind: '有休（時間単位）', from: '2026-12-10', tmFrom: 540, tmTo: 660 }, true],
  ['有休（日）', { form: 'frmApply_yukyu', kind: '有休', from: '2026-12-10', to: '2026-12-11', tmFrom: 0, tmTo: 0 }, true],
  ['代休', { form: 'frmApply_daikyu', kind: '代休', from: '2026-12-10', transferDate: '2026-12-05', tmFrom: 0, tmTo: 0 }, true],
  ['振休', { form: 'frmApply_hurikyu', kind: '振休', from: '2026-12-08', transferDate: '2026-12-05', tmFrom: 0, tmTo: 0 }, false],
])('申請: %s', async (_name, patch, withSecond) => {
  const result = await submitApply(SESSION, ME, applyDraft(patch), FIRST, withSecond ? SECOND : null, NOW);
  expect(result).toEqual({ applyNo: 901, mailed: true });
  expect(log).toMatchSnapshot();
});

describe('申請を止める場合（何も書かない）', () => {
  const writes = () => log.filter(([op]) => op !== 'transaction');

  test.each<[string, Partial<ApplyDraft>, () => void, string]>([
    ['代休: 休日出勤がない', { form: 'frmApply_daikyu', kind: '代休', from: '2026-12-10', transferDate: '2026-12-05' }, () => m(apply.hasHolidayWork).mockResolvedValue(false), '休日出勤日を入力してください'],
    ['代休: 期限（翌月の末日）を過ぎた', { form: 'frmApply_daikyu', kind: '代休', from: '2027-02-01', transferDate: '2026-12-05' }, () => undefined, '休暇取得日が有効期限を超えています'],
    [
      '代休: 付与をもう使った',
      { form: 'frmApply_daikyu', kind: '代休', from: '2026-12-10', transferDate: '2026-12-05' },
      () => m(apply.fetchCompGrants).mockResolvedValue([{ leaveSetId: 1, grantDate: '2026-12-05', expire: '2027-01-31', grantDays: 1, numUse: 1, remaining: 0 }]),
      'すでに申請されています',
    ],
    ['振休: 休日出勤日から 7 日を過ぎた', { form: 'frmApply_hurikyu', kind: '振休', from: '2026-12-14', transferDate: '2026-12-05' }, () => undefined, '７日以内のみ選択可能です'],
    ['振休: もう出勤した日', { form: 'frmApply_hurikyu', kind: '振休', from: '2026-12-08', transferDate: '2026-12-05' }, () => m(apply.hasAttendance).mockResolvedValue(true), '既に出勤済み'],
    ['有休: 残りが足りない', { form: 'frmApply_yukyu', kind: '有休', from: '2026-12-10', to: '2026-12-11' }, () => m(month.fetchLeaveInputs).mockResolvedValue({ grants: [], uses: [], applies: [] }), '残数不足'],
    ['有休（時間単位）: 1 日 8 時間を超える', { form: 'frmApply_yukyu', kind: '有休（時間単位）', from: '2026-12-10', tmFrom: 540, tmTo: 660 }, () => m(apply.fetchHoursOfDay).mockResolvedValue(7), '１日時間数を超えています'],
    ['有休（時間単位）: 1 時間単位でない', { form: 'frmApply_yukyu', kind: '有休（時間単位）', from: '2026-12-10', tmFrom: 540, tmTo: 570 }, () => undefined, '１時間単位で入力してください'],
    ['勤務表を出した月', {}, () => m(apply.fetchMonthStatus).mockResolvedValue('申請中'), '勤務表申請中のため'],
    ['残業: 休日を選んだ', { from: '2026-12-05' }, () => undefined, '対象日に休日が選択されています'],
  ])('%s', async (_name, patch, setUp, message) => {
    setUp();
    await expect(submitApply(SESSION, ME, applyDraft(patch), FIRST, SECOND, NOW)).rejects.toThrow(message);
    expect(writes()).toEqual([]);
  });

  test('取消: 権限がなければ、遅刻の印を外す前に止める', async () => {
    m(apply.fetchApply).mockResolvedValue(workApply({ applyNo: 540, empNo: 'bs000077', kind: '遅刻', tmFrom: 600, tmTo: 0 }));
    m(common.fetchTimsPerson).mockImplementation(async (empNo: string) => PEOPLE.find((p) => p.empNo === empNo) ?? person(empNo, 'ほか 花子'));
    m(apply.fetchUsingRecords).mockResolvedValue([record('2026-12-01', { isLate: true })]);
    await expect(cancelApply(SESSION, 540, ME, '間違えた', NOW)).rejects.toThrow('取消権限がない');
    expect(writes()).toEqual([]);
  });

  test('取消: 勤務表に使われた休暇は、外すまで止める', async () => {
    m(apply.fetchApply).mockResolvedValue(workApply({ applyNo: 541, kind: '有休', from: '2026-12-07', tmFrom: 0, tmTo: 0 }));
    m(apply.fetchUsingRecords).mockResolvedValue([record('2026-12-07', { leave1: '有休' })]);
    await expect(cancelApply(SESSION, 541, ME, '間違えた', NOW)).rejects.toThrow('2026/12/07の勤務表に有休が登録されています');
    expect(writes()).toEqual([]);
  });
});

test('日の登録: 代休を申請した休日出勤日は、代休が付かない時間に減らせない', async () => {
  m(day.hasTransferApply).mockResolvedValue(true);
  await expect(saveDay(SESSION, dayForm('2026-12-05', '一般・所定休日'), draft({ start: 600, end: 720, breaks: [none, none, none, none], lines: [line(120)] }), NOW)).rejects.toThrow('代休申請の元日のため');
  expect(log.filter(([op]) => op !== 'transaction')).toEqual([]);
});

test('日の登録: 入力の確かめを通らない値は、画面でない入口から呼ばれても書かない', async () => {
  await expect(saveDay(SESSION, dayForm('2026-12-01', '一般・平日'), draft({ lines: [] }), NOW)).rejects.toThrow('プロジェクトを1行以上入れてください');
  expect(log).toEqual([]);
});

test('日の登録: 申請より長い時間休は止める', async () => {
  m(day.fetchTimedApplies).mockResolvedValue([{ kind: '有休（時間単位）', from: 540, to: 600 }]);
  await expect(saveDay(SESSION, dayForm('2026-12-01', '一般・平日'), draft({ leave1: '有休（時間単位）', leave1TimeUnit: true, leave1Span: { from: 540, to: 660 } }), NOW)).rejects.toThrow('申請した時間を超えた');
  expect(log.filter(([op]) => op !== 'transaction')).toEqual([]);
});

// ---------------------------------------------------------------- メールは書き込みが済んでから

describe('お知らせのメールは、書き込みが済んでから（commit のあと）送る', () => {
  /** トランザクションの終わり（commit）も覚える */
  const withCommit = () =>
    m(inTransaction).mockImplementation(async (screen: unknown, tables: readonly string[], work: (w: Writer) => Promise<unknown>) => {
      const result = await work(fakeWriter(77));
      log.push(['commit']);
      return result;
    });
  const order = () => log.map(([op]) => op).filter((op) => op === 'commit' || op === 'mail');

  test('申請・承認・却下・取消・勤務表の承認: commit のあとに 1 通。送れたら mailed は true', async () => {
    withCommit();
    expect(await submitApply(SESSION, ME, applyDraft({}), FIRST, null, NOW)).toEqual({ applyNo: 901, mailed: true });
    expect(order()).toEqual(['commit', 'mail']);
    for (const decide of [approveApply, rejectApply, cancelApply]) {
      log = [];
      m(apply.fetchApply).mockResolvedValue(workApply({}));
      expect(await decide(SESSION, 501, BOSS1, '一言', NOW)).toEqual({ mailed: true });
      expect(order()).toEqual(['commit', 'mail']);
    }
    log = [];
    m(apply.fetchMonthApply).mockResolvedValue(monthApply());
    expect(await decideMonth(SESSION, 700, BOSS1, false, '', NOW)).toEqual({ mailed: true });
    expect(order()).toEqual(['commit', 'mail']);
  });

  test('メールを送れなくても投げない（書き込みは済んでいる。投げると、入り直した画面が同じ書き込みをもう一度する）。mailed は false', async () => {
    withCommit();
    // ログインの切れでも同じ（http の SessionExpiredError）
    const { SessionExpiredError } = jest.requireActual('../server/http');
    m(common.sendTimsMail).mockRejectedValueOnce(new Error('送れない')).mockRejectedValueOnce(new SessionExpiredError()).mockRejectedValue(new Error('送れない'));
    expect(await submitApply(SESSION, ME, applyDraft({}), FIRST, null, NOW)).toEqual({ applyNo: 901, mailed: false });
    m(apply.fetchApply).mockResolvedValue(workApply({}));
    expect(await approveApply(SESSION, 501, BOSS1, '', NOW)).toEqual({ mailed: false });
    expect(await rejectApply(SESSION, 501, BOSS1, '理由', NOW)).toEqual({ mailed: false });
    m(apply.fetchMonthApply).mockResolvedValue(monthApply());
    expect(await decideMonth(SESSION, 700, BOSS1, true, '直してください', NOW)).toEqual({ mailed: false });
    expect(log.filter(([op]) => op === 'commit')).toHaveLength(4);
  });

  test('承認者のメールアドレスが分からなければ、申請を出さない（書き込みを確定しない）', async () => {
    withCommit();
    m(common.fetchTimsPerson).mockResolvedValue(null);
    await expect(submitApply(SESSION, ME, applyDraft({}), FIRST, null, NOW)).rejects.toThrow('メール送信に失敗しました');
    expect(order()).toEqual([]);
  });
});

// ---------------------------------------------------------------- 承認・却下・取消

test('1 人目の承認（2 人目に承認依頼）', async () => {
  m(apply.fetchApply).mockResolvedValue(workApply({}));
  await approveApply(SESSION, 501, BOSS1, '一言', NOW);
  expect(log).toMatchSnapshot();
});

test('管理者が 1 人目を承認（承認者を置き換える）', async () => {
  m(apply.fetchApply).mockResolvedValue(workApply({ approver2: { empNo: BOSS1.empNo, name: BOSS1.name } }));
  await approveApply(SESSION, 501, ADMIN, '', NOW);
  expect(log).toMatchSnapshot();
});

test('振休の最後の承認（振替元と振替先の日と月を直し、代休を消す）', async () => {
  m(apply.fetchApply).mockResolvedValue(workApply({ applyNo: 520, kind: '振休', from: '2026-12-08', transferDate: '2026-12-05', approve1Date: '2026-12-02', tmFrom: 0, tmTo: 0 }));
  m(apply.fetchFuriRecords).mockResolvedValue([
    { record: record('2026-12-05', { workType: '一般・所定休日', workMinutes: 480 }), empClass: '一般' },
    { record: record('2026-12-08', { workMinutes: 510 }), empClass: '' },
  ]);
  m(common.fetchFurikyu).mockResolvedValue([{ from: '2026-12-08', transfer: '2026-12-05' }]);
  await approveApply(SESSION, 520, BOSS2, '', NOW);
  expect(log).toMatchSnapshot();
});

test('代休の却下（付与を戻す）', async () => {
  m(apply.fetchApply).mockResolvedValue(workApply({ applyNo: 530, kind: '代休', from: '2026-12-10', transferDate: '2026-12-05', tmFrom: 0, tmTo: 0 }));
  await rejectApply(SESSION, 530, BOSS1, '日を変えてください', NOW);
  expect(log).toMatchSnapshot();
});

test('勤務表に使われた遅刻の取消（印を外して月を直す）', async () => {
  m(apply.fetchApply).mockResolvedValue(workApply({ applyNo: 540, kind: '遅刻', tmFrom: 600, tmTo: 0 }));
  m(apply.fetchUsingRecords).mockResolvedValue([record('2026-12-01', { isLate: true })]);
  await cancelApply(SESSION, 540, ME, '間違えた', NOW);
  expect(log).toMatchSnapshot();
});

test('承認済の振休の取消（日と月を直し、代休を付け直す）', async () => {
  m(apply.fetchApply).mockResolvedValue(
    workApply({ applyNo: 550, kind: '振休', from: '2026-12-08', transferDate: '2026-12-05', status: '承認済', approve1Date: '2026-12-02', approve2Date: '2026-12-03', tmFrom: 0, tmTo: 0 }),
  );
  m(apply.fetchFuriRecords).mockResolvedValue([
    { record: record('2026-12-05', { workType: '一般・所定休日', workMinutes: 480 }), empClass: '一般' },
    { record: record('2026-12-08', { workMinutes: 300 }), empClass: '一般' },
  ]);
  await cancelApply(SESSION, 550, ME, '予定が変わった', NOW);
  expect(log).toMatchSnapshot();
});

// ---------------------------------------------------------------- 勤務表の承認・一括承認

const monthApply = (patch: Partial<MonthSummary> = {}) => ({
  month: '2026-11',
  empNo: ME.empNo,
  empName: ME.name,
  summary: summary({ applyNo: 700, status: '申請中', applyDate: '2026-12-01', applyTime: '09:00', approver1: FIRST, approver2: SECOND, comment: '前の一言', ...patch }),
});

test('勤務表の承認（1 人目）', async () => {
  m(apply.fetchMonthApply).mockResolvedValue(monthApply());
  await decideMonth(SESSION, 700, BOSS1, false, '', NOW);
  expect(log).toMatchSnapshot();
});

test('勤務表の却下（2 人目）', async () => {
  m(apply.fetchMonthApply).mockResolvedValue(monthApply({ approve1Date: '2026-12-02' }));
  await decideMonth(SESSION, 700, BOSS2, true, '直してください', NOW);
  expect(log).toMatchSnapshot();
});

test('一括承認（勤務表と申請）', async () => {
  m(apply.fetchMonthApply).mockResolvedValue(monthApply());
  m(apply.fetchApply).mockResolvedValue(workApply({}));
  const items = [
    { applyNo: 700, isMonth: true, title: '勤務表' },
    { applyNo: 501, isMonth: false, title: '残業' },
  ].map((i) => ({ ...i, kind: '', empNo: ME.empNo, empName: ME.name, applyDateTime: '', target: '', time: '', reason: '', status: '申請中' as const, approver1: FIRST, approve1Date: null, approver2: SECOND, approve2Date: null }));
  const result = await bulkApprove(SESSION, items, BOSS1, NOW);
  expect(result).toEqual({ approved: 2, unsentMails: 0 });
  expect(log).toMatchSnapshot();
});

test('勤怠の自分は、ログインのあいだ日ごとに 1 回だけ読む（ログインし直したら読み直す）', async () => {
  const session = { username: ME.empNo, demo: false };
  await loadTimsMe(session, '2026-12-09');
  await loadTimsMe(session, '2026-12-09');
  expect(m(common.fetchTimsPerson)).toHaveBeenCalledTimes(1);
  await loadTimsMe(session, '2026-12-10');
  await loadTimsMe({ ...session }, '2026-12-10');
  expect(m(common.fetchTimsPerson)).toHaveBeenCalledTimes(3);
});
