// チームの有休取得日数: 数える期間・勤務表と申請の境目・並び順（src/approval/teamLeave.ts）と、サーバーに送る条件
// （src/server/ezcraft/tims/team.ts）。読む口（getData）は見本を返す。名前と社員番号は作り物。
import { loadTeamLeave } from '../approval/approvalSource';
import { extraHours, leavePeriod, takenLeave } from '../approval/teamLeave';
import type { Session } from '../auth/login';
import type { TeamLeaveApply, TeamLeaveUse, TeamMember, TimsPerson } from '../models/attendance';
import { getData } from '../server/ezcraft/session/client';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({ ...jest.requireActual('../server/ezcraft/session/client'), getData: jest.fn() }));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;

const TODAY = '2026-12-25';
const THIS_YEAR = leavePeriod(2026, TODAY);
const member = (empNo: string, lastApprovedMonth: string | null = '2026-11', useStartDate: string | null = null): TeamMember => ({ empNo, name: `見本 ${empNo}`, lastApprovedMonth, useStartDate });
const use = (date: string, kind = '有休', minutes = 0, empNo = '100'): TeamLeaveUse => ({ empNo, date, kind, minutes });
const apply = (from: string, to: string | null = null, kind = '有休', minutes = 0, empNo = '100'): TeamLeaveApply => ({ empNo, from, to, kind, minutes });
const taken = (m: TeamMember, uses: TeamLeaveUse[], applies: TeamLeaveApply[], period = THIS_YEAR) => {
  const [r] = takenLeave([m], uses, applies, period);
  return [r.days, r.minutes];
};

