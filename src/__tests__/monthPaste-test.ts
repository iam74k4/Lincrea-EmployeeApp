// 勤務表の日の行の文（時刻・状態）と、まとめてコピー（コピー元・コピー先の決まり、pasteDays）、日の登録の「別の日からコピー」で並べる日
import { getData } from '../server/ezcraft/session/client';
import { loadCopySourceDay, loadCopySources, pasteDays } from '../attendance/timsSource';
import { calendarDaysOf, canCopyFrom, canPasteTo, copySourcesOf, dayRowText, packBreaks, projectTotalsOf } from '../attendance/timsRules';
import { DEMO_TIMS_PERSON, demoDayForm, demoMonth } from '../demo/demoAttendance';
import type { DatedProjectLine, DayRecord, WorkApply } from '../models/attendance';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../server/ezcraft/session/client', () => ({
  ...jest.requireActual('../server/ezcraft/session/client'),
  getData: jest.fn(),
}));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;

function record(date: string, patch: Partial<DayRecord> = {}): DayRecord {
  return {
    date,
    workType: '一般・平日',
    start: 540,
    end: 1080,
    breaks: packBreaks([{ from: 720, to: 780 }]),
    leave1: '',
    leave1Span: { from: 0, to: 0 },
    leave2: '',
    leave2Span: { from: 0, to: 0 },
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

function overApply(date: string): WorkApply {
  return {
    applyNo: 1,
    applyDate: date,
    applyTime: '09:00',
    empNo: '1',
    empName: '見本',
    kind: '残業',
    title: '',
    from: date,
    to: null,
    transferDate: null,
    tmFrom: 0,
    tmTo: 0,
    reason: '見本',
    remarks: '',
    status: '申請中',
    approver1: null,
    approve1Date: null,
    approver2: null,
    approve2Date: null,
    comment: '',
    workType: '一般・平日',
    deptCode: '',
    deptName: '',
  };
}

function december(records: DayRecord[], applies: WorkApply[] = []) {
  return calendarDaysOf({
    month: '2026-12',
    empClass: '一般',
    retireDate: null,
    companyHolidays: new Set(),
    specials: [],
    records,
    applies,
    furiApplies: [],
    lsmartHolidays: new Set(),
  });
}

describe('日の行の文', () => {
  const days = december([
    record('2026-12-01'),
    record('2026-12-02', { end: 1110, workMinutes: 510, overMinutes: 30 }),
    record('2026-12-03', { start: 0, end: 0, workMinutes: 0, leave1: '有休' }),
    record('2026-12-04', { isLate: true }),
  ]);
  test('通常勤務は実働、残業は 0 を付けない。時刻は出勤〜退勤', () => {
    expect(dayRowText(days[0])).toEqual({ time: '09:00–18:00', value: '8:00' });
    expect(dayRowText(days[1])).toEqual({ time: '09:00–18:30', value: '残業 0:30' });
  });
  test('全日の休暇は時刻を出さず、休暇の名前のまま。遅刻などの印は残す', () => {
    expect(dayRowText(days[2])).toEqual({ time: '', value: '有休' });
    expect(dayRowText(days[3]).value).toBe('8:00 (遅)');
  });
  test('未登録・休日は、状態の文のまま', () => {
    expect(dayRowText(days[6])).toEqual({ time: '', value: '未登録' }); // 12/7 月
    expect(dayRowText(days[4])).toEqual({ time: '', value: '所定休日' }); // 12/5 土
  });
  test('残業の申請がない日に印を付ける（申請中ならあることにする）', () => {
    expect(days[1].overApplyMissing).toBe(true);
    expect(days[0].overApplyMissing).toBe(false);
    expect(december([record('2026-12-02', { overMinutes: 30 })], [overApply('2026-12-02')])[1].overApplyMissing).toBe(false);
  });
});

describe('別の日からコピーで並べる日', () => {
  const line = (date: string, projectName: string, contentName: string, minutes: number): DatedProjectLine => ({
    date,
    projectNo: '1',
    projectName,
    contentName,
    contentId: '1',
    telework: false,
    minutes,
    remark: '',
  });
  test('写す物（出勤・退勤か工数）がある日を新しい日から並べ、日ごとの時刻と工数を持つ。写す先の日・今日より先の日は出さない', () => {
    const records = [
      record('2026-12-01'),
      record('2026-12-02', { start: 0, end: 0, workMinutes: 0, leave1: '有休' }), // 全日の有休: 写す物がない
      record('2026-12-03', { end: 1140 }),
      record('2026-12-04'), // 写す先の日
      record('2026-12-11'), // 今日より先
    ];
    const lines = [line('2026-12-01', '業務システム開発', '設計', 360), line('2026-12-01', '社内業務', '会議', 120), line('2026-12-08', '保守', '', 60), line('2026-12-04', '保守', '', 480)];
    expect(copySourcesOf(records, lines, '2026-12-04', '2026-12-10')).toEqual([
      // 工数だけの日（出勤・退勤の行がない）も、工数は写せるので出す
      { date: '2026-12-08', start: 0, end: 0, breaks: [], lines: [{ projectName: '保守', contentName: '', minutes: 60 }] },
      { date: '2026-12-03', start: 540, end: 1140, breaks: [{ from: 720, to: 780 }], lines: [] },
      {
        date: '2026-12-01',
        start: 540,
        end: 1080,
        breaks: [{ from: 720, to: 780 }],
        lines: [
          { projectName: '業務システム開発', contentName: '設計', minutes: 360 },
          { projectName: '社内業務', contentName: '会議', minutes: 120 },
        ],
      },
    ]);
  });
  test('デモでは見本の日を並べ、サーバーに聞かない。前回の登録の日も並ぶ', async () => {
    const today = '2026-12-16';
    const target = today;
    const latest = demoDayForm(target, today).copyFrom!;
    const days = await loadCopySources({ username: 'appreview', demo: true }, DEMO_TIMS_PERSON.empNo, latest.slice(0, 7), target, today);
    expect(days.length).toBeGreaterThan(0);
    expect(days[0].date).toBe(latest);
    expect(days.every((d) => d.end > d.start && d.lines.length > 0)).toBe(true);
    expect(days.map((d) => d.date)).toEqual([...days.map((d) => d.date)].sort().reverse());
    // 前回の登録の日は、上に大きく出すために 1 日だけでも読める
    expect(await loadCopySourceDay({ username: 'appreview', demo: true }, DEMO_TIMS_PERSON.empNo, latest)).toEqual(days[0]);
    expect(mockedGetData).not.toHaveBeenCalled();
  });
  test('1 行の要約は、工数をプロジェクトごとにまとめた時間（出てきた順）', () => {
    expect(
      projectTotalsOf([
        { projectName: '業務システム開発', minutes: 240 },
        { projectName: '基盤更改', minutes: 180 },
        { projectName: '業務システム開発', minutes: 60 },
      ]),
    ).toEqual([
      { name: '業務システム開発', minutes: 300 },
      { name: '基盤更改', minutes: 180 },
    ]);
  });
});

describe('まとめてコピー日の決まり', () => {
  const days = december([record('2026-12-01'), record('2026-12-03', { start: 0, end: 0, workMinutes: 0, leave1: '有休' })]);
  test('コピー元は、出勤・退勤を登録した日だけ', () => {
    expect(canCopyFrom(days[0])).toBe(true);
    expect(canCopyFrom(days[1])).toBe(false); // 未登録
    expect(canCopyFrom(days[2])).toBe(false); // 全日の有休
  });
  test('コピー先は勤務日（先の日・登録済みの日も選べる。コピー元・休日・全日の休暇の日は除く）', () => {
    expect(canPasteTo(days[1], '2026-12-01')).toBe(true); // 12/2 未登録
    expect(canPasteTo(days[0], '2026-12-02')).toBe(true); // 12/1 登録済み（上書き）
    expect(canPasteTo(days[2], '2026-12-01')).toBe(false); // 12/3 全日の有休
    expect(canPasteTo(days[4], '2026-12-01')).toBe(false); // 12/5 土
    expect(canPasteTo(days[9], '2026-12-01')).toBe(true); // 12/10
    expect(canPasteTo(days[10], '2026-12-01')).toBe(true); // 12/11（先の日）
    expect(canPasteTo(days[1], '2026-12-02')).toBe(false); // コピー元と同じ日
  });
});

describe('pasteDays（デモ）', () => {
  const demo = { username: 'appreview', demo: true };
  const viewer = { empNo: DEMO_TIMS_PERSON.empNo, empClass: '一般' };
  const today = '2026-12-10';

  beforeEach(() => {
    mockedGetData.mockReset();
  });

  test('コピー元の時刻・休憩・工数で、選んだ日をそれぞれ登録する。1 日ずつ each で包む', async () => {
    const before = demoMonth('2026-12', today).days;
    expect(before[7].registered).toBe(false); // 12/8（デモは昨日までの最後の 2 日が未登録）
    const each = jest.fn((work: () => Promise<void>) => work());
    const results = await pasteDays(demo, viewer.empNo, '2026-12-07', ['2026-12-08', '2026-12-09'], today, viewer, each);
    expect(results).toEqual([
      { date: '2026-12-08', error: null },
      { date: '2026-12-09', error: null },
    ]);
    expect(each).toHaveBeenCalledTimes(2);
    const after = demoMonth('2026-12', today).days;
    expect(after[7].registered).toBe(true);
    expect(dayRowText(after[8]).time).toBe('09:00–18:00');
    expect(mockedGetData).not.toHaveBeenCalled();
  });

  test('登録済みの日にも上書きで登録できる', async () => {
    const results = await pasteDays(demo, viewer.empNo, '2026-12-07', ['2026-12-01'], today, viewer);
    expect(results).toEqual([{ date: '2026-12-01', error: null }]);
    expect(dayRowText(demoMonth('2026-12', today).days[0]).time).toBe('09:00–18:00');
  });

  test('先の日にも登録できる', async () => {
    const results = await pasteDays(demo, viewer.empNo, '2026-12-07', ['2026-12-11', '2026-12-14'], today, viewer);
    expect(results).toEqual([
      { date: '2026-12-11', error: null },
      { date: '2026-12-14', error: null },
    ]);
    const after = demoMonth('2026-12', today).days;
    expect(dayRowText(after[10]).time).toBe('09:00–18:00');
    expect(dayRowText(after[13]).time).toBe('09:00–18:00');
  });

  test('写す物がない日から写すと、その日は書かずに理由を返し、次の日へ進む', async () => {
    const results = await pasteDays(demo, viewer.empNo, '2026-12-05', ['2026-12-10'], today, viewer);
    expect(results[0].date).toBe('2026-12-10');
    expect(results[0].error).toBeTruthy();
    expect(demoMonth('2026-12', today).days[9].registered).toBe(false);
  });
});
