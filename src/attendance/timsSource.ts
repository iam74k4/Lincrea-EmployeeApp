// 勤怠 TiMS の勤務表と日の登録を、どこから読み・どこへ書くか（いまは EZCraft の内部の口。src/server/ezcraft/tims/）。
// 読み先を替えるときは、このファイルだけを替える。審査用のデモは、サーバーに聞かずに見本を返す（src/demo/demoAttendance.ts）。
//
// 書き込みの順と書く列は、今のページ（frmAttendanceDtl の btnIns・btnDel、frmAttendance の btnApply）と同じ。
// ただしページと違い、1 つのトランザクションにまとめる（ページは勤務表申請をトランザクションなしで書く）。
// ページの誤りを直した所は、その場所に書いた（private/specs/tims-attendance.md の U-xx）。
import { fetchApproverPool } from '../server/ezcraft/tims/approvers';
import { companyHolidays, fetchFurikyu, fetchSpecials, fetchTimsPerson, nowStamp, sendTimsMail, TIMS_TABLES, timsUrl } from '../server/ezcraft/tims/common';
import {
  deleteDay as deleteDayRow,
  deleteProjectLines,
  fetchCompDaySource,
  fetchDayApplies,
  fetchDayRecord,
  fetchLatestWorkedDate,
  fetchProjectEnds,
  fetchProjectLines,
  fetchTimedApplies,
  fetchUsedProjects,
  fetchWorkContents,
  findProject as findProjectOnServer,
  grantCompDay,
  hasTransferApply,
  isApprovedFuriSource,
  markCompDay,
  removeCompDay,
  replaceProjectLines,
  searchProjects as searchProjectsOnServer,
  upsertDay,
  upsertMonth,
  type Project,
  type WorkContent,
} from '../server/ezcraft/tims/day';
import {
  countCompDaysGranted,
  fetchAnnouncements,
  fetchLastApprovedMonth,
  fetchLeaveInputs,
  fetchLsmartHolidays,
  fetchMonthApplies,
  fetchMonthLines,
  fetchMonthApplyNo,
  fetchMonthRecords,
  fetchMonthSummaries,
  fillMonthDays,
  insertMonthRow,
  startMonthApply,
  takeMonthApplyNo,
} from '../server/ezcraft/tims/month';
import { describeError, SessionExpiredError } from '../server/http';
import { TIMS_ATTENDANCE, TIMS_DAY } from '../server/ezcraft/screens';
import { inTransaction, type Writer } from '../server/ezcraft/session/write';
import type { Session } from '../auth/login';
import { todayString } from '../core/clock';
import * as demo from '../demo/demoAttendance';
import { assignmentOn } from '../employee/assignment';
import { findTimsMe, loadTimsMe, NotInTimsError } from '../employee/employeeSource';
import type { Approver } from '../models/employee';
import type { AttendanceMonth, DayRecord, LeaveBalance, MonthDayFill, MonthWork, TimsPerson, UsedProject, WorkApply } from '../models/attendance';
import { requestMail } from '../apply/applyRules';
import { approverCandidates, type Candidate } from './approverRules';
import {
  addDays,
  addMonths,
  appliesOn,
  baseMinutes,
  calendarDaysOf,
  closingNotice,
  compDayGrantOf,
  copySourcesOf,
  dayChoicesOf,
  draftToSave,
  draftWorkMinutes,
  fiscalYearOf,
  healthHoursOf,
  hm,
  holidayWorkKindOf,
  initialDraftFor,
  isAbsenceType,
  isMonthOpen,
  isOffDay,
  isRestDay,
  isSunday,
  kyotei36Of,
  timedLeaveProblem,
  leaveRanges,
  leaveTally,
  missingApplies,
  monthEnd,
  needsOverApply,
  monthTotalsOf,
  nightMinutesOf,
  overMinutesOf,
  packBreaks,
  shiftMonth,
  validateDay,
  workTypeOf,
  type CopySourceDay,
  type DayChoices,
  type DayDraft,
} from './timsRules';
import { dashed } from '../core/calendar';

export type { Project, WorkContent };

/** 勤務表を見る人（自分か、承認する上司） */
export type Viewer = { empNo: string; empClass: string };

