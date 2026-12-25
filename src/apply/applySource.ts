// 勤怠の申請（新規・詳細・承認・却下・取消）を、どこから読み・どこへ書くか（いまは EZCraft の内部の口。src/server/ezcraft/tims/）。
// 確かめの順と文言・書く列・メールは、今のページ（frmApply_* の processData・btnDone・btnCancel）と同じ。
// ページと違い、どの操作も 1 つのトランザクションにまとめ、メールが送れなければ書き込みを戻す（14 節 怪しい 1）。
// 審査用のデモは、サーバーに聞かずに端末のメモリで動く（src/demo/demoAttendance.ts）。
import {
  fetchApply,
  fetchApplyTypes,
  fetchCompGrants,
  fetchFuriBlockers,
  fetchFuriRecords,
  fetchHoursOfDay,
  fetchMonthStatus,
  fetchMyApplies,
  fetchOverlaps,
  fetchUsingRecords,
  hasAttendance,
  hasHolidayWork,
  clearLateMark,
  fixFuriDays,
  insertApply,
  updateApply,
  type ApplyType,
} from '../server/ezcraft/tims/apply';
import { companyHolidays, fetchFurikyu, fetchSpecials, fetchTimsPerson, nowStamp, sendTimsMail, TIMS_TABLES, timsUrl, type ReadOptions } from '../server/ezcraft/tims/common';
import { grantCompDay, markCompDay, removeCompDay } from '../server/ezcraft/tims/day';
import { TIMS_APPLY } from '../server/ezcraft/screens';
import { inTransaction, WriteUnknownError, type Writer } from '../server/ezcraft/session/write';
import type { Session } from '../auth/login';
import { computeLeaveBalance, computeLeaveBalances, rebuildMonth } from '../attendance/timsSource';
import { addDays, baseMinutes, compDayGrantOf, daysOfRange, holidayWorkKindOf, isAbsenceType, isOffDay, monthEnd, overMinutesOf, shiftMonth, workTypeOf } from '../attendance/timsRules';
import { todayString } from '../core/clock';
import * as demo from '../demo/demoApply';
import { assignmentOn } from '../employee/assignment';
import type { Approver } from '../models/employee';
import type { ApplyFields, FuriDayFix, LeaveBalance, PendingItem, TimsPerson, WorkApply } from '../models/attendance';
import {
  APPLY_FORMS,
  actionsOf,
  afterStep,
  applyTitle,
  approveColumns,
  byTargetDate,
  draftProblem,
  fieldsOf,
  overlapMessage,
  requestMail,
  resultMail,
  resultRecipients,
  type DecidedSteps,
  type ApplyDraft,
  type ApplyForm,
  type MailFacts,
} from './applyRules';
import { dashed, slash } from '../core/calendar';
import { describeError, SessionExpiredError } from '../server/http';

/** 申請を止める誤り（画面にそのまま出す文） */
export class ApplyError extends Error {}

// ---------------------------------------------------------------- 種類と残り

let typesCache: ApplyType[] | null = null;

async function applyTypes(options: ReadOptions = {}): Promise<ApplyType[]> {
  if (!typesCache) typesCache = await fetchApplyTypes(options);
  return typesCache;
}

/** その画面で選べる申請区分（ページの setApplyType・getApplyTp。遅刻早退はラジオの文字） */
export async function loadKinds(session: Session, form: ApplyForm, options: { signal?: AbortSignal } = {}): Promise<string[]> {
  if (form === 'frmApply_chikokuSotai') return ['遅刻', '早退'];
  if (session.demo) return demo.demoKinds(form);
  const kinds = (await applyTypes(options)).filter((t) => t.formId === form).map((t) => t.type);
  if (kinds.length === 0) throw new ApplyError(`申請区分マスタ（m_apply_type）に ${form} がありません`);
  return kinds;
}

/** 新規申請の 7 種類ごとの申請区分（承認待ちの絞り込み。遅刻早退は、loadKinds と同じくラジオの文字） */
export async function loadKindGroups(session: Session, options: { signal?: AbortSignal } = {}): Promise<{ label: string; kinds: string[] }[]> {
  const types = session.demo ? [] : await applyTypes(options);
  const kindsOf = (form: ApplyForm) => {
    if (form === 'frmApply_chikokuSotai') return ['遅刻', '早退'];
    return session.demo ? demo.demoKinds(form) : types.filter((t) => t.formId === form).map((t) => t.type);
  };
  return APPLY_FORMS.map(({ form, short }) => ({ label: short, kinds: kindsOf(form) }));
}

/** 残りを出す休暇の種類（有給・特別休暇の画面の「付与」タブ） */
export function balanceKindsOf(form: ApplyForm): string[] {
  if (form === 'frmApply_yukyu') return ['有休'];
  if (form === 'frmApply_tokkyu') return ['リフレッシュ休暇', '介護休暇', '看護休暇'];
  return [];
}

