// 勤怠 TiMS の読み書きで共通に使う物（社員・行の読み替え・特殊な勤務体系・休日）。
// 返事の生の形（列の名前・日付の書き方）は、ここで src/models/attendance.ts の形に直す。
import type { Approver } from '../../../models/employee';
import type { ApplyStatus, DayRecord, Furikyu, MonthSummary, MonthTotals, Span, SpecialSchedule, TimsPerson, WorkApply, WrittenBy } from '../../../models/attendance';
import { toEmployee } from '../employee';
import { fetchHolidays } from '../holidays';
import { getData, sendMail, type Mail, type RunScreen, type Row } from '../session/client';
import { sql } from '../session/sql';
import { japanTime } from '../../../core/clock';
import { SERVER_URL } from '../../../core/config';
import { calendarDateOf, countOf, textOf } from '../values';
import { monthEnd, slash } from '../../../core/calendar';

export type ReadOptions = { signal?: AbortSignal; transId?: number };

export { slash };

/** 'YYYY-MM' → 202612（ページの work_ym。数で比べる） */
export function ymNumber(month: string): number {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('年月が正しくありません');
  return Number(month.replace('-', ''));
}

/** 'YYYY-MM' の月の1日と末日（'YYYY/MM/DD'） */
export function monthRange(month: string): { from: string; to: string } {
  return { from: slash(`${month}-01`), to: slash(monthEnd(month)) };
}

/** 勤怠の社員を読む（ページの emp.init の列。ほかの人の承認者になっているかも数える）。いなければ null */
export async function fetchTimsPerson(empNo: string, today: string, screen: RunScreen, options: ReadOptions = {}): Promise<TimsPerson | null> {
  const day = slash(today);
  const { rows } = await getData(
    sql`select e.emp_no, e.emp_nm, e.emp_kana, e.email, e.switch_dt, e.is_valid, e.use_start_dt, e.data_auth, e.is_admin,
      e.emp_class1, e.dept_id1, e.dept_nm1, e.auth_id_1st1, e.auth_nm_1st1, e.auth_id_2nd1, e.auth_nm_2nd1,
      e.emp_class2, e.dept_id2, e.dept_nm2, e.auth_id_1st2, e.auth_nm_1st2, e.auth_id_2nd2, e.auth_nm_2nd2, t2.retire_dt,
      (select count(*) from TMS_Emp a where a.is_valid = 1 and a.emp_no <> e.emp_no and (
        (a.switch_dt <= ${day} and (a.auth_id_1st2 = e.emp_no or a.auth_id_2nd2 = e.emp_no))
        or ((a.switch_dt is null or a.switch_dt > ${day}) and (a.auth_id_1st1 = e.emp_no or a.auth_id_2nd1 = e.emp_no))
      )) as approves
      from TMS_Emp e left join emp t2 on e.emp_no = t2.emp_cd where e.emp_no = ${empNo}`,
    { screen, ...options },
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    ...toEmployee(r),
    email: textOf(r.email),
    retireDate: calendarDateOf(r.retire_dt),
    useStartDate: calendarDateOf(r.use_start_dt),
    isAdmin: countOf(r.is_admin) === 1,
    dataAll: textOf(r.data_auth) === 'ALL',
    isApprover: countOf(r.is_admin) === 1 || countOf(r.approves) > 0,
  };
}

let holidayCache: { at: number; days: Set<string> } | null = null;

/** 会社の休日（s_holiday）。1 時間だけ覚えておく */
export async function companyHolidays(options: ReadOptions = {}): Promise<Set<string>> {
  if (holidayCache && Date.now() - holidayCache.at < 3_600_000) return holidayCache.days;
  const list = await fetchHolidays({ signal: options.signal });
  holidayCache = { at: Date.now(), days: new Set(list.map((h) => h.date)) };
  return holidayCache.days;
}

/** 特殊な勤務体系（休職・週休3日など）。from〜to にかかる行 */
export async function fetchSpecials(empNo: string, from: string, to: string, screen: RunScreen, options: ReadOptions = {}): Promise<SpecialSchedule[]> {
  const { rows } = await getData(
    sql`select dt_from, dt_to, work_tp from t_work_schedule where emp_no = ${empNo} and dt_from <= ${slash(to)} and dt_to >= ${slash(from)} order by dt_from`,
    { screen, ...options },
  );
  return rows.flatMap((r) => {
    const f = calendarDateOf(r.dt_from);
    const t = calendarDateOf(r.dt_to);
    return f && t ? [{ from: f, to: t, workType: textOf(r.work_tp) }] : [];
  });
}

