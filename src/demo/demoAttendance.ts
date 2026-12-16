// 審査用のデモの勤怠（サーバーには聞かない。src/demo/demoAccount.ts）。日の行と申請を端末のメモリに持ち、計算は本物と同じ決まりを使う。
import type { DayForm } from '../attendance/timsSource';
import type { Candidate } from '../attendance/approverRules';
import { matchesTerms } from '../attendance/projectPicker';
import {
  appliesOn,
  calendarDaysOf,
  closingNotice,
  dayChoicesOf,
  daysOfMonth,
  draftToSave,
  draftWorkMinutes,
  healthHoursOf,
  initialDraftFor,
  isMonthOpen,
  isOffDay,
  isRestDay,
  monthTotalsOf,
  needsOverApply,
  overMinutesOf,
  packBreaks,
  shiftMonth,
  workTypeOf,
  type DayDraft,
} from '../attendance/timsRules';
import type { AttendanceMonth, DatedProjectLine, DayRecord, LeaveBalance, MonthSummary, MonthWork, ProjectLine, TimsPerson, UsedProject, WorkApply } from '../models/attendance';
import { DEMO_EMPLOYEE } from './demoEmployee';

export const DEMO_TIMS_PERSON: TimsPerson = {
  ...DEMO_EMPLOYEE,
  before: { ...DEMO_EMPLOYEE.before, empClass: '一般' },
  after: { ...DEMO_EMPLOYEE.after, empClass: '一般' },
  email: '',
  retireDate: null,
  useStartDate: '2020-04-01',
  isAdmin: false,
  dataAll: false,
  isApprover: false,
};

export const DEMO_APPROVERS: Candidate[] = [{ empNo: 'demo-boss', name: 'デモ 上司', kana: 'デモ ジョウシ', deptName: 'デモ部' }];

export const DEMO_CONTENTS = [
  { id: '101', major: '開発', mid: '製造', name: 'プログラミング' },
  { id: '102', major: '開発', mid: '試験', name: 'テスト' },
  { id: '103', major: '開発', mid: '設計', name: '基本設計' },
  { id: '104', major: '開発', mid: '設計', name: '詳細設計' },
  { id: '105', major: '管理', mid: 'プロジェクト管理', name: '進捗管理' },
  { id: '106', major: '管理', mid: '会議', name: '打合せ' },
  { id: '107', major: '教育', mid: '研修', name: '社内研修' },
  { id: '127', major: 'その他', mid: 'その他', name: 'その他' },
];

const PROJECTS = [
  { no: '12345', name: 'デモ 業務システム開発', endDate: '2030-03-31', customer: 'デモ商事', team: 'デモチーム', other: false },
  { no: '12346', name: 'デモ 業務システム保守', endDate: '2030-03-31', customer: 'デモ商事', team: 'デモチーム', other: false },
  { no: '98414', name: 'デモ 基盤更改', endDate: '2030-03-31', customer: 'デモ物産', team: '基盤チーム', other: false },
  { no: '98415', name: 'デモ 基盤更改（試験）', endDate: '2030-03-31', customer: 'デモ物産', team: '基盤チーム', other: false },
  { no: '901', name: '社内業務', endDate: '2030-03-31', customer: '', team: '', other: true },
];

/** 本物と同じく、語を全部含むもの（番号・名前・顧客名・チームの一部） */
export function demoProjects(terms: readonly (readonly string[])[]) {
  return PROJECTS.filter((p) => matchesTerms([p.no, p.name, p.customer, p.team], terms));
}

/** from〜to（to の日は含まない）に工数を付けたプロジェクト（新しい日から） */
export function demoUsedProjects(from: string, to: string): UsedProject[] {
  const used = new Map<string, UsedProject>();
  for (const date of [...lines.keys()].filter((d) => d >= from && d < to).sort().reverse()) {
    for (const l of lines.get(date) ?? []) {
      if (l.projectNo && !used.has(l.projectNo)) used.set(l.projectNo, { no: l.projectNo, name: l.projectName, content: l.contentName, date });
    }
  }
  return [...used.values()];
}

const HOLIDAYS = new Set<string>();
const records = new Map<string, DayRecord>();
const lines = new Map<string, ProjectLine[]>();
const months = new Map<string, MonthSummary>();
export const demoApplies: WorkApply[] = [];
let seeded = '';