/** 勤怠の社員を読む。自分なら覚えた物を使う（src/employee/employeeSource.ts） */
function personOf(session: Session, empNo: string, today: string, screen: Parameters<typeof fetchTimsPerson>[2], options: { signal?: AbortSignal }): Promise<TimsPerson | null> {
  return empNo === session.username ? findTimsMe(session, today, options) : fetchTimsPerson(empNo, today, screen, options);
}

/** 勤務表の月（ページの getWorkCalender）。empNo が自分でなければ、承認する人として読む */
export async function loadMonth(session: Session, empNo: string, month: string, today: string, viewer: Viewer, options: { signal?: AbortSignal } = {}): Promise<AttendanceMonth> {
  if (session.demo) return demo.demoMonth(month, today);
  const screen = TIMS_ATTENDANCE;
  const from = `${month}-01`;
  const to = monthEnd(month);
  const [person, [summary, prevSummary], records, { applies, furiApplies }, holidays, lsmart, specials, notices] = await Promise.all([
    personOf(session, empNo, today, screen, options),
    fetchMonthSummaries(empNo, [month, shiftMonth(month, -1)], screen, options),
    fetchMonthRecords(empNo, month, screen, options),
    fetchMonthApplies(empNo, month, screen, options),
    companyHolidays(options),
    fetchLsmartHolidays(month, screen, options),
    fetchSpecials(empNo, from, to, screen, options),
    viewer.empNo === empNo ? fetchAnnouncements(today, options) : Promise.resolve([]),
  ]);
  if (!person) throw new NotInTimsError();
  // 雇用区分は今日の所属で決める（ページの getEmp(empNo) と同じ。U-9）
  const empClass = assignmentOn(person, today).empClass;
  const days = calendarDaysOf({ month, empClass, retireDate: person.retireDate, companyHolidays: holidays, specials, records, applies, furiApplies, lsmartHolidays: lsmart });
  const open = isMonthOpen(summary.status);
  const isSelf = viewer.empNo === empNo;
  const closing = isSelf ? closingNotice(today, holidays) : null;
  return {
    person,
    month,
    days,
    summary,
    // 前の月の行がない、または前の月が承認済のときだけ押せる（ページの setupBtns）
    canApply: isSelf && open && (!prevSummary.exists || prevSummary.status === '承認済'),
    // 一般の人は、他人の勤務表を読むだけ（ページの showAttdDtl）
    readOnly: !open || (!isSelf && viewer.empClass.slice(0, 2) === '一般'),
    healthHours: healthHoursOf(month),
    notices: [...(closing ? [closing] : []), ...notices],
  };
}

/** 自分の月の工数と、日ごとの勤務時間（工数の画面） */
export async function loadMonthWork(session: Session, month: string, today: string, options: { signal?: AbortSignal } = {}): Promise<MonthWork> {
  if (session.demo) return demo.demoMonthWork(month, today);
  const me = await loadTimsMe(session, today, options);
  const [lines, records] = await Promise.all([fetchMonthLines(me.empNo, month, TIMS_ATTENDANCE, options), fetchMonthRecords(me.empNo, month, TIMS_ATTENDANCE, options)]);
  return { lines, workByDate: Object.fromEntries(records.map((r) => [r.date, r.workMinutes])) };
}

// ---------------------------------------------------------------- 日の登録

export type DayForm = {
  person: TimsPerson;
  date: string;
  /** その日の勤務体系（承認済の振休を入れた物） */
  workType: string;
  /** 今日の雇用区分（ページと同じ。U-9） */
  empClass: string;
  /** 登録済みの行があるか（削除を出す） */
  exists: boolean;
  readOnly: boolean;
  /** 読み取りだけの理由 */
  readOnlyReason: string;
  choices: DayChoices;
  draft: DayDraft;
  copyFrom: string | null;
  /** 遅刻・早退の申請（勤務表の遅刻・早退の印になる） */
  lateLabels: string[];
  /** 申請がまだの残業の分（勤務表の「要申請」。自分の、まだ出していない月の日だけ。0 は申請が要らない） */
  overToApply: number;
  /** その日にかかる自分の申請（取消・却下を除く。日の画面の「申請」の欄）。ほかの人の日は null（申請の欄を出さない） */
  dayApplies: WorkApply[] | null;
};