export async function loadBalances(session: Session, person: TimsPerson, kinds: readonly string[], baseDate: string, options: { signal?: AbortSignal } = {}): Promise<LeaveBalance[]> {
  if (session.demo) return kinds.map((k) => demo.demoBalance(k));
  return computeLeaveBalances(person, kinds, baseDate, options);
}

/** 代休の画面の付与（休日出勤日に付いた代休の行の合計） */
export async function loadCompGrant(session: Session, empNo: string, date: string, options: { signal?: AbortSignal } = {}) {
  if (session.demo) return { grantDays: 1, numUse: 0, remaining: 1 };
  const rows = await fetchCompGrants(empNo, { date }, options);
  return rows.reduce((s, r) => ({ grantDays: s.grantDays + r.grantDays, numUse: s.numUse + r.numUse, remaining: s.remaining + r.remaining }), { grantDays: 0, numUse: 0, remaining: 0 });
}

// ---------------------------------------------------------------- 勤務体系

/** 日ごとの勤務体系（ページの getWorkTP。noFurikyu は承認済の振休を考えない） */
async function workTypes(person: TimsPerson, days: readonly string[], read: ReadOptions, noFurikyu = false): Promise<Map<string, string>> {
  if (days.length === 0) return new Map();
  const sorted = [...days].sort();
  const from = sorted[0];
  const to = sorted[sorted.length - 1];
  const [holidays, specials, furikyu] = await Promise.all([
    companyHolidays(read),
    fetchSpecials(person.empNo, from, to, TIMS_APPLY, read),
    noFurikyu ? Promise.resolve([]) : fetchFurikyu(person.empNo, from, to, TIMS_APPLY, read),
  ]);
  return new Map(days.map((d) => [d, workTypeOf(d, assignmentOn(person, d).empClass, isOffDay(d, holidays), specials, furikyu)]));
}

/** 画面で日付を選んだときの勤務体系（札に出す） */
export async function loadWorkType(session: Session, person: TimsPerson, date: string, noFurikyu = false, options: { signal?: AbortSignal } = {}): Promise<string> {
  if (session.demo) return demo.demoWorkType(date);
  return (await workTypes(person, [date], options, noFurikyu)).get(date) ?? '';
}

// ---------------------------------------------------------------- 新規

/** 申請の結果。mailed: 承認者へのメールを送れたか（送れなくても申請は出ている。画面は、承認者に知らせるよう出す） */
export type SubmitResult = { applyNo: number; mailed: boolean };

/** 承認・却下・取消の結果。mailed: お知らせのメールを送れたか（送れなくても、書き込みは済んでいる） */
export type DecideResult = { mailed: boolean };

/**
 * 書き込みが済んでから（commit のあと）、お知らせのメールを送る。送れたら true。送れなくても投げない:
 * 書き込みはもう戻せず、ここでログインの切れなどを投げると、入り直した画面が同じ書き込みをもう一度してしまう。
 * ページは commit の前に送る（commit が失敗すると、ない申請のメールが届く）。アプリは、一括承認・勤務表申請と同じく、あとで送る
 */
export async function sendAfterCommit(mail: Mail, screen: Parameters<typeof sendTimsMail>[1]): Promise<boolean> {
  try {
    await sendTimsMail({ cc: [], ...mail }, screen);
    return true;
  } catch {
    return false;
  }
}

/**
 * 申請する（ページの btnDone → processData → frmAuthorizer → saveApply.ins）。
 * 確かめ・申請の行・代休の付与の更新を 1 つのトランザクションで行い、承認依頼のメールは、その中で作って、済んでから送る
 * （承認者のメールアドレスが分からなければ、ページと同じく申請を出さない）
 */