function seed(today: string): void {
  if (seeded === today) return;
  seeded = today;
  records.clear();
  lines.clear();
  months.clear();
  // 先月と今月の、昨日までの平日を 9:00〜18:00 で埋める（今月の最後の2日は未登録のまま）
  const month = today.slice(0, 7);
  const past = [...daysOfMonth(shiftMonth(month, -1)), ...daysOfMonth(month)].filter((d) => d < today && !isOffDay(d, HOLIDAYS));
  // 工数は、先月は基盤更改の試験、今月は業務システム開発（プロジェクトを選ぶシートの「今月・先月使ったもの」が分かれて出る）
  for (const date of past.slice(0, Math.max(0, past.length - 2))) {
    records.set(date, recordOf(date, 540, 1080));
    lines.set(date, demoLinesOf(date, date.startsWith(month)));
  }
}

/**
 * 見本の日の工数（工数の画面で、プロジェクトごと・作業内訳ごとに分かれて見えるように、日によって分ける）。
 * 今月は業務システム開発が主で、保守・社内業務が混じる。先月は基盤更改の試験
 */
function demoLinesOf(date: string, thisMonth: boolean): ProjectLine[] {
  const line = (p: (typeof PROJECTS)[number], content: (typeof DEMO_CONTENTS)[number], minutes: number, telework = false): ProjectLine => ({
    projectNo: p.no,
    projectName: p.name,
    contentId: content.id,
    contentName: content.name,
    telework,
    minutes,
    remark: '',
  });
  if (!thisMonth) return [line(PROJECTS[3], DEMO_CONTENTS[1], 480)];
  const day = Number(date.slice(8));
  const telework = day % 7 === 4;
  if (day % 6 === 3) return [line(PROJECTS[0], DEMO_CONTENTS[3], 240), line(PROJECTS[0], DEMO_CONTENTS[5], 60), line(PROJECTS[2], DEMO_CONTENTS[2], 180)];
  if (day % 6 === 1) return [line(PROJECTS[4], DEMO_CONTENTS[6], 480)];
  if (day % 2 === 0) return [line(PROJECTS[0], DEMO_CONTENTS[0], 360, telework), line(PROJECTS[1], DEMO_CONTENTS[1], 120, telework)];
  return [line(PROJECTS[0], DEMO_CONTENTS[0], 480, telework)];
}

/** 月の工数と、日ごとの勤務時間 */
export function demoMonthWork(month: string, today: string): MonthWork {
  seed(today);
  const dates = [...records.keys()].filter((d) => d.startsWith(month)).sort();
  return {
    lines: dates.flatMap((date) => (lines.get(date) ?? []).map((l) => ({ ...l, date }))),
    workByDate: Object.fromEntries(dates.map((d) => [d, records.get(d)!.workMinutes])),
  };
}

/** 月の日の行と工数（別の日からコピーするときの、写す元の日の一覧） */
export function demoMonthDays(month: string, today: string): { records: DayRecord[]; lines: DatedProjectLine[] } {
  seed(today);
  const dates = [...records.keys()].filter((d) => d.startsWith(month)).sort();
  return { records: dates.map((d) => records.get(d)!), lines: dates.flatMap((date) => (lines.get(date) ?? []).map((l) => ({ ...l, date }))) };
}

function recordOf(date: string, start: number, end: number): DayRecord {
  const workType = workTypeOf(date, '一般', isOffDay(date, HOLIDAYS), []);
  const breaks = packBreaks([{ from: 720, to: 780 }]);
  const draft: DayDraft = { start, end, breaks, leave1: '', leave1TimeUnit: false, leave1Span: { from: 0, to: 0 }, leave2: '', leave2Span: { from: 0, to: 0 }, lines: [], remarks: '' };
  const work = draftWorkMinutes(draft);
  return {
    date,
    workType,
    start,
    end,
    breaks,
    leave1: '',
    leave1Span: { from: 0, to: 0 },
    leave2: '',
    leave2Span: { from: 0, to: 0 },
    workMinutes: work,
    overMinutes: overMinutesOf('一般', workType, work),
    holidayWork1: 0,
    holidayWork2: 0,
    night1: 0,
    night2: 0,
    isLate: false,
    isEarlyLeave: false,
    isHolidayWork: workType.includes('休日'),
    remarks: '',
    telework: false,
  };
}

function summaryOf(month: string): MonthSummary {
  const s = months.get(month);
  const recs = [...records.values()].filter((r) => r.date.startsWith(month));
  return {
    exists: recs.length > 0,
    applyNo: s?.applyNo ?? 0,
    applyDate: s?.applyDate ?? '',
    applyTime: s?.applyTime ?? '',
    status: s?.status ?? '',
    approver1: s?.approver1 ?? null,
    approve1Date: null,
    approver2: s?.approver2 ?? null,
    approve2Date: null,
    comment: '',
    empClass: '一般',
    deptId: 'demo',
    deptName: 'デモ部 見本課',
    totals: monthTotalsOf(recs),
    paidLeaveRemaining: { days: 12, minutes: 0 },
    compDaysGranted: 0,
  };
}