/** 承認済の振休で、from〜to に振替先か振替元がある物 */
export async function fetchFurikyu(empNo: string, from: string, to: string, screen: RunScreen, options: ReadOptions = {}): Promise<Furikyu[]> {
  const f = slash(from);
  const t = slash(to);
  const { rows } = await getData(
    sql`select dt_from, transfer_dt from t_work_apply where emp_no = ${empNo} and apply_tp = '振休' and apply_status = '承認済'
      and ((dt_from between ${f} and ${t}) or (transfer_dt between ${f} and ${t}))`,
    { screen, ...options },
  );
  return rows.flatMap((r) => {
    const a = calendarDateOf(r.dt_from);
    const b = calendarDateOf(r.transfer_dt);
    return a && b ? [{ from: a, transfer: b }] : [];
  });
}

function approverOf(id: unknown, name: unknown): Approver | null {
  const empNo = textOf(id);
  return empNo ? { empNo, name: textOf(name) } : null;
}

export function statusOf(value: unknown): ApplyStatus {
  const s = textOf(value);
  return s === '申請中' || s === '承認済' || s === '却下' || s === '取消' ? s : '';
}

const span = (from: unknown, to: unknown): Span => ({ from: countOf(from), to: countOf(to) });

/** t_attendance の行（select *、または同じ列の名前） */
export function toDayRecord(r: Row): DayRecord | null {
  const date = calendarDateOf(r.work_dt);
  if (!date) return null;
  return {
    date,
    workType: textOf(r.work_tp),
    start: countOf(r.work_stt_tm),
    end: countOf(r.work_end_tm),
    breaks: [1, 2, 3, 4].map((i) => span(r[`break_tm_from${i}`], r[`break_tm_to${i}`])),
    leave1: textOf(r.leave_tp1),
    leave1Span: span(r.leave_tm_from1, r.leave_tm_to1),
    leave2: textOf(r.leave_tp2),
    leave2Span: span(r.leave_tm_from2, r.leave_tm_to2),
    workMinutes: countOf(r.work_tm),
    overMinutes: countOf(r.over_tm),
    holidayWork1: countOf(r.holiday_work1),
    holidayWork2: countOf(r.holiday_work2),
    night1: countOf(r.over_night1),
    night2: countOf(r.over_night2),
    isLate: countOf(r.is_late) === 1,
    isEarlyLeave: countOf(r.is_early_leave) === 1,
    isHolidayWork: countOf(r.is_holiday_work) === 1,
    remarks: textOf(r.remarks) === 'null' ? '' : textOf(r.remarks),
    telework: countOf(r.is_tw) > 0,
  };
}

/** t_work_apply の行（select *） */
export function toWorkApply(r: Row): WorkApply | null {
  const from = calendarDateOf(r.dt_from);
  const applyNo = countOf(r.apply_no);
  if (!from || !applyNo) return null;
  return {
    applyNo,
    applyDate: calendarDateOf(r.apply_dt) ?? '',
    applyTime: timeText(r.apply_tm),
    empNo: textOf(r.emp_no),
    empName: textOf(r.emp_nm),
    kind: textOf(r.apply_tp),
    title: textOf(r.apply_title),
    from,
    to: calendarDateOf(r.dt_to),
    transferDate: calendarDateOf(r.transfer_dt),
    tmFrom: countOf(r.tm_from),
    tmTo: countOf(r.tm_to),
    reason: textOf(r.reason),
    remarks: textOf(r.remarks),
    status: statusOf(r.apply_status),
    approver1: approverOf(r.approver_id1, r.approver1),
    approve1Date: calendarDateOf(r.approve_dt1),
    approver2: approverOf(r.approver_id2, r.approver2),
    approve2Date: calendarDateOf(r.approve_dt2),
    comment: textOf(r.comment),
    workType: textOf(r.work_tp),
    deptCode: textOf(r.dept_cd),
    deptName: textOf(r.dept_nm),
  };
}