export async function submitApply(session: Session, person: TimsPerson, draft: ApplyDraft, first: Approver, second: Approver | null, now: Date = new Date()): Promise<SubmitResult> {
  if (session.demo) {
    checkDraft(draft);
    return { ...(await demo.submitDemoApply(person, draft, first, second, now)), mailed: true };
  }
  const stamp = nowStamp(now);
  const today = todayString(now);
  const { applyNo, mail } = await inTransaction(TIMS_APPLY, TIMS_TABLES.apply, async (w) => {
    const read = { transId: w.transId };
    // 承認依頼の宛先と画面の URL は、確かめと並べて読んでおく
    const targetP = early(fetchTimsPerson(first.empNo, today, TIMS_APPLY, read));
    const formP = early(applyTypes(read));
    const { fields, compGrant } = await checkNewApply(person, draft, read);
    const title = applyTitle(draft, person.name);
    const applyNo = await insertApply(w, {
      ...fields,
      applied: stamp,
      empNo: person.empNo,
      empName: person.name,
      deptCode: assignmentOn(person, draft.from).deptId,
      // ページは今日の組織名を入れる（14 節 7）
      deptName: assignmentOn(person, today).deptName,
      kind: draft.kind,
      title,
      from: draft.from,
      reason: draft.reason,
      remarks: draft.remarks,
      applicantId: session.username,
      applicantName: person.name,
      first,
      second,
    });
    if (compGrant) await markCompDay(w, person.empNo, compGrant, true);
    await formP;
    const target = await targetP;
    if (!target?.email) throw new ApplyError('メール送信に失敗しました');
    const facts: MailFacts = { applyNo, kind: draft.kind, title, empName: person.name, applyDate: today, applyTime: stamp.time, remarks: draft.remarks, comment: '' };
    const mail = requestMail(facts, await applyUrl(draft.kind, `apply_no=${applyNo}&mode=approve&emp_no=${person.empNo}`, read));
    return { applyNo, mail: { to: [target.email], ...mail } };
  });
  return { applyNo, mailed: await sendAfterCommit(mail, TIMS_APPLY) };
}

/** まとめて残業申請の 1 日分 */
export type OverDay = { date: string; tmFrom: number; tmTo: number };

/**
 * まとめて出した申請の 1 日分の結果（error は出せなかった理由。出せた日は null）。
 * unsure は、書き込みを確定する返事が分からなかった日（サーバーには届いて、申請できていることがある）。
 * mailed は、出せた日の、承認者へのメールを送れたか
 */
export type BulkResult = { date: string; error: string | null; unsure?: boolean; mailed?: boolean };

/**
 * 1 日 1 件の申請をまとめて出す（まとめて残業申請・飛び飛びの日の有給）。drafts の順に submitApply を呼ぶ
 * （ページで 1 件ずつ出すのと同じ確かめを通り、承認者には 1 件ごとに依頼のメールが届く。有給の残りは、先に出した申請中の分も引いて数える）。
 * 出せなかった日は理由を results に残して次へ進む（出せた日は出したまま）。日は draft.from で見分ける（同じ日を 2 つ渡さない）。
 * ログインが切れた（SessionExpiredError）ときは、そこで止めて投げ直す。results は呼ぶ側が持つ配列で、止まったときもそれまでの結果が残る。
 * 画面は全体を 1 回だけ withSession（useWrite の run）で包む: 入り直したら同じ results でもう一度呼ばれ、results にある日は飛ばして続きから出す
 * （出した日を出し直さない。入り直しをやめたら、残りの日は出さずに終わる）
 */
export async function submitApplies(
  session: Session,
  person: TimsPerson,
  drafts: readonly ApplyDraft[],
  first: Approver,
  second: Approver | null,
  results: BulkResult[] = [],
): Promise<BulkResult[]> {
  for (const draft of drafts) {
    if (results.some((r) => r.date === draft.from)) continue;
    try {
      const { mailed } = await submitApply(session, person, draft, first, second);
      results.push({ date: draft.from, error: null, mailed });
    } catch (e) {
      if (e instanceof SessionExpiredError) throw e;
      const error = describeError(e);
      // 書けたか分からないのは、commit の返事が分からなかったときだけ（その前の通信の失敗は、何も残らない）
      results.push({ date: draft.from, error, unsure: e instanceof WriteUnknownError });
    }
  }
  return results;
}

/** 残業申請をまとめて出す（勤務表の「残業一括申請」）。1 日を 1 件の残業申請にして submitApplies で出す。理由・備考・承認者は全部の日で同じ */
export function submitOverApplies(
  session: Session,
  person: TimsPerson,
  kind: string,
  days: readonly OverDay[],
  text: { reason: string; remarks: string },
  first: Approver,
  second: Approver | null,
  results: BulkResult[] = [],
): Promise<BulkResult[]> {
  const drafts = days.map((d): ApplyDraft => ({ form: 'frmApply_zangyo', kind, from: d.date, to: d.date, transferDate: '', tmFrom: d.tmFrom, tmTo: d.tmTo, ...text }));
  return submitApplies(session, person, drafts, first, second, results);
}

/**
 * 先に送っておく読み取り。互いに関係ない読み取りを並べて送り、結果はページと同じ順に確かめる（待ちは一番長い物の分だけ）。
 * 前の確かめで止まって待たなかった物の失敗も、拾い損ねない
 */
function early<T>(p: Promise<T>): Promise<T> {
  p.catch(() => undefined);
  return p;
}

