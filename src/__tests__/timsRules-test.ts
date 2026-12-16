// 勤怠 TiMS の決まり（src/attendance/timsRules.ts）: 時間の計算・勤務体系・日の確かめ・月の集計・休暇の残り・締日のお知らせ。
import { approverCandidates, defaultApprovers } from '../attendance/approverRules';
import type { ApproverPool } from '../models/employee';
import {
  baseMinutes,
  calendarDaysOf,
  closingNotice,
  compDayGrantOf,
  draftToSave,
  healthHoursOf,
  holidayWorkKindOf,
  isMonthOpen,
  isRestDay,
  kyotei36Of,
  timedLeaveProblem,
  daysOfRange,
  draftWorkMinutes,
  fiscalYearOf,
  isOffDay,
  leaveAmount,
  leaveRanges,
  leaveTally,
  missingApplies,
  needsOverApply,
  monthTotalsOf,
  nightMinutesOf,
  overMinutesOf,
  packBreaks,
  validateDay,
  workMinutesOf,
  workTypeOf,
  type DayDraft,
} from '../attendance/timsRules';
import type { DayRecord, TimsPerson, WorkApply } from '../models/attendance';
import { addMonths, dashed, daysInMonth, daysOfMonth, monthEnd, shiftMonth, slash } from '../core/calendar';

const NO_HOLIDAYS = new Set<string>();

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
    overMinutes: 30,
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

function apply(patch: Partial<WorkApply>): WorkApply {
  return {
    applyNo: 1,
    applyDate: '2026-12-01',
    applyTime: '09:00',
    empNo: '1',
    empName: '見本',
    kind: '残業',
    title: '',
    from: '2026-12-01',
    to: null,
    transferDate: null,
    tmFrom: 0,
    tmTo: 0,
    reason: '',
    remarks: '',
    status: '承認済',
    approver1: null,
    approve1Date: null,
    approver2: null,
    approve2Date: null,
    comment: '',
    workType: '',
    deptCode: '',
    deptName: '',
    ...patch,
  };
}

function draft(patch: Partial<DayDraft> = {}): DayDraft {
  return {
    start: 540,
    end: 1080,
    breaks: packBreaks([{ from: 720, to: 780 }]),
    leave1: '',
    leave1TimeUnit: false,
    leave1Span: { from: 0, to: 0 },
    leave2: '',
    leave2Span: { from: 0, to: 0 },
    lines: [{ projectNo: '12345', projectName: '見本', contentId: '101', contentName: '製造', telework: false, minutes: 480, remark: '' }],
    remarks: '',
    ...patch,
  };
}