describe('数える期間', () => {
  test('今年度は今日まで、前の年度は 3/31 まで', () => {
    expect(THIS_YEAR).toEqual({ from: '2026-04-01', to: '2026-12-25' });
    expect(leavePeriod(2025, TODAY)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(leavePeriod(2025, '2026-03-31')).toEqual({ from: '2025-04-01', to: '2026-03-31' });
  });
});

describe('取得日数', () => {
  test('承認済の勤務表の月までは勤務表、そのあとは申請で数える（同じ日を 2 度数えない）', () => {
    const uses = [use('2026-11-10'), use('2026-12-02')];
    const applies = [apply('2026-11-10'), apply('2026-12-02')];
    expect(taken(member('100'), uses, applies)).toEqual([2, 0]);
    // 勤務表がまだ承認されていない人は、申請だけ
    expect(taken(member('100', null), uses, applies)).toEqual([2, 0]);
    // 申請のあと勤務表から消した有休は、承認済の月なら数えない
    expect(taken(member('100'), [], [apply('2026-11-10')])).toEqual([0, 0]);
  });

  test('月・今日・年度をまたぐ申請は、期間の中の日だけ', () => {
    expect(taken(member('100'), [use('2026-11-30')], [apply('2026-11-30', '2026-12-01')])).toEqual([2, 0]);
    expect(taken(member('100'), [], [apply('2026-12-24', '2026-12-28')])).toEqual([2, 0]);
    expect(taken(member('100', '2026-02'), [], [apply('2026-03-31', '2026-04-02')])).toEqual([2, 0]);
    expect(taken(member('100', '2026-02'), [], [apply('2026-03-31', '2026-04-02')], leavePeriod(2025, TODAY))).toEqual([1, 0]);
  });

  test('前の年度は、勤務表が承認済なら勤務表だけで数える', () => {
    expect(taken(member('100'), [use('2025-04-01'), use('2026-03-31')], [apply('2025-04-01')], leavePeriod(2025, TODAY))).toEqual([2, 0]);
  });

  test('時間単位は日数に入れず、分で足す', () => {
    const uses = [use('2026-05-01'), use('2026-05-08', '有休（時間単位）', 120)];
    expect(taken(member('100'), uses, [apply('2026-12-03', null, '有休（時間単位）', 60)])).toEqual([1, 180]);
    expect(extraHours(0)).toBe('');
    expect(extraHours(180)).toBe('＋3時間');
    expect(extraHours(90)).toBe('＋1時間30分');
  });

  test('承認済の勤務表がない人は、使い始めた月の前まで勤務表で数える', () => {
    expect(taken(member('100', null, '2026-07-01'), [use('2026-06-10'), use('2026-07-10')], [apply('2026-06-10'), apply('2026-07-10')])).toEqual([2, 0]);
  });

  test('取得の少ない順。同じ日数なら時間、それも同じなら社員番号の順。取っていない人も出す', () => {
    const list = takenLeave(
      ['400', '300', '200', '100'].map((n) => member(n)),
      [use('2026-05-01', '有休', 0, '100'), use('2026-05-01', '有休', 0, '200'), use('2026-05-08', '有休（時間単位）', 60, '100'), use('2026-05-01', '有休', 0, '999')],
      [],
      THIS_YEAR,
    );
    expect(list.map((m) => m.empNo)).toEqual(['300', '400', '200', '100']);
  });
});

describe('サーバーの読み取り', () => {
  const session = { username: '900' } as Session;
  const me = { empNo: '900', isAdmin: true } as TimsPerson;
  const answer = (team: Record<string, unknown>[], uses: Record<string, unknown>[] = [], applies: Record<string, unknown>[] = []) =>
    mockedGetData.mockImplementation(async (q) => ({ rows: q.text.includes('TMS_Emp') ? team : q.text.includes('t_attendance') ? uses : applies, truncated: false }));
  const sent = (word: string) => mockedGetData.mock.calls.map(([q]) => q.text.replace(/\s+/g, ' ')).filter((t) => t.includes(word));
  const emp = (n: number, more: Record<string, unknown> = {}) => ({ emp_no: String(n), emp_nm: `見本 ${n}`, last_ym: 202611, retire_dt: null, use_start_dt: null, ...more });
  beforeEach(() => mockedGetData.mockReset());

  test('第1・第2承認者のメンバーを、今日の所属で読む（管理者でも、自分が承認者の人だけ）', async () => {
    answer([emp(100)], [{ emp_no: '100', work_dt: '2026-05-01', leave_tp: '有休', use_tm: 0 }], [{ emp_no: '100', apply_tp: '有休（時間単位）', dt_from: '2026-12-03', dt_to: null, tm_from: 540, tm_to: 660 }]);
    expect(await loadTeamLeave(session, me, 2026, TODAY)).toEqual([{ empNo: '100', name: '見本 100', days: 1, minutes: 120 }]);
    const [team] = sent('TMS_Emp');
    expect(team).toContain("e.is_valid = 1 and e.emp_no <> '900'");
    expect(team).toContain("(e.switch_dt <= '2026/12/25' and (e.auth_id_1st2 = '900' or e.auth_id_2nd2 = '900'))");
    expect(team).toContain("(e.switch_dt is null or e.switch_dt > '2026/12/25') and (e.auth_id_1st1 = '900' or e.auth_id_2nd1 = '900')");
    expect(sent('t_attendance')[0]).toContain("work_dt between '2026/04/01' and '2026/12/25' and emp_no in ('100') and leave_tp1 like '有休%'");
    expect(sent('t_work_apply')[0]).toContain("apply_tp like '有休%' and apply_status = '承認済'");
  });

  test('退職した人は出さない。メンバーがいなければ、有休は読まない', async () => {
    answer([emp(100, { retire_dt: '2026-12-24' })]);
    expect(await loadTeamLeave(session, me, 2026, TODAY)).toEqual([]);
    expect(mockedGetData).toHaveBeenCalledTimes(1);
  });

  test('人数が多いときは、20 人ずつに分けて読む', async () => {
    answer(Array.from({ length: 41 }, (_, i) => emp(100 + i)));
    expect(await loadTeamLeave(session, me, 2026, TODAY)).toHaveLength(41);
    expect(sent('t_attendance')).toHaveLength(3);
    expect(sent('t_work_apply')).toHaveLength(3);
  });
});