/** 申請区分の画面 id（ページの getFormid。勤務表は frmAttendance） */
async function applyUrl(kind: string, query: string, read: ReadOptions): Promise<string> {
  const form = kind === '勤務表' ? 'frmAttendance' : (await applyTypes(read)).find((t) => t.type === kind)?.formId;
  if (!form) throw new ApplyError(`申請区分マスタ（m_apply_type）に ${kind} がありません`);
  return timsUrl(form, query);
}

/** 入力だけで分かる確かめ（サーバーに聞かない。デモもここは通す） */
function checkDraft(draft: ApplyDraft): void {
  const problem = draftProblem(draft);
  if (problem) throw new ApplyError(problem);
}

/** 申請の前の確かめ（ページの各画面の processData）。種類ごとの欄と、代休で使う付与の日 */
async function checkNewApply(person: TimsPerson, draft: ApplyDraft, read: ReadOptions): Promise<{ fields: ApplyFields; compGrant: string | null }> {
  const { form, from } = draft;
  const f = fieldsOf(form, draft.kind);
  const empNo = person.empNo;
  if (!person.email) throw new ApplyError('社員情報に不備があるため、申請できません');
  checkDraft(draft);


  const days = f.to ? daysOfRange(from, draft.to) : [from];
  // 確かめに使う読み取りは、種類ごとに先にまとめて送る（確かめる順はページと同じ）
  const typesP = early(workTypes(person, form === 'frmApply_hurikyu' ? [...days, draft.transferDate] : days, read));
  const statusP = new Map<string, Promise<string>>();
  const statusOf = (target: string) => {
    let p = statusP.get(target);
    if (!p) statusP.set(target, (p = early(fetchMonthStatus(empNo, target, read))));
    return p;
  };
  statusOf(from);
  if (form === 'frmApply_hurikyu') statusOf(draft.transferDate);
  const overlapQ = overlapQuery(person, draft, days);
  const overlapsP = overlapQ ? early(fetchOverlaps(overlapQ, read)) : Promise.resolve([]);
  const balanceP = form === 'frmApply_yukyu' || form === 'frmApply_tokkyu' ? early(checkLeaveBalance(person, draft, days.length, read)) : null;
  const holidayWorkP = form === 'frmApply_daikyu' ? early(hasHolidayWork(empNo, draft.transferDate, read)) : null;
  const grantsP = form === 'frmApply_daikyu' ? early(fetchCompGrants(empNo, { grantDate: draft.transferDate }, read)) : null;
  const attendedP = form === 'frmApply_hurikyu' ? early(hasAttendance(empNo, from, read)) : null;

  const types = await typesP;
  const typeOf = (d: string) => types.get(d) ?? '';
  const common = (target: string) => {
    if (person.retireDate !== null && person.retireDate < target) throw new ApplyError('退職日以降は申請できません');
    if (isAbsenceType(typeOf(target))) throw new ApplyError(`${typeOf(target)}中のため、申請できません。`);
  };
  const monthOpen = async (target: string) => {
    const status = await statusOf(target);
    if (status === '承認済' || status === '申請中') throw new ApplyError(`勤務表${status}のため、申請できません。`);
  };
  const noOverlaps = async () => {
    const hits = await overlapsP;
    if (hits.length > 0) throw new ApplyError(overlapMessage(draft, hits));
  };
  const row: ApplyFields = { workType: typeOf(from) };
  let compGrant: string | null = null;

  switch (form) {
    case 'frmApply_zangyo':
    case 'frmApply_chikokuSotai':
    case 'frmApply_kyuzitu': {
      common(from);
      await monthOpen(from);
      const holiday = typeOf(from).includes('休日');
      if (form === 'frmApply_kyuzitu' ? !holiday : holiday) throw new ApplyError(form === 'frmApply_kyuzitu' ? '対象日に平日が選択されています' : '対象日に休日が選択されています');
      await noOverlaps();
      row.tmFrom = draft.tmFrom;
      if (form !== 'frmApply_chikokuSotai') row.tmTo = draft.tmTo;
      break;
    }
    case 'frmApply_yukyu':
    case 'frmApply_tokkyu': {
      for (const d of days) {
        if (typeOf(d).includes('休日')) throw new ApplyError('対象日に休日が選択されています');
        common(d);
      }
      await monthOpen(from);
      row.workType = typeOf(days[days.length - 1]);
      await balanceP;
      await noOverlaps();
      row.to = f.timeUnit ? '' : draft.to;
      row.tmFrom = f.timeUnit ? draft.tmFrom : null;
      row.tmTo = f.timeUnit ? draft.tmTo : null;
      break;
    }
    case 'frmApply_daikyu': {
      const transfer = draft.transferDate;
      common(from);
      await monthOpen(from);
      if (typeOf(from).includes('休日')) throw new ApplyError('平日を選択してください');
      if (!(await holidayWorkP)) throw new ApplyError('休日出勤日を入力してください');
      if (from <= transfer) throw new ApplyError('休日出勤日より後の日付を入力してください');
      const grant = (await grantsP)?.[0];
      if (!grant) throw new ApplyError('休日出勤日が不正です');
      if (from > grant.expire || from > monthEnd(shiftMonth(transfer.slice(0, 7), 1))) throw new ApplyError('休暇取得日が有効期限を超えています');
      if (grant.remaining === 0) throw new ApplyError('入力された休日出勤日に付与された代休は、すでに申請されています。');
      await noOverlaps();
      row.transferDate = transfer;
      row.tmFrom = null;
      row.tmTo = null;
      compGrant = transfer;
      break;
    }
    case 'frmApply_hurikyu': {
      const transfer = draft.transferDate;
      common(from);
      for (const d of [from, transfer]) await monthOpen(d);
      if (!typeOf(transfer).includes('休日')) throw new ApplyError('対象日に平日が選択されています');
      if (!typeOf(from).includes('平日')) throw new ApplyError('平日を入力してください');
      if (from <= transfer) throw new ApplyError('休日出勤日より後の日付を入力してください');
      if (addDays(transfer, 7) < from) throw new ApplyError('休日出勤日より７日以内のみ選択可能です');
      await noOverlaps();
      if (await attendedP) throw new ApplyError('既に出勤済みのため、申請できません。');
      row.transferDate = transfer;
      break;
    }
  }
  return { fields: row, compGrant };
}