describe('日付', () => {
  test('年度は 4 月始まり', () => {
    expect(fiscalYearOf('2027-03-31')).toBe(2026);
    expect(fiscalYearOf('2027-04-01')).toBe(2027);
  });
  test('日の範囲', () => {
    expect(daysOfRange('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(daysOfRange('2026-12-30', '2026-12-29')).toEqual(['2026-12-30']);
  });
  test('休日は土日・祝日・会社の休日', () => {
    expect(isOffDay('2026-12-12', NO_HOLIDAYS)).toBe(true); // 土
    expect(isOffDay('2026-12-09', NO_HOLIDAYS)).toBe(false); // 水
    expect(isOffDay('2026-11-23', NO_HOLIDAYS)).toBe(true); // 勤労感謝の日
    expect(isOffDay('2026-12-29', new Set(['2026-12-29']))).toBe(true);
  });
});

describe('勤務体系', () => {
  test('平日・所定休日・法定休日（日曜）', () => {
    expect(workTypeOf('2026-12-09', '一般', false, [])).toBe('一般・平日');
    expect(workTypeOf('2026-12-12', '一般', true, [])).toBe('一般・所定休日');
    expect(workTypeOf('2026-12-13', '管理監督者', true, [])).toBe('監督・法定休日');
  });
  test('特殊な勤務体系（週休・休職）', () => {
    expect(workTypeOf('2026-12-09', '一般', false, [{ from: '2026-12-01', to: '2026-12-31', workType: '週休3日：水' }])).toBe('一般・所定休日');
    expect(workTypeOf('2026-12-09', '一般', false, [{ from: '2026-12-01', to: '2026-12-31', workType: '休職' }])).toBe('休職');
  });
  test('承認済の振休で入れ替わる', () => {
    const furi = [{ from: '2026-12-09', transfer: '2026-12-06' }];
    expect(workTypeOf('2026-12-09', '一般', false, [], furi)).toBe('一般・法定休日');
    expect(workTypeOf('2026-12-06', '一般', true, [], furi)).toBe('一般・平日');
  });
});

describe('1 日の時間', () => {
  test('勤務時間は 退勤 − 出勤 − 休憩', () => {
    expect(workMinutesOf(540, 1080, [{ from: 720, to: 780 }])).toBe(480);
    expect(draftWorkMinutes(draft())).toBe(480);
  });
  test('時間休は勤務時間から引く', () => {
    expect(draftWorkMinutes(draft({ leave1: '有休（時間単位）', leave1TimeUnit: true, leave1Span: { from: 960, to: 1080 } }))).toBe(360);
  });
  test('深夜割増（0〜5 時と 22〜24 時）', () => {
    expect(nightMinutesOf(540, 1380, [])).toEqual([0, 60]);
    expect(nightMinutesOf(240, 600, [])).toEqual([60, 0]);
  });
  test('残業は一般の平日に所定を超えた分', () => {
    expect(baseMinutes('一般')).toBe(450);
    expect(baseMinutes('一般・時短6.0h')).toBe(360);
    expect(overMinutesOf('一般', '一般・平日', 480)).toBe(30);
    expect(overMinutesOf('一般', '一般・所定休日', 480)).toBe(0);
    expect(overMinutesOf('管理監督者', '監督・平日', 600)).toBe(0);
  });
});

describe('日の確かめ', () => {
  test('正しい入力は通る', () => {
    expect(validateDay(draft())).toEqual([]);
  });
  test('全日の休暇は確かめない', () => {
    expect(validateDay(draft({ leave1: '有休', start: 0, end: 0, lines: [] }))).toEqual([]);
  });
  test('工数の合計が勤務時間と合わない', () => {
    expect(validateDay(draft({ lines: [{ ...draft().lines[0], minutes: 420 }] }))).toContain('勤務時間とプロジェクトの総時間数が一致していません');
  });
  test('時間休は 1 時間単位', () => {
    const d = draft({ leave1: '有休（時間単位）', leave1TimeUnit: true, leave1Span: { from: 960, to: 990 }, lines: [{ ...draft().lines[0], minutes: 450 }] });
    expect(validateDay(d)).toContain('時間休は1時間単位で設定してください');
  });
  test('休憩が勤務の外', () => {
    expect(validateDay(draft({ breaks: packBreaks([{ from: 1080, to: 1140 }]), lines: [{ ...draft().lines[0], minutes: 540 }] }))).toContain('実績時間外に休憩時間が入力されています');
  });
  test('工数がないと止める', () => {
    expect(validateDay(draft({ lines: [] }))).toContain('プロジェクトを1行以上入れてください');
  });
});

describe('勤務表（月）', () => {
  test('未登録の平日と、登録した日', () => {
    const days = calendarDaysOf({
      month: '2026-12',
      empClass: '一般',
      retireDate: null,
      companyHolidays: NO_HOLIDAYS,
      specials: [],
      records: [record('2026-12-01')],
      applies: [],
      furiApplies: [],
      lsmartHolidays: new Set(),
    });
    expect(days).toHaveLength(31);
    expect(days[0].registered).toBe(true);
    expect(days[1].label).toContain('未登録');
    expect(days[4].offDay).toBe(true); // 12/5 土
  });
  test('未登録の日（unregistered）は、文でなく日の状態で決まる', () => {
    const days = calendarDaysOf({
      month: '2026-12',
      empClass: '一般',
      retireDate: '2026-12-25',
      companyHolidays: NO_HOLIDAYS,
      specials: [{ from: '2026-12-21', to: '2026-12-22', workType: '休職' }],
      records: [record('2026-12-01')],
      applies: [],
      // 12/12（土）に振出、12/14（月）に振休
      furiApplies: [apply({ kind: '振休', from: '2026-12-14', transferDate: '2026-12-12' })],
      lsmartHolidays: new Set(),
    });
    const at = (day: number) => days[day - 1];
    expect(at(1).unregistered).toBe(false); // 登録した平日
    expect(at(2).unregistered).toBe(true); // 未登録の平日
    expect(at(5).unregistered).toBe(false); // 土曜
    expect(at(12)).toMatchObject({ unregistered: true, offDay: true, label: '未登録（振出）' }); // 休日の振出で、まだ登録していない
    expect(at(21)).toMatchObject({ unregistered: false, label: '休職' });
    expect(at(28)).toMatchObject({ unregistered: false, label: '退職' });
  });
  test('月の集計', () => {
    const t = monthTotalsOf([record('2026-12-01'), record('2026-12-02', { leave1: '有休', start: 0, end: 0, workMinutes: 0, overMinutes: 0 })]);
    expect(t.workDays).toBe(1);
    expect(t.workMinutes).toBe(480);
    expect(t.overMinutes).toBe(30);
    expect(t.paidLeaveDays).toBe(1);
  });
  test('残業に承認済の申請がなければ止める', () => {
    expect(missingApplies([record('2026-12-01')], [], [])).toEqual(['2026/12/01 の「残業」が、申請／承認されていません']);
    expect(missingApplies([record('2026-12-01')], [apply({ kind: '残業', from: '2026-12-01' })], [])).toEqual([]);
  });
  test('締日のお知らせ（月の最初の 2 営業日と最後の営業日）', () => {
    expect(closingNotice('2026-12-01', NO_HOLIDAYS)?.text).toBe('勤務表申請：12月1日(火)、勤務表承認：12月2日(水)です。');
    expect(closingNotice('2026-12-09', NO_HOLIDAYS)).toBeNull();
    expect(closingNotice('2026-12-31', NO_HOLIDAYS)?.text).toContain('勤務表申請：1月');
  });
});

describe('休暇の残り', () => {
  test('期限の早い付与から使う', () => {
    const r = leaveTally(
      '2026-12-09',
      [
        { expire: '2027-03-31', grantDays: 2, grantHours: 0 },
        { expire: '2028-03-31', grantDays: 10, grantHours: 0 },
      ],
      [{ date: '2026-05-01', kind: '有休', minutes: 0 }],
      [apply({ kind: '有休', from: '2026-12-21', to: '2026-12-22' })],
      { from: '2026-12-01', to: '2027-03-31' },
    );
    expect(r.useDays).toBe(3);
    expect(r.remainingDays).toBe(9);
    expect(r.details).toEqual([
      { expire: '2027-03-31', days: 0, hours: 0 },
      { expire: '2028-03-31', days: 9, hours: 0 },
    ]);
  });
  test('時間単位は日を崩して数える', () => {
    const r = leaveTally('2026-12-09', [{ expire: '2027-03-31', grantDays: 1, grantHours: 0 }], [{ date: '2026-06-01', kind: '有休（時間単位）', minutes: 120 }], [], { from: '2026-12-01', to: '2027-03-31' });
    expect(r.remainingDays).toBe(0);
    expect(r.remainingMinutes).toBe(360);
    expect(r.usedHours).toBe(2);
  });
  test('数える期間: 承認済の勤務表の月までは勤務表、そのあとは申請', () => {
    expect(leaveRanges('2026-12-09', '2026-10', null)).toEqual({ use: { from: '2026-04-01', to: '2026-10-31' }, apply: { from: '2026-11-01', to: '2027-03-31' }, fiscalYear: 2026 });
    expect(leaveRanges('2027-04-02', '2027-03', null).use).toBeNull();
  });
});

describe('承認者', () => {
  const person: TimsPerson = {
    empNo: '100',
    name: '申請者',
    kana: 'シンセイシャ',
    switchDate: null,
    before: { empClass: '一般', deptId: '3', deptName: '課', approver1: { empNo: '200', name: '課長' }, approver2: { empNo: '300', name: '部長' } },
    after: { empClass: '一般', deptId: '3', deptName: '課', approver1: { empNo: '200', name: '課長' }, approver2: { empNo: '300', name: '部長' } },
    email: 'a@example.com',
    retireDate: null,
    useStartDate: null,
    isAdmin: false,
    dataAll: false,
    isApprover: false,
  } as TimsPerson;
  const emp = (empNo: string, deptId: string, empClass: string, dataAll = false) => ({
    empNo,
    name: empNo,
    kana: empNo,
    switchDate: null,
    before: { empClass, deptId, deptName: deptId },
    after: { empClass, deptId, deptName: deptId },
    dataAll,
  });
  const pool: ApproverPool = {
    switchDate: null,
    // 切替日がなければ、切替後の木を使う
    before: [],
    after: [
      { id: '1', parentId: '', level: 1 },
      { id: '2', parentId: '1', level: 2 },
      { id: '3', parentId: '2', level: 3 },
      { id: '9', parentId: '1', level: 2 },
    ],
    employees: [emp('200', '3', '一般'), emp('300', '2', '管理監督者'), emp('400', '1', '管理監督者'), emp('500', '9', '管理監督者'), emp('600', '1', '管理監督者', true), emp('700', '3', '一般')],
  };
  test('ルートの人と、自分と上の組織の管理監督者（全社を見る人を除く）', () => {
    expect(approverCandidates(pool, person, '2026-12-09', false).map((c) => c.empNo)).toEqual(['200', '300', '400']);
  });
  test('管理者と全社を見る人は全社員から選ぶ', () => {
    expect(approverCandidates(pool, person, '2026-12-09', true)).toHaveLength(6);
  });
  test('初期値: 勤怠の申請は第1承認者だけ、勤務表は第2承認者も', () => {
    expect(defaultApprovers(person, '2026-12-09', false)).toEqual({ first: { empNo: '200', name: '課長' }, second: null });
    expect(defaultApprovers(person, '2026-12-09', true).second).toEqual({ empNo: '300', name: '部長' });
  });
});

describe('leaveAmount', () => {
  it('日だけ・時間・分を書く', () => {
    expect(leaveAmount(19)).toBe('19日');
    expect(leaveAmount(19, 300)).toBe('19日＋5時間');
    expect(leaveAmount(2, 90)).toBe('2日＋1時間30分');
    expect(leaveAmount(0, 30)).toBe('0日＋30分');
  });
});

describe('暦（core/calendar）', () => {
  test('月を足すと、月末を越えたら月末にそろえる（ページの addMonth）', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });

  test('月の日数・末日・日の並び', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(monthEnd('2026-11')).toBe('2026-11-30');
    expect(daysOfMonth('2026-02')).toHaveLength(28);
    expect(daysOfMonth('2026-02')[27]).toBe('2026-02-28');
  });

  test('ページの形（YYYY/MM/DD）との行き来', () => {
    expect(slash('2026-12-09')).toBe('2026/12/09');
    expect(dashed('2026/12/09')).toBe('2026-12-09');
    expect(slash('')).toBe('');
  });
});