/** 日の登録の画面に出すもの（ページの frmAttendanceDtl_onInit L12669-13029） */
export async function loadDay(session: Session, empNo: string, date: string, today: string, viewer: Viewer, options: { signal?: AbortSignal } = {}): Promise<DayForm> {
  if (session.demo) return demo.demoDayForm(date, today);
  const screen = TIMS_DAY;
  const month = date.slice(0, 7);
  const [person, holidays, specials, furikyu, applies, record, lines, latest, [summary], monthApplies] = await Promise.all([
    personOf(session, empNo, today, screen, options),
    companyHolidays(options),
    fetchSpecials(empNo, date, date, screen, options),
    fetchFurikyu(empNo, date, date, screen, options),
    fetchDayApplies(empNo, date, options),
    fetchDayRecord(empNo, date, options),
    fetchProjectLines(empNo, date, options),
    fetchLatestWorkedDate(empNo, date, addMonths(date, -3), options),
    fetchMonthSummaries(empNo, [month], TIMS_ATTENDANCE, options),
    // 残業の申請がもうあるか（勤務表の「要申請」と同じ決まり。日の画面から残業申請へ進めるか）
    viewer.empNo === empNo ? fetchMonthApplies(empNo, month, screen, options) : Promise.resolve(null),
  ]);
  if (!person) throw new NotInTimsError();
  const empClass = assignmentOn(person, today).empClass;
  const workType = workTypeOf(date, empClass, isOffDay(date, holidays), specials, furikyu);
  const timeUnit = new Set(applies.filter((a) => a.timeUnit).map((a) => a.kind));
  const choices = dayChoicesOf(
    applies.map((a) => ({ kind: a.typeId === 115 ? '遅刻' : a.typeId === 116 ? '早退' : a.kind, tmFrom: a.tmFrom, tmTo: a.tmTo })),
    workType,
    timeUnit,
  );
  const draft = initialDraftFor(record, lines, choices);
  let readOnlyReason = '';
  if (!isMonthOpen(summary.status)) readOnlyReason = `この月の勤務表は${summary.status}です。`;
  else if (viewer.empNo !== empNo && viewer.empClass.slice(0, 2) === '一般') readOnlyReason = 'ほかの人の勤務表です。';
  else if (person.useStartDate && date < person.useStartDate) readOnlyReason = 'システムの利用開始日より前の日です。';
  return {
    person,
    date,
    workType,
    empClass,
    exists: record !== null,
    readOnly: readOnlyReason !== '',
    readOnlyReason,
    choices,
    draft,
    copyFrom: latest,
    lateLabels: choices.late.map((l) => `${l.kind === '遅刻申請' ? '遅刻' : '早退'}の申請 ${hm(l.time)}`.trim()),
    overToApply:
      monthApplies && isMonthOpen(summary.status) && needsOverApply(record, monthApplies.applies, date, isRestDay(date, empClass, holidays, specials)) ? record!.overMinutes : 0,
    dayApplies: monthApplies ? appliesOn(monthApplies.applies, date) : null,
  };
}

/** その日の勤怠の記録（登録していなければ null）。残業申請の時刻を、記録から入れておくのに使う */
export async function loadDayRecord(session: Session, empNo: string, date: string, options: { signal?: AbortSignal } = {}): Promise<DayRecord | null> {
  if (session.demo) return demo.demoDayRecord(date, todayString());
  return fetchDayRecord(empNo, date, options);
}

/** 別の日から写す（ページの btnCopy L10766-10898）。休暇はそのまま、備考は空、終わって 1 か月を過ぎたプロジェクトは写さない */
export async function loadCopy(session: Session, empNo: string, from: string, target: string, current: DayDraft, options: { signal?: AbortSignal } = {}): Promise<DayDraft> {
  if (session.demo) return demo.demoCopy(from, current);
  const [source, ends] = await Promise.all([fetchCopySource(empNo, from, options), fetchProjectEnds(addMonths(target, -1), addMonths(target, 1), options)]);
  return copyOnto(current, source, ends, target);
}

/**
 * 「別の日からコピー」で並べる、その月の写す元の日（出勤・退勤と工数。新しい日から。copySourcesOf）。
 * 日ごとに何を登録したかを見て選べるように、月の日の行と工数を、勤務表の月と同じ読み方で読む
 */