export function demoMonth(month: string, today: string): AttendanceMonth {
  seed(today);
  const summary = summaryOf(month);
  const prev = summaryOf(shiftMonth(month, -1));
  const open = isMonthOpen(summary.status);
  const closing = closingNotice(today, HOLIDAYS);
  return {
    person: DEMO_TIMS_PERSON,
    month,
    days: calendarDaysOf({
      month,
      empClass: '一般',
      retireDate: null,
      companyHolidays: HOLIDAYS,
      specials: [],
      records: [...records.values()].filter((r) => r.date.startsWith(month)),
      applies: demoApplies.filter((a) => a.from.startsWith(month) && a.status !== '取消' && a.status !== '却下'),
      furiApplies: [],
      lsmartHolidays: new Set(),
    }),
    summary,
    canApply: open && (!prev.exists || prev.status === '承認済' || month <= today.slice(0, 7)),
    readOnly: !open,
    healthHours: healthHoursOf(month),
    notices: closing ? [closing] : [{ kind: 'お知らせ', date: today, text: 'これはデモです。登録・申請しても、会社のデータは変わりません。' }],
  };
}

export function demoDayForm(date: string, today: string): DayForm {
  seed(today);
  const workType = workTypeOf(date, '一般', isOffDay(date, HOLIDAYS), []);
  // 取消・却下を除いた申請
  const live = demoApplies.filter((a) => a.status !== '取消' && a.status !== '却下');
  const applies = appliesOn(live, date).filter((a) => a.kind !== '残業');
  const choices = dayChoicesOf(applies, workType, new Set(['有休（時間単位）']));
  const record = records.get(date) ?? null;
  const status = summaryOf(date.slice(0, 7)).status;
  return {
    person: DEMO_TIMS_PERSON,
    date,
    workType,
    empClass: '一般',
    exists: record !== null,
    readOnly: !isMonthOpen(status),
    readOnlyReason: isMonthOpen(status) ? '' : `この月の勤務表は${status}です。`,
    choices,
    draft: initialDraftFor(record, lines.get(date) ?? [], choices),
    copyFrom: [...records.keys()].filter((d) => d < date).sort().pop() ?? null,
    lateLabels: [],
    overToApply: isMonthOpen(status) && needsOverApply(record, live, date, isRestDay(date, '一般', HOLIDAYS, [])) ? record!.overMinutes : 0,
    dayApplies: appliesOn(live, date),
  };
}

/** その日の記録（登録していなければ null） */
export function demoDayRecord(date: string, today: string): DayRecord | null {
  seed(today);
  return records.get(date) ?? null;
}

export function demoCopy(from: string, current: DayDraft): DayDraft {
  const r = records.get(from);
  return { ...current, start: r?.start ?? 0, end: r?.end ?? 0, breaks: packBreaks(r?.breaks ?? []), lines: (lines.get(from) ?? []).map((l) => ({ ...l })), remarks: '' };
}

export async function saveDemoDay(form: DayForm, draft: DayDraft): Promise<void> {
  const { d } = draftToSave(draft);
  const work = draftWorkMinutes(d);
  records.set(form.date, {
    ...recordOf(form.date, d.start, d.end),
    breaks: d.breaks,
    leave1: d.leave1,
    leave1Span: d.leave1Span,
    leave2: d.leave2,
    leave2Span: d.leave2Span,
    workMinutes: work,
    overMinutes: overMinutesOf('一般', form.workType, work),
    isHolidayWork: form.workType.includes('休日') && d.leave1 !== '振休',
    remarks: d.remarks,
    telework: d.lines.some((l) => l.telework),
  });
  lines.set(form.date, d.lines);
}

export async function deleteDemoDay(date: string): Promise<void> {
  records.delete(date);
  lines.delete(date);
}

export function demoLeave(kind: string): LeaveBalance {
  const days = kind === '有休' ? 12 : 0;
  return {
    kind,
    grantDays: days,
    grantHours: 0,
    useDays: 0,
    useHours: 0,
    expireDays: 0,
    expireHours: 0,
    remainingDays: days,
    remainingMinutes: 0,
    usedHours: 0,
    details: days ? [{ expire: '2027-03-31', days, hours: 0 }] : [],
  };
}

export async function applyDemoMonth(month: string): Promise<{ applyNo: number; mailed: boolean }> {
  months.set(month, { ...summaryOf(month), status: '申請中', applyNo: 20000001, approver1: { empNo: 'demo-boss', name: 'デモ 上司' } });
  return { applyNo: 20000001, mailed: true };
}