describe('書く値の決まり', () => {
  test('36 協定の時間（週は土曜始まり。1 日 8 時間を超えた分と、週 40 時間を超えた分）', () => {
    // 2026-12-01 は火曜。12/01〜04 で 1 週（10 時間ずつ）、12/05（土）からが次の週
    const recs = [
      record('2026-12-01', { workMinutes: 600 }),
      record('2026-12-02', { workMinutes: 600 }),
      record('2026-12-03', { workMinutes: 600 }),
      record('2026-12-04', { workMinutes: 600 }),
      record('2026-12-05', { workMinutes: 480 }),
      record('2026-12-07', { workMinutes: 600 }),
    ];
    // 1 週目: 8 時間を超えた分 2×4 = 8 時間（週 40 時間は超えない）。2 週目: 2 時間
    expect(kyotei36Of('2026-12', recs)).toBe(600);
    expect(kyotei36Of('2026-12', [])).toBe(0);
  });

  test('36 協定の時間: 週 40 時間を超えた分も足す', () => {
    // 12/07（月）〜12/11（金）に 9 時間ずつ: 8 時間超え 5 時間。週は 45−5 = 40 時間で超えない
    const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => record(d, { workMinutes: 540 }));
    expect(kyotei36Of('2026-12', week)).toBe(300);
    // 12/12（土）は次の週。その日の 8 時間を超えた 1 時間だけ足す
    expect(kyotei36Of('2026-12', [...week, record('2026-12-12', { workMinutes: 540 })])).toBe(360);
    // 12/05（土）〜12/11（金）に 8 時間ずつ 6 日: 8 時間超えはなく、週 48−40 = 8 時間
    const full = ['2026-12-05', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => record(d, { workMinutes: 480 }));
    expect(kyotei36Of('2026-12', full)).toBe(480);
  });

  test('健康管理時間（ページ L8551-8565。2 月は 4 で割り切れる年を閏年にする）', () => {
    expect(healthHoursOf('2028-02')).toBe(165);
    expect(healthHoursOf('2026-02')).toBe(160);
    expect(healthHoursOf('2026-04')).toBe(171);
    expect(healthHoursOf('2026-12')).toBe(177);
  });

  test('代休の付与: 年度と、翌月の末日までの期限', () => {
    expect(compDayGrantOf('100', '見本', '2026-03-15')).toEqual({ empNo: '100', empName: '見本', date: '2026-03-15', fiscalYear: 2025, expire: '2026-04-30' });
    expect(compDayGrantOf('100', '見本', '2026-12-20')).toMatchObject({ fiscalYear: 2026, expire: '2027-01-31' });
  });

  test('休日に働いた時間の種類（管理監督者は書かない）', () => {
    expect(holidayWorkKindOf('一般', '一般・所定休日')).toBe(1);
    expect(holidayWorkKindOf('一般', '一般・法定休日')).toBe(2);
    expect(holidayWorkKindOf('一般', '一般・平日')).toBeNull();
    expect(holidayWorkKindOf('管理監督者', '監督・法定休日')).toBeNull();
  });

  test('直せる月（まだ出していない・却下された）', () => {
    expect(isMonthOpen('')).toBe(true);
    expect(isMonthOpen('却下')).toBe(true);
    expect(isMonthOpen('申請中')).toBe(false);
    expect(isMonthOpen('承認済')).toBe(false);
  });

  test('全日の休暇なら、出退勤・休憩・工数を空にして書く', () => {
    const { d, fullDay } = draftToSave(draft({ leave1: '有休' }));
    expect(fullDay).toBe(true);
    expect(d).toMatchObject({ start: 0, end: 0, lines: [] });
    expect(d.breaks.every((b) => b.from === 0 && b.to === 0)).toBe(true);
    const timed = draftToSave(draft({ leave1: '有休（時間単位）', leave1TimeUnit: true }));
    expect(timed.fullDay).toBe(false);
    expect(timed.d.start).toBe(540);
  });
});