export async function loadCopySources(session: Session, empNo: string, month: string, target: string, today: string, options: { signal?: AbortSignal } = {}): Promise<CopySourceDay[]> {
  const { records, lines } = session.demo
    ? demo.demoMonthDays(month, today)
    : await Promise.all([fetchMonthRecords(empNo, month, TIMS_ATTENDANCE, options), fetchMonthLines(empNo, month, TIMS_ATTENDANCE, options)]).then(([records, lines]) => ({ records, lines }));
  return copySourcesOf(records, lines, target, today);
}

/** 前回の登録の日（コピー元のシートの上に大きく出す）の、出勤・退勤・休憩と工数。写す物がなければ null */
export async function loadCopySourceDay(session: Session, empNo: string, date: string, options: { signal?: AbortSignal } = {}): Promise<CopySourceDay | null> {
  if (session.demo) {
    const { records, lines } = demo.demoMonthDays(date.slice(0, 7), todayString());
    return copySourcesOf(records.filter((r) => r.date === date), lines.filter((l) => l.date === date), '', date)[0] ?? null;
  }
  const { record, lines } = await fetchCopySource(empNo, date, options);
  return copySourcesOf(record ? [record] : [], lines.map((l) => ({ ...l, date })), '', date)[0] ?? null;
}

/** 写す元の日の記録と工数（どの日へ写すときも同じ） */
type CopySource = { record: Awaited<ReturnType<typeof fetchDayRecord>>; lines: Awaited<ReturnType<typeof fetchProjectLines>> };

async function fetchCopySource(empNo: string, from: string, options: { signal?: AbortSignal } = {}): Promise<CopySource> {
  const [record, lines] = await Promise.all([fetchDayRecord(empNo, from, options), fetchProjectLines(empNo, from, options)]);
  return { record, lines };
}

/** 写す元を target の日の入力に重ねる。ends は、target の前後 1 か月にかかるプロジェクトの終わりの日 */
function copyOnto(current: DayDraft, source: CopySource, ends: Awaited<ReturnType<typeof fetchProjectEnds>>, target: string): DayDraft {
  const { record, lines } = source;
  const next: DayDraft = { ...current, start: 0, end: 0, breaks: packBreaks([]), lines: [], remarks: '' };
  if (record && record.end !== 0) {
    next.start = record.start;
    next.end = record.end;
  }
  if (record) next.breaks = packBreaks(record.breaks);
  next.lines = lines.filter((l) => {
    const end = ends.get(l.projectNo);
    return end !== undefined && target < addMonths(end, 1);
  });
  return next;
}

export async function findProject(session: Session, no: string, date: string, options: { signal?: AbortSignal } = {}): Promise<Project | null> {
  if (session.demo) return demo.demoProjects([]).find((p) => p.no === no) ?? null;
  return findProjectOnServer(no, addMonths(date, -1), addMonths(date, 1), options);
}

/** date の前後 1 か月にかかるプロジェクトから、terms（projectTerms で分けた語）を全部含むものを探す */
export async function searchProjects(session: Session, terms: readonly (readonly string[])[], date: string, options: { signal?: AbortSignal } = {}): Promise<Project[]> {
  if (session.demo) return demo.demoProjects(terms);
  return searchProjectsOnServer(terms, addMonths(date, -1), addMonths(date, 1), options);
}

/** date の月と、その前の月に、empNo の人が工数を付けたプロジェクト（新しい日から） */
export async function loadUsedProjects(session: Session, empNo: string, date: string, options: { signal?: AbortSignal } = {}): Promise<UsedProject[]> {
  const month = date.slice(0, 7);
  const from = `${shiftMonth(month, -1)}-01`;
  const to = `${shiftMonth(month, 1)}-01`;
  if (session.demo) return demo.demoUsedProjects(from, to);
  return fetchUsedProjects(empNo, from, to, options);
}

let contentsCache: WorkContent[] | null = null;

export async function loadWorkContents(session: Session, options: { signal?: AbortSignal } = {}): Promise<WorkContent[]> {
  if (session.demo) return demo.DEMO_CONTENTS;
  if (!contentsCache) contentsCache = await fetchWorkContents(options);
  return contentsCache;
}

/** 登録を止める誤り（書く前の確かめで見つかったもの。題と文） */
export class DayRuleError extends Error {}