/** 重なる申請を探す条件（申請の種類ごと。ページの各画面の chkDuplicate） */
function overlapQuery(person: TimsPerson, draft: ApplyDraft, days: string[]): Parameters<typeof fetchOverlaps>[0] | null {
  const empNo = person.empNo;
  const { from } = draft;
  switch (draft.form) {
    case 'frmApply_yukyu':
    case 'frmApply_tokkyu': {
      const timeUnit = fieldsOf(draft.form, draft.kind).timeUnit;
      return { empNo, days, kind: draft.kind, leaveTp: timeUnit ? 'tm' : undefined, tmFrom: timeUnit ? draft.tmFrom : undefined, tmTo: timeUnit ? draft.tmTo : undefined };
    }
    case 'frmApply_daikyu':
      return { empNo, days: [from], kind: draft.kind, transferDate: draft.transferDate };
    case 'frmApply_hurikyu':
      return { empNo, days: [from], kind: '振休', transferDate: draft.transferDate };
    case 'frmApply_zangyo':
    case 'frmApply_chikokuSotai':
    case 'frmApply_kyuzitu':
      return { empNo, days: [from], kind: draft.kind, leaveTp: 'attd' };
    default:
      return null;
  }
}

/** 休暇の残りの確かめ（ページの有給・特別休暇の processData 5.） */
async function checkLeaveBalance(person: TimsPerson, draft: ApplyDraft, dayCount: number, read: ReadOptions): Promise<void> {
  const f = fieldsOf(draft.form, draft.kind);
  const kind = draft.form === 'frmApply_yukyu' ? '有休' : ['リフレッシュ休暇', '介護休暇', '看護休暇'].find((k) => draft.kind.includes(k));
  // 特別休暇（有給・無給）は残りを見ない
  if (!kind) return;
  const b = await computeLeaveBalance(person, kind, draft.from, read);
  if (!f.timeUnit) {
    if (b.remainingDays - dayCount < 0) throw new ApplyError('残数不足のため、申請できません');
    return;
  }
  const hours = (draft.tmTo - draft.tmFrom) / 60;
  if (!Number.isInteger(hours)) throw new ApplyError('１時間単位で入力してください');
  // ページは同じ日の 1 件目の時間だけを足す（14 節 怪しい 4）。ここでは同じ日の申請をすべて足す
  const taken = await fetchHoursOfDay(person.empNo, draft.from, draft.kind, read);
  if (taken + hours > 8) {
    const name = kind === '有休' ? '有休' : draft.kind.slice(0, 4);
    throw new ApplyError(`${slash(draft.from)}の${name}取得時間数が１日時間数を超えています`);
  }
  // 特別休暇は分から時間を引いている（14 節 怪しい 3）。有給と同じく分で比べる
  if (b.remainingDays <= 0 && b.remainingMinutes - hours * 60 < 0) throw new ApplyError('残数不足のため、申請できません');
  if (kind === '有休' && b.usedHours + hours > 40) throw new ApplyError('時間単位年休取得可能数（40時間）を超えています');
}

// ---------------------------------------------------------------- 一覧と詳細