describe('時間休が申請した時間を超えていないか（ページの leaveCheck）', () => {
  const timed = (patch: Partial<DayDraft>) => draft({ leave1TimeUnit: true, ...patch });

  test('申請がなければ見ない', () => {
    expect(timedLeaveProblem([], timed({ leave1: '有休（時間単位）', leave1Span: { from: 540, to: 720 } }))).toBeNull();
  });

  test('申請より長い時間休は止める', () => {
    const applies = [{ kind: '有休（時間単位）', from: 540, to: 600 }];
    expect(timedLeaveProblem(applies, timed({ leave1: '有休（時間単位）', leave1Span: { from: 540, to: 600 } }))).toBeNull();
    expect(timedLeaveProblem(applies, timed({ leave1: '有休（時間単位）', leave1Span: { from: 540, to: 660 } }))).toBe('申請した時間を超えた休暇時間を選択しています。');
  });

  test('同じ休暇を 2 つ選んだのに、申請が別の種類 2 つなら止める', () => {
    const applies = [
      { kind: '有休（時間単位）', from: 540, to: 600 },
      { kind: '看護休暇（時間単位）', from: 1020, to: 1080 },
    ];
    const d = timed({ leave1: '有休（時間単位）', leave1Span: { from: 540, to: 600 }, leave2: '有休（時間単位）', leave2Span: { from: 1020, to: 1080 } });
    expect(timedLeaveProblem(applies, d)).toBe('有休（時間単位）は1つしか申請されていません。');
  });

  test('同じ種類の申請が 2 つなら、長いほうと比べる', () => {
    const applies = [
      { kind: '有休（時間単位）', from: 540, to: 600 },
      { kind: '有休（時間単位）', from: 960, to: 1080 },
    ];
    expect(timedLeaveProblem(applies, timed({ leave1: '有休（時間単位）', leave1Span: { from: 960, to: 1080 } }))).toBeNull();
    expect(timedLeaveProblem(applies, timed({ leave1: '有休（時間単位）', leave1Span: { from: 900, to: 1080 } }))).toBe('申請した時間を超えた休暇時間を選択しています。');
  });
});