/**
 * 日を登録する（ページの btnIns_onClick L10960-11093）。休暇1が全日の休暇・欠勤なら、出退勤・休憩・工数を空にして書く。
 * 確かめ（validateDay）は画面が先にして文を出すが、ここでもう一度確かめる（画面でない入口から呼ばれても、確かめを通らない値を書かない）。
 * 「休憩がありません」の確認は、画面がする
 */
export async function saveDay(session: Session, form: DayForm, draft: DayDraft, now: Date = new Date()): Promise<void> {
  const errors = validateDay(draft);
  if (errors.length > 0) throw new DayRuleError(errors.join('\n'));
  if (session.demo) return demo.saveDemoDay(form, draft);
  const { person, date, workType, empClass } = form;
  const empNo = person.empNo;
  const { d, fullDay } = draftToSave(draft);
  const work = draftWorkMinutes(d);
  const base = baseMinutes(empClass);
  await inTransaction(TIMS_DAY, TIMS_TABLES.day, async (w) => {
    const read = { transId: w.transId };
    // 申請の表（t_work_apply）はここで書かないので、使う読み取りを先にまとめて並べて送る
    const [timedApplies, compApplied, furiSource, compSource] = await Promise.all([
      fullDay ? Promise.resolve([]) : fetchTimedApplies(empNo, date, read),
      hasTransferApply(empNo, date, ['代休'], read),
      isApprovedFuriSource(empNo, date, read),
      fetchCompDaySource(empNo, date, read),
    ]);
    const timedProblem = fullDay ? null : timedLeaveProblem(timedApplies, d);
    if (timedProblem) throw new DayRuleError(timedProblem);
    // 代休の申請の休日出勤日なら、代休が付かない時間には減らせない（ページの daikyuChk）
    if (compApplied && base > work) throw new DayRuleError('代休申請の元日のため代休が減る操作はできません。\n申請を取り消すか代休が付与される時間で再度登録してください。');

    const a = assignmentOn(person, todayString(now));
    const [n1, n2] = fullDay ? [0, 0] : nightMinutesOf(d.start, d.end, d.breaks);
    // 休日に働いた時間（管理監督者は書かない。所定・法定休日でなければ書かず、前の値のまま。ページと同じ）
    const holidayKind = holidayWorkKindOf(empClass, workType);
    await upsertDay(
      w,
      {
        date,
        empNo,
        empName: person.name,
        deptId: a.deptId,
        deptName: a.deptName,
        empClass,
        workType,
        workMinutes: d.start || d.end ? work : null,
        start: d.start,
        end: d.end,
        breaks: d.breaks,
        overMinutes: overMinutesOf(empClass, workType, work),
        night1: n1,
        night2: n2,
        leave1: d.leave1,
        timedLeaves: d.leave1TimeUnit ? { leave1Span: d.leave1Span, leave2: d.leave2, leave2Span: d.leave2Span } : null,
        isLate: form.choices.late.some((l) => l.kind === '遅刻申請'),
        isEarlyLeave: form.choices.late.some((l) => l.kind === '早退申請'),
        isHolidayWork: workType.includes('休日') && d.leave1 !== '振休',
        remarks: d.remarks,
        holidayWork: holidayKind ? { kind: holidayKind, minutes: work } : null,
      },
      { userId: session.username, at: now },
    );

    if (fullDay) {
      await deleteProjectLines(w, empNo, date);
    } else {
      await replaceProjectLines(w, { empNo, empName: person.name, date }, d.lines);
      // 休日に働いたら代休を付ける（ページの daikyuAdd。振出の日と、代休を申請済みの日は付け直さない）
      if (!compApplied && workType.includes('休日') && !furiSource) {
        if (base <= work) await grantCompDay(w, compDayGrantOf(empNo, person.name, date));
        else await removeCompDay(w, empNo, date);
      }
    }
    await manageCompDay(w, empNo, date, d, compSource, fullDay, base, work);
    await rebuildMonth(w, person, date.slice(0, 7), now);
  });
}

/**
 * 振休・代休を取った日の、代休の付与の始末（ページの daikyuManage L11844-11993）。source はその日の代休の申請の元の日。
 * ページはここで「代休を申請しているか」をもう一度読んで止めるが、その場合は saveDay の始めで止まっているので読まない
 */