export async function loadMyApplies(session: Session, empNo: string, statuses: readonly string[], options: { signal?: AbortSignal } = {}): Promise<PendingItem[]> {
  // 対象の日付の新しい順（サーバーとデモは、申請した新しい順で返す）
  return byTargetDate(session.demo ? demo.demoMyApplies(statuses) : await fetchMyApplies(empNo, statuses, options));
}

export type ApplyDetail = { apply: WorkApply; actions: { approve: boolean; reject: boolean; cancel: boolean } };

/** 申請を1件読む。見る権限がなければ null（ページの chkMode。本人・承認者・管理者だけ） */
export async function loadApply(session: Session, applyNo: number, me: TimsPerson, options: { signal?: AbortSignal } = {}): Promise<ApplyDetail | null> {
  const apply = session.demo ? demo.demoApply(applyNo) : await fetchApply(applyNo, options);
  if (!apply) return null;
  const isApprover = me.isAdmin || apply.approver1?.empNo === me.empNo || apply.approver2?.empNo === me.empNo;
  if (apply.empNo !== me.empNo && !isApprover && !me.dataAll) return null;
  const actions = actionsOf(apply, me.empNo, me.isAdmin);
  // 勤務表が承認済の月の申請は、取消しても止まる（cancelApply）ので、取消を出さない
  if (actions.cancel && !session.demo && (await fetchMonthStatus(apply.empNo, apply.from, options)) === '承認済') actions.cancel = false;
  return { apply, actions };
}

// ---------------------------------------------------------------- 承認・却下・取消

/** 申請を読み直し、申請中でなければ止める（ページの「申請中から更新されています」） */
async function reloadOpen(applyNo: number, read: ReadOptions): Promise<WorkApply> {
  const apply = await fetchApply(applyNo, read);
  if (!apply) throw new ApplyError('申請データが見つかりません');
  if (apply.status !== '申請中') throw new ApplyError('申請中から更新されています');
  return apply;
}

function factsOf(a: WorkApply, comment: string): MailFacts {
  return { applyNo: a.applyNo, kind: a.kind, title: a.title, empName: a.empName, applyDate: a.applyDate, applyTime: a.applyTime, remarks: a.remarks, comment };
}

export type Mail = { to: string[]; subject: string; text: string };

/** 社員番号からメールの宛先を引く（同じ人を 2 度読まない。一括承認では 1 つを使い回す） */
export type EmailOf = (empNo: string) => Promise<string>;

export function emailLookup(today: string, screen: Parameters<typeof fetchTimsPerson>[2], read: ReadOptions): EmailOf {
  const known = new Map<string, Promise<string>>();
  return (empNo) => {
    let email = known.get(empNo);
    if (!email) known.set(empNo, (email = fetchTimsPerson(empNo, today, screen, read).then((p) => p?.email ?? '')));
    return email;
  };
}

/**
 * 承認・却下・取消のあとのメール（ページの approveMail）。状態が申請中のまま（1 人目の承認）なら第 2 承認者に承認依頼、
 * ほかは申請者と承認者に結果のお知らせ。申請と勤務表の申請で同じ物を使う（url は申請の画面の URL を作る）
 */
export async function decisionMail(d: {
  facts: MailFacts;
  applicantEmpNo: string;
  after: DecidedSteps & { status: string };
  wasRejected: boolean;
  by: TimsPerson;
  stamp: { date: string; time: string };
  emailOf: EmailOf;
  url: (query: string) => string | Promise<string>;
}): Promise<Mail> {
  const { facts, after } = d;
  if (after.status === '申請中') {
    const to = after.approver2 ? await d.emailOf(after.approver2.empNo) : '';
    if (!to) throw new ApplyError('メール送信に失敗しました');
    return { to: [to], ...requestMail(facts, await d.url(`apply_no=${facts.applyNo}&mode=approve&emp_no=${d.applicantEmpNo}`)) };
  }
  const state = after.status.slice(0, 2);
  const ids = resultRecipients({ ...after, empNo: d.applicantEmpNo }, state, d.wasRejected);
  const to = (await Promise.all(ids.map(d.emailOf))).filter(Boolean);
  return { to, ...resultMail(facts, state, d.by.name, d.stamp, await d.url(`apply_no=${facts.applyNo}`)) };
}

/** 申請の承認・却下・取消のあとのメール */
export function mailAfter(
  a: WorkApply,
  after: DecidedSteps & { status: string },
  comment: string,
  by: TimsPerson,
  stamp: { date: string; time: string },
  read: ReadOptions,
  emailOf: EmailOf = emailLookup(dashed(stamp.date), TIMS_APPLY, read),
): Promise<Mail> {
  return decisionMail({ facts: factsOf(a, comment), applicantEmpNo: a.empNo, after, wasRejected: a.status === '却下', by, stamp, emailOf, url: (q) => applyUrl(a.kind, q, read) });
}