describe('残業の申請が要る日（勤務表と日の画面の「要申請」）', () => {
  const none: WorkApply[] = [];
  test('登録した平日で、残業があり、残業の申請がなければ要る', () => {
    expect(needsOverApply(record('2026-12-08'), none, '2026-12-08', false)).toBe(true);
    const applied = [{ kind: '残業', from: '2026-12-08', to: null }];
    expect(needsOverApply(record('2026-12-08'), applied, '2026-12-08', false)).toBe(false);
    expect(needsOverApply(record('2026-12-08', { overMinutes: 0 }), none, '2026-12-08', false)).toBe(false);
    expect(needsOverApply(null, none, '2026-12-08', false)).toBe(false);
  });
  test('登録していない記録（出退勤・休暇が空）と、休日出勤でない休日の記録は要らない（勤務表の登録済みと同じ）', () => {
    expect(needsOverApply(record('2026-12-08', { start: 0, end: 0 }), none, '2026-12-08', false)).toBe(false);
    expect(needsOverApply(record('2026-12-06'), none, '2026-12-06', true)).toBe(false);
    // 休日出勤の日は、残業ではなく休日出勤の申請
    expect(needsOverApply(record('2026-12-06', { isHolidayWork: true }), none, '2026-12-06', true)).toBe(false);
  });
  test('休日は暦の休日か、勤務体系が休日の日', () => {
    expect(isRestDay('2026-12-06', '一般', NO_HOLIDAYS, [])).toBe(true);
    expect(isRestDay('2026-12-08', '一般', NO_HOLIDAYS, [])).toBe(false);
    expect(isRestDay('2026-12-08', '一般', new Set(['2026-12-08']), [])).toBe(true);
  });
});