async function manageCompDay(w: Writer, empNo: string, date: string, d: DayDraft, source: string | null, fullDay: boolean, base: number, work: number): Promise<void> {
  if (d.leave1 === '振休') {
    await removeCompDay(w, empNo, date);
    return;
  }
  if (d.leave1 === '代休' && source) await markCompDay(w, empNo, source, true);
  if (fullDay || base <= work) return;
  await removeCompDay(w, empNo, date);
}

/** 日を消す（ページの btnDel_onClick L10900-10958）。日の登録の画面のほか、勤務表の行を左へスワイプしたときも呼ぶ（人と日だけを使う） */
export async function deleteDay(session: Session, form: Pick<DayForm, 'person' | 'date'>, now: Date = new Date()): Promise<void> {
  if (session.demo) return demo.deleteDemoDay(form.date);
  const { person, date } = form;
  const empNo = person.empNo;
  await inTransaction(TIMS_DAY, TIMS_TABLES.day, async (w) => {
    const read = { transId: w.transId };
    if (await hasTransferApply(empNo, date, ['代休', '振休'], read)) {
      throw new DayRuleError('代休申請又は振休申請の元日のため削除はできません。\n申請を取り消してから削除をしてください。');
    }
    await deleteDayRow(w, empNo, date, { userId: session.username, at: now });
    await deleteProjectLines(w, empNo, date);
    // ページは月の集計のあとで代休を消し、付与の数を 1 引き直す。ここでは先に消してから数える（同じ結果で、付与がない日に引きすぎない）
    await removeCompDay(w, empNo, date);
    await rebuildMonth(w, person, date.slice(0, 7), now);
  });
}

/** まとめて写したときの 1 日分の結果（error は書けなかった理由。書けた日は null） */
export type PasteResult = { date: string; error: string | null };

/**
 * from の日の出勤・退勤・休憩・工数を、dates の日へ写して登録する（勤務表で、いくつもの日を選んで写す）。
 * 1 日ずつ、その日を読み、別の日から写すのと同じに写し（loadCopy と同じ copyOnto）、日の登録と同じ確かめ（validateDay）をしてから書く。
 * 書けなかった日は理由を残して次の日へ進む（書けた日は書いたまま）。ログアウトした（SessionExpiredError）ときだけ、そこで止める。
 * each は 1 日分の読み書きを包む（画面は withSession を渡す。ログインが切れたら入り直して、その日だけやり直す）
 */
export async function pasteDays(
  session: Session,
  empNo: string,
  from: string,
  dates: readonly string[],
  today: string,
  viewer: Viewer,
  each: (work: () => Promise<void>) => Promise<void> = (work) => work(),
): Promise<PasteResult[]> {
  const results: PasteResult[] = [];
  // 写す元の日は、どの日へ写すときも同じなので 1 回だけ読む（読めなかったら、次の日でもう一度読む）
  let source: Promise<CopySource> | null = null;
  const sourceOnce = () =>
    (source ??= fetchCopySource(empNo, from).catch((e: unknown) => {
      source = null;
      throw e;
    }));
  for (const date of dates) {
    try {
      await each(async () => {
        // その日と、写す元・プロジェクトの終わりの日を並べて読む（見本は loadCopy が見本から写す）
        const [form, parts] = await Promise.all([
          loadDay(session, empNo, date, today, viewer),
          session.demo ? null : Promise.all([sourceOnce(), fetchProjectEnds(addMonths(date, -1), addMonths(date, 1))]),
        ]);
        if (form.readOnly) throw new DayRuleError(form.readOnlyReason);
        const copied = parts ? copyOnto(form.draft, parts[0], parts[1], date) : await loadCopy(session, empNo, from, date, form.draft);
        // 登録済みの日に上書きするときも、その日の備考は残す（コピーは備考を空にする）
        const draft: DayDraft = { ...copied, remarks: form.draft.remarks, breaks: packBreaks(copied.breaks), lines: copied.lines.filter((l) => l.projectNo || l.minutes) };
        const errors = validateDay(draft);
        if (errors.length > 0) throw new DayRuleError(errors.join('\n'));
        await saveDay(session, form, draft);
      });
      results.push({ date, error: null });
    } catch (e) {
      if (e instanceof SessionExpiredError) throw e;
      results.push({ date, error: describeError(e) });
    }
  }
  return results;
}