/** 承認する（ページの btnDone、mode approve）。振休が承認済になったら勤務表を直す */
export async function approveApply(session: Session, applyNo: number, me: TimsPerson, comment: string, now: Date = new Date()): Promise<DecideResult> {
  if (session.demo) {
    await demo.decideDemoApply(applyNo, me, '承認', comment);
    return { mailed: true };
  }
  const stamp = nowStamp(now);
  const mail = await inTransaction(TIMS_APPLY, TIMS_TABLES.apply, async (w) => {
    const read = { transId: w.transId };
    const a = await reloadOpen(applyNo, read);
    const step = await approveStep(w, a, me, stamp, now, comment);
    return mailAfter(a, afterStep(a, step), comment, me, stamp, read);
  });
  return { mailed: await sendAfterCommit(mail, TIMS_APPLY) };
}

/**
 * 申請を 1 段承認する書き込み（1 件ずつの承認と一括承認で同じ）: 承認の列を書き、振休が承認済になったら勤務表を直す。
 * comment を渡したときだけコメントを書く（一括承認は、コメントを変えない）。書いた列（次の状態）を返す
 */
export async function approveStep(w: Writer, a: WorkApply, me: TimsPerson, stamp: { date: string; time: string }, now: Date, comment?: string) {
  const step = approveColumns(a, me, me.isAdmin, stamp, false);
  await updateApply(w, a.applyNo, comment === undefined ? step : { ...step, comment });
  if (step.status === '承認済' && a.kind === '振休') await applyFurikyu(w, a, 'approve', now);
  return step;
}

/** 却下する（ページの btnCancel、mode approve）。理由が要る。代休なら付与を戻す */
export async function rejectApply(session: Session, applyNo: number, me: TimsPerson, comment: string, now: Date = new Date()): Promise<DecideResult> {
  if (!comment.trim()) throw new ApplyError('却下理由を記述してください');
  if (session.demo) {
    await demo.decideDemoApply(applyNo, me, '却下', comment);
    return { mailed: true };
  }
  const stamp = nowStamp(now);
  const mail = await inTransaction(TIMS_APPLY, TIMS_TABLES.apply, async (w) => {
    const read = { transId: w.transId };
    const a = await reloadOpen(applyNo, read);
    const step = approveColumns(a, me, me.isAdmin, stamp, true);
    await updateApply(w, applyNo, { ...step, comment });
    if (a.kind === '代休' && a.transferDate) await markCompDay(w, a.empNo, a.transferDate, false);
    return mailAfter(a, afterStep(a, step), comment, me, stamp, read);
  });
  return { mailed: await sendAfterCommit(mail, TIMS_APPLY) };
}

/** 取り消す（ページの btnCancel、mode search / sameapprove の canc・cancIncLS）。理由が要る */
export async function cancelApply(session: Session, applyNo: number, me: TimsPerson, comment: string, now: Date = new Date()): Promise<DecideResult> {
  if (!comment.trim()) throw new ApplyError('取消理由を入力してください');
  if (session.demo) {
    await demo.decideDemoApply(applyNo, me, '取消', comment);
    return { mailed: true };
  }
  const stamp = nowStamp(now);
  const mail = await inTransaction(TIMS_APPLY, TIMS_TABLES.apply, async (w) => {
    const read = { transId: w.transId };
    const a = await fetchApply(applyNo, read);
    if (!a) throw new ApplyError('申請データが見つかりません');
    if (a.status === '取消') throw new ApplyError('既に取消されています');
    // 確かめに使う読み取りを先にまとめて送る（確かめる順と止めるときの文はページと同じ）
    const checkDays = a.kind === '振休' && a.transferDate ? [a.from, a.transferDate] : [a.from];
    const statusesP = early(Promise.all(checkDays.map((d) => fetchMonthStatus(a.empNo, d, read))));
    const personP = early(fetchTimsPerson(a.empNo, todayString(now), TIMS_APPLY, read));
    const days = a.to ? daysOfRange(a.from, a.to) : [a.from];
    const usingP = early(fetchUsingRecords(a, days, read));
    const blockersP = a.kind === '振休' ? early(fetchFuriBlockers(a, read)) : Promise.resolve([]);
    const statuses = await statusesP;
    if (statuses[0] === '承認済') throw new ApplyError('既に申請日の勤務表が承認されています');
    const person = await personP;
    if (!person) throw new ApplyError('申請者が社員マスタに見つかりません');
    // 勤務表に使われていれば止める（遅刻・早退は印を外して進む。ページの chkAttendance）
    const using = await usingP;
    if (using.length > 0 && a.kind !== '遅刻' && a.kind !== '早退') {
      throw new ApplyError(`${slash(using[0].date)}の勤務表に${a.kind}が登録されています。\n勤務表の登録から外した後、再度取消してください`);
    }
    const blockers = await blockersP;
    if (blockers.length > 0) throw new ApplyError(`振替日に${blockers[0].kind}申請済みのため、振休申請を取消できません。\n該当の申請を取り消してから、再度取り消してください。`);
    // 取消の権限と、対象日の勤務表（ページの chkCancel）。ページは遅刻・早退の印を外したあとで確かめるが、
    // 確かめてから書く（止めるときの文と順は同じ。月の集計を書いても勤務表の状態は変わらない）
    const allowed = me.isAdmin || a.empNo === me.empNo || a.approver1?.empNo === me.empNo || a.approver2?.empNo === me.empNo;
    if (!allowed) throw new ApplyError('取消権限がないため、取消できません。');
    for (const status of statuses) {
      if (status === '承認済' || status === '申請中') throw new ApplyError(`勤務表${status}のため、取消できません。`);
    }
    if (using.length > 0 && (a.kind === '遅刻' || a.kind === '早退')) {
      const type = (await workTypes(person, [a.from], read)).get(a.from) ?? '';
      const r = using[0];
      await clearLateMark(w, { date: r.date, empNo: a.empNo, empName: person.name, workType: type, empClass: assignmentOn(person, r.date).empClass, kind: a.kind });
      await rebuildMonth(w, person, a.from.slice(0, 7), now);
    }
    await updateApply(w, applyNo, { status: '取消', comment });
    // 代休は付与を戻す（却下のあとはもう戻してある）
    if (a.kind === '代休' && a.status !== '却下' && a.transferDate) await markCompDay(w, a.empNo, a.transferDate, false);
    if (a.kind === '振休' && a.status === '承認済') await applyFurikyu(w, a, 'cancel', now);
    return mailAfter(a, { ...a, status: '取消' }, comment, me, stamp, read);
  });
  return { mailed: await sendAfterCommit(mail, TIMS_APPLY) };
}