/** 'HH:MM:SS'・'HH:MM' の時刻を 'HH:MM' に（空は空） */
export function timeText(value: unknown): string {
  const m = textOf(value).match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

/** 月の集計の数と t_attd_mon の列（ページの attdMonUpsert L11535-11726） */
export const MONTH_TOTAL_COLUMNS: { readonly [K in keyof MonthTotals]: string } = {
  workDays: 'work_days',
  holidayWorkDays: 'holiday_work',
  workMinutes: 'work_tm',
  lateDays: 'late_days',
  earlyLeaveDays: 'early_lv_days',
  paidLeaveDays: 'paid_leave',
  paidLeaveMinutes: 'paid_tm',
  specialLeaveDays: 'special_leave',
  specialLeavePaidDays: 'special_leave_paid',
  specialLeaveUnpaidDays: 'special_leave_unpaid',
  refreshLeaveDays: 'refresh_leave',
  nursingLeaveDays: 'nursing_leave',
  careLeaveDays: 'care_leave',
  specialLeaveMinutes: 'special_leave_tm',
  nursingLeaveMinutes: 'nursing_leave_tm',
  careLeaveMinutes: 'care_leave_tm',
  absenceDays: 'absence',
  compDays: 'comp_day',
  overMinutes: 'over_tm',
  holidayWork1: 'holiday_work1',
  holidayWork2: 'holiday_work2',
  night1: 'over_night1',
  night2: 'over_night2',
};

const TOTAL_KEYS = Object.keys(MONTH_TOTAL_COLUMNS) as (keyof MonthTotals)[];

/** 月の集計の数を、書く列に直す */
export function monthTotalColumns(totals: MonthTotals): Record<string, number> {
  return Object.fromEntries(TOTAL_KEYS.map((k) => [MONTH_TOTAL_COLUMNS[k], totals[k]]));
}

/** t_attd_mon の行（select *）。行がなければ空の集計 */
export function toMonthSummary(r: Row | undefined): MonthSummary {
  return {
    exists: r !== undefined,
    applyNo: countOf(r?.apply_no),
    applyDate: calendarDateOf(r?.apply_dt) ?? '',
    applyTime: timeText(r?.apply_tm),
    status: statusOf(r?.apply_status),
    approver1: approverOf(r?.approver_id1, r?.approver1),
    approve1Date: calendarDateOf(r?.approve_dt1),
    approver2: approverOf(r?.approver_id2, r?.approver2),
    approve2Date: calendarDateOf(r?.approve_dt2),
    comment: textOf(r?.comment),
    empClass: textOf(r?.emp_class),
    deptId: textOf(r?.dept_id),
    deptName: textOf(r?.dept_nm),
    totals: Object.fromEntries(TOTAL_KEYS.map((k) => [k, countOf(r?.[MONTH_TOTAL_COLUMNS[k]])])) as MonthTotals,
    paidLeaveRemaining: { days: countOf(r?.paid_leave_remaining), minutes: countOf(r?.paid_leave_remaining_tm) },
    compDaysGranted: countOf(r?.comp_day_gave),
  };
}

/** 今の日時（ページの Sys.today().text と Sys.now().toStr('hh:mm')）。端末の時間帯によらず日本の時刻 */
export function nowStamp(now: Date = new Date()): { date: string; time: string; compact: string } {
  const j = japanTime(now);
  return { date: slash(j.date), time: j.time.slice(0, 5), compact: `${j.date}${j.time}`.replace(/[-:]/g, '') };
}

/** 会社のサーバーの、勤怠の画面の URL（メールに書く。ページの location.origin + pathname と同じ形） */
export function timsUrl(form: string, query: string): string {
  return `${SERVER_URL}/runapp/L_Tims/${form}/?${query}`;
}

/** トランザクションの前に定義を読んでおく表（書く表と、ほかの人が同じ行を書く表） */
export const TIMS_TABLES = {
  /** 日の登録・削除 */
  day: ['t_attendance', 't_attendance_log', 't_attd_work_details', 't_leave_setting', 't_attd_mon'],
  /** 申請・承認・却下・取消・一括承認 */
  apply: ['t_work_apply', 't_leave_setting', 't_attendance', 't_attd_mon'],
  /** 勤務表申請 */
  monthApply: ['t_attendance', 't_attd_mon', 't_attd_mon_apply_no', 't_leave_setting'],
  /** 勤務表の承認・却下 */
  monthDecide: ['t_attd_mon'],
} as const;

/** 第1・第2承認者の列。第2承認者がいなければ第1承認者と同じにする（ページと同じ） */
export function approverColumns(first: Approver, second: Approver | null): Record<string, string> {
  const s = second ?? first;
  return { approver_id1: first.empNo, approver1: first.name, approver_id2: s.empNo, approver2: s.name };
}

/** 書き込みの記録の列（ページの update_dttm・update_id） */
export function writtenColumns(by: WrittenBy): Record<string, string> {
  return { update_dttm: nowStamp(by.at).compact, update_id: by.userId };
}

/** 勤怠のお知らせのメールを送る（ページの Mail.send と同じ口） */
export async function sendTimsMail(mail: Mail, screen: RunScreen): Promise<void> {
  await sendMail(mail, screen);
}