// ---------------------------------------------------------------- 月の集計と休暇の残り

/**
 * 休暇の残り（ページの leaveMan3。kind は 有休・リフレッシュ休暇・介護休暇・看護休暇）。
 * lastApproved: 最後に承認された月を読んであれば渡す（いくつもの種類をまとめて数えるとき、同じ物を何度も読まない）
 */
export async function computeLeaveBalance(
  person: TimsPerson,
  kind: string,
  baseDate: string,
  options: { transId?: number; signal?: AbortSignal } = {},
  lastApproved?: Promise<Awaited<ReturnType<typeof fetchLastApprovedMonth>>>,
): Promise<LeaveBalance> {
  const screen = TIMS_ATTENDANCE;
  const last = await (lastApproved ?? fetchLastApprovedMonth(person.empNo, screen, options));
  const ranges = leaveRanges(baseDate, last, person.useStartDate);
  const inputs = await fetchLeaveInputs(person.empNo, kind, baseDate, ranges.fiscalYear, ranges.use, ranges.apply, screen, options);
  return { kind, ...leaveTally(baseDate, inputs.grants, inputs.uses, inputs.applies, ranges.apply) };
}

/**
 * 月の集計を書き直す（ページの attdMonUpsert）。同じトランザクションの中で日の行を読み直して数える。
 * 36 協定の時間も一緒に書く（ページは勤務表を見るたびに書く。ここでは見るだけでは書かない）
 */
/** いくつもの種類の休暇の残り（最後に承認された月は 1 回だけ読む） */
export async function computeLeaveBalances(person: TimsPerson, kinds: readonly string[], baseDate: string, options: { transId?: number; signal?: AbortSignal } = {}): Promise<LeaveBalance[]> {
  if (kinds.length === 0) return [];
  const last = fetchLastApprovedMonth(person.empNo, TIMS_ATTENDANCE, options);
  return Promise.all(kinds.map((k) => computeLeaveBalance(person, k, baseDate, options, last)));
}

export async function rebuildMonth(w: Writer, person: TimsPerson, month: string, now: Date = new Date()): Promise<void> {
  const screen = TIMS_ATTENDANCE;
  const read = { transId: w.transId };
  const [records, balance, compGave] = await Promise.all([
    fetchMonthRecords(person.empNo, month, screen, read),
    computeLeaveBalance(person, '有休', `${month}-01`, read),
    countCompDaysGranted(person.empNo, month, screen, read),
  ]);
  const a = assignmentOn(person, todayString(now));
  await upsertMonth(w, {
    month,
    empNo: person.empNo,
    empName: person.name,
    deptId: a.deptId,
    deptName: a.deptName,
    empClass: a.empClass,
    paidLeaveRemaining: { days: balance.remainingDays, minutes: balance.remainingMinutes },
    compDaysGranted: compGave,
    kyotei36: kyotei36Of(month, records),
    totals: monthTotalsOf(records),
  });
}

// ---------------------------------------------------------------- 勤務表申請

export async function loadApproverCandidates(session: Session, applicant: TimsPerson, date: string, viewer: TimsPerson): Promise<Candidate[]> {
  if (session.demo) return demo.DEMO_APPROVERS;
  const pool = await fetchApproverPool();
  return approverCandidates(pool, applicant, date, viewer.isAdmin || viewer.dataAll);
}

/** 勤務表申請の結果（承認者へのメールが送れたか） */
export type ApplyResult = { applyNo: number; mailed: boolean };

/**
 * 勤務表を申請する（ページの btnApply_onClick → chkAttdApply → attdApply.apply）。
 * 確かめ（未登録の日・要る申請）、空いている休日の行の補い、使わなかった代休の戻し、申請番号、月の行の更新を1つのトランザクションで書き、
 * そのあとで第1承認者に承認依頼のメールを送る
 */