/**
 * 振休の承認・承認済の取消で、振替元と振替先の日の行と月の集計を直す（ページの hurikyuUpsert）。
 * approve: 振替元に付けた代休を消す。cancel: 振替元の働いた時間が所定以上なら代休を付け直す
 */
export async function applyFurikyu(w: Writer, a: WorkApply, mode: 'approve' | 'cancel', now: Date = new Date()): Promise<void> {
  if (!a.transferDate) return;
  const read = { transId: w.transId };
  const rowsP = early(fetchFuriRecords(a.empNo, a.from, a.transferDate, read));
  const person = await fetchTimsPerson(a.empNo, todayString(now), TIMS_APPLY, read);
  if (!person) throw new ApplyError('申請者が社員マスタに見つかりません');
  const rows = await rowsP;
  const types = await workTypes(person, [a.from, a.transferDate], read);
  const fixed: FuriDayFix[] = [];
  for (const { record, empClass: rowClass } of rows) {
    const day = record.date;
    const empClass = rowClass || assignmentOn(person, day).empClass;
    const type = types.get(day) ?? record.workType;
    const work = record.workMinutes;
    const row: FuriDayFix = {
      date: day,
      empNo: a.empNo,
      empName: a.empName,
      empClass,
      workType: type,
      holidayWork1: 0,
      holidayWork2: 0,
      isHolidayWork: type.includes('休日') && work > 0,
    };
    const holidayKind = holidayWorkKindOf(empClass, type);
    if (holidayKind === 1) row.holidayWork1 = work;
    else if (holidayKind === 2) row.holidayWork2 = work;
    // ページは超えないとき残業をそのままにする（14 節 怪しい 11）。一般の平日だけ書き、超えないなら 0 にする
    if (empClass.includes('一般') && !type.includes('休日')) row.overMinutes = overMinutesOf(empClass, type, work);
    fixed.push(row);
  }
  await fixFuriDays(w, fixed);
  const months = new Set([a.transferDate.slice(0, 7), a.from.slice(0, 7)]);
  for (const m of months) await rebuildMonth(w, person, m, now);
  if (mode === 'approve') {
    await removeCompDay(w, a.empNo, a.transferDate);
  } else {
    // ページは振替先の日も対象にし、基準も 450 分に固定している（14 節 怪しい 11）。振替元の日だけを、その人の所定で見る
    const src = rows.find((r) => r.record.date === a.transferDate);
    const empClass = src?.empClass || assignmentOn(person, a.transferDate).empClass;
    if (src && src.record.workMinutes >= baseMinutes(empClass)) {
      await grantCompDay(w, compDayGrantOf(a.empNo, a.empName, a.transferDate));
    }
  }
}

export { fieldsOf };