export async function applyMonth(session: Session, month: AttendanceMonth, first: Approver, second: Approver | null, now: Date = new Date()): Promise<ApplyResult> {
  if (session.demo) return demo.applyDemoMonth(month.month);
  const { person } = month;
  const empNo = person.empNo;
  const ym = month.month;
  if (!isMonthOpen(month.summary.status)) throw new DayRuleError(`既に ${month.summary.status.slice(0, 2)} されています`);
  if (month.days.some((d) => d.unregistered)) throw new DayRuleError('未登録の日があります');
  const screen = TIMS_ATTENDANCE;
  const stamp = nowStamp(now);
  const today = dashed(stamp.date);
  const applyNo = await inTransaction(screen, TIMS_TABLES.monthApply, async (w) => {
    const read = { transId: w.transId };
    const a = assignmentOn(person, today);
    const empClass = month.summary.empClass || a.empClass;
    // 空いている休日・退職後・休職の日に行を補う（ページの chkWorkTp）
    const existing = new Map((await fetchMonthRecords(empNo, ym, screen, read)).map((r) => [r.date, r]));
    const fill: MonthDayFill[] = [];
    for (const day of month.days) {
      const r = existing.get(day.date);
      let workType: string | null = null;
      if (person.retireDate !== null && person.retireDate < day.date) workType = '退職';
      else if (isAbsenceType(day.workType)) workType = day.workType;
      else if (day.offDay && (!r || r.end === 0)) workType = (empClass === '管理監督者' ? '監督' : '一般') + (isSunday(day.date) ? '・法定休日' : '・所定休日');
      if (!workType) continue;
      fill.push({
        date: day.date,
        empNo,
        empName: person.name,
        deptId: month.summary.deptId || a.deptId,
        deptName: month.summary.deptName || a.deptName,
        empClass,
        workType,
      });
    }
    await fillMonthDays(w, fill);
    if (!month.summary.exists) {
      await insertMonthRow(w, { month: ym, empNo, empName: person.name, deptId: a.deptId, deptName: a.deptName, empClass: a.empClass });
    }
    // 要る申請がそろっているか（ページの chkApply）
    // 日の行は補ったあとで読む。申請と申請番号は、それと並べて読む
    const [records, { applies, furiApplies }, knownNo] = await Promise.all([
      fetchMonthRecords(empNo, ym, screen, read),
      fetchMonthApplies(empNo, ym, screen, read),
      fetchMonthApplyNo(empNo, ym, screen, read),
    ]);
    const missing = missingApplies(records, applies, furiApplies);
    if (missing.length > 0) throw new DayRuleError(missing.join('\n'));
    // 使わなかった代休を戻す（ページの setNoUsedBack。却下のあとの出し直しでも、使った代休は戻さない）
    const from = `${ym}-01`;
    const to = monthEnd(ym);
    for (const ap of applies) {
      if (ap.kind !== '代休' || !ap.transferDate) continue;
      let unused = false;
      for (let day = ap.from < from ? from : ap.from; day <= (ap.to ?? ap.from) && day <= to; day = addDays(day, 1)) {
        const r = records.find((x) => x.date === day);
        if (!r || (r.leave1 !== '代休' && r.leave2 !== '代休')) unused = true;
      }
      if (unused) await markCompDay(w, empNo, ap.transferDate, false, fiscalYearOf(from));
    }
    const no = knownNo ?? (await takeMonthApplyNo(w, empNo, ym));
    const affected = await startMonthApply(w, empNo, ym, { applyNo: no, applied: stamp, first, second });
    if (affected === 0) throw new DayRuleError('勤務表の月の行が見つかりませんでした。');
    return no;
  });
  const mailed = await mailMonthApply(person, applyNo, stamp, first);
  return { applyNo, mailed };
}

/** 勤務表申請の承認依頼のメール（ページの mailObjForApply。第1承認者だけ） */
async function mailMonthApply(person: TimsPerson, applyNo: number, stamp: { date: string; time: string }, first: Approver): Promise<boolean> {
  try {
    const target = await fetchTimsPerson(first.empNo, dashed(stamp.date), TIMS_ATTENDANCE);
    if (!target?.email) return false;
    const name = person.name;
    const facts = { applyNo, kind: '勤務表', title: `${stamp.date}_${name}_勤務表`, empName: name, applyDate: stamp.date, applyTime: stamp.time, remarks: '', comment: '' };
    const mail = requestMail(facts, timsUrl('frmAttendance', `apply_no=${applyNo}&mode=approve&emp_no=${person.empNo}`));
    await sendTimsMail({ to: [target.email], cc: [], ...mail }, TIMS_ATTENDANCE);
    return true;
  } catch {
    return false;
  }
}

