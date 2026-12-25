// 勤怠の承認（承認待ちの一覧・一括承認・勤務表の承認と却下）を、どこから読み・どこへ書くか（いまは EZCraft の内部の口）。
// 確かめの順と書く列・メールは、今のページ（frmApply の承認待ちタブ・bulkApprove、frmAttendance の承認・却下）と同じ。
// 一括却下は作らない（ページは理由なしで却下する。却下は 1 件ずつ理由を書いて行う）。
import { fetchApply, fetchMonthApply, fetchPending, updateMonthApply } from '../server/ezcraft/tims/apply';
import { nowStamp, TIMS_TABLES, timsUrl } from '../server/ezcraft/tims/common';
import { fetchTeam, fetchTeamLeave } from '../server/ezcraft/tims/team';
import { TIMS_APPLY, TIMS_ATTENDANCE } from '../server/ezcraft/screens';
import { inTransaction } from '../server/ezcraft/session/write';
import type { Session } from '../auth/login';
import { ApplyError, approveStep, decisionMail, emailLookup, loadKindGroups, mailAfter, sendAfterCommit, type DecideResult, type EmailOf, type Mail } from '../apply/applySource';
import { afterStep, ApproveRuleError, approveColumns, canApprove, type DecidedSteps, type MailFacts } from '../apply/applyRules';
import * as demo from '../demo/demoApply';
import { DEMO_TEAM, demoTeamLeave } from '../demo/demoTeamLeave';
import type { MemberLeave, MonthSummary, PendingFilter, PendingItem, TimsPerson } from '../models/attendance';
import { dashed } from '../core/calendar';
import type { PendingKind } from './pendingFilter';
import { leavePeriod, takenLeave } from './teamLeave';

/** 承認待ち（withApproved: 承認済・却下も含める）。新しい順に 1000 件まで。partial なら、それより古い物は入っていない（filter を付けて読めば出る） */
export async function loadPending(
  session: Session,
  me: TimsPerson,
  withApproved: boolean,
  { filter, ...options }: { signal?: AbortSignal; filter?: PendingFilter } = {},
): Promise<{ items: PendingItem[]; partial: boolean }> {
  if (session.demo) return { items: demo.demoPending(withApproved), partial: false };
  return fetchPending(me.empNo, me.isAdmin, withApproved, filter, options);
}

/** 承認待ちの絞り込みの種別（新規申請の 7 種類と勤務表） */
export async function loadPendingKinds(session: Session, options: { signal?: AbortSignal } = {}): Promise<PendingKind[]> {
  return [...(await loadKindGroups(session, options)), { label: '勤務表', kinds: ['勤務表'] }];
}

/** 自分が承認者（第1・第2）になっているメンバーの、その年度の有休の取得日数（今年度は今日まで。取得の少ない順） */
export async function loadTeamLeave(session: Session, me: TimsPerson, year: number, today: string, options: { signal?: AbortSignal } = {}): Promise<MemberLeave[]> {
  const period = leavePeriod(year, today);
  const team = session.demo ? DEMO_TEAM : await fetchTeam(me.empNo, today, options);
  if (team.length === 0) return [];
  const { uses, applies } = session.demo ? demoTeamLeave(year) : await fetchTeamLeave(team.map((m) => m.empNo), period.from, period.to, options);
  return takenLeave(team, uses, applies, period);
}

/** 勤務表の申請のメール（承認依頼・結果のお知らせ。タイトルはページと同じく 今日_名前_勤務表） */
function monthMail(
  applyNo: number,
  m: { empNo: string; empName: string; summary: MonthSummary },
  after: DecidedSteps & { status: string },
  comment: string,
  me: TimsPerson,
  stamp: { date: string; time: string },
  emailOf: EmailOf,
): Promise<Mail> {
  const facts: MailFacts = {
    applyNo,
    kind: '勤務表',
    title: `${stamp.date}_${m.empName}_勤務表`,
    empName: m.empName,
    applyDate: m.summary.applyDate,
    applyTime: m.summary.applyTime,
    remarks: '',
    comment,
  };
  return decisionMail({ facts, applicantEmpNo: m.empNo, after, wasRejected: false, by: me, stamp, emailOf, url: (q) => timsUrl('frmAttendance', q) });
}

const todayOf = (stamp: { date: string }) => dashed(stamp.date);

/** 勤務表を承認・却下する（ページの frmAttendance の btnApprove / 却下。却下は理由が要る） */
export async function decideMonth(session: Session, applyNo: number, me: TimsPerson, reject: boolean, comment: string, now: Date = new Date()): Promise<DecideResult> {
  if (reject && !comment.trim()) throw new ApplyError('却下理由を記述してください');
  if (session.demo) {
    await demo.decideDemoMonth(applyNo, reject);
    return { mailed: true };
  }
  const stamp = nowStamp(now);
  const mail = await inTransaction(TIMS_ATTENDANCE, TIMS_TABLES.monthDecide, async (w) => {
    const read = { transId: w.transId };
    const m = await fetchMonthApply(applyNo, read);
    if (!m) throw new ApplyError('勤務表の申請が見つかりません');
    if (m.summary.status !== '申請中') throw new ApplyError('申請中から更新されています');
    const step = approveColumns(m.summary, me, me.isAdmin, stamp, reject);
    await updateMonthApply(w, applyNo, reject ? { ...step, comment } : step);
    return monthMail(applyNo, m, afterStep(m.summary, step), reject ? comment : m.summary.comment, me, stamp, emailLookup(todayOf(stamp), TIMS_ATTENDANCE, read));
  });
  // メールは書き込みが済んでから送る（送れなくても、承認・却下は戻さない）
  return { mailed: await sendAfterCommit(mail, TIMS_ATTENDANCE) };
}

/** 勤務表の申請を読む（承認の画面。押せるかも返す） */
export async function loadMonthApply(session: Session, applyNo: number, me: TimsPerson, options: { signal?: AbortSignal } = {}) {
  if (session.demo) return demo.demoMonthApply(applyNo);
  const m = await fetchMonthApply(applyNo, options);
  if (!m) return null;
  return { ...m, canDecide: canApprove(m.summary, me.empNo, me.isAdmin) };
}

/** 一括承認の結果（送れなかったメールの数） */
export type BulkApproveResult = { approved: number; unsentMails: number };

/**
 * まとめて承認する（ページの bulkApprove）。1 つのトランザクションで順に承認し、どれかが止まれば全部戻す。
 * メールは書き込みが済んでから送る（ページと同じ。送れなくても承認は戻さない）
 */
export async function bulkApprove(session: Session, items: readonly PendingItem[], me: TimsPerson, now: Date = new Date()): Promise<BulkApproveResult> {
  if (items.length === 0) throw new ApplyError('申請を選択してください');
  if (session.demo) return demo.bulkApproveDemo(items);
  const stamp = nowStamp(now);
  const mails = await inTransaction(TIMS_APPLY, TIMS_TABLES.apply, async (w) => {
    const read = { transId: w.transId };
    const numbered = (i: number, e: unknown) =>
      // 決まりで止まったときだけ何件目かを付ける（ログイン切れなどは、そのまま上へ）
      e instanceof ApplyError || e instanceof ApproveRuleError ? new ApplyError(`${i + 1}件目失敗\n${e.message}`) : e;
    // 申請は先にまとめて読む（承認で書くのはそれぞれの申請の行なので、ほかの申請の読み取りは変わらない）
    const loaded = await Promise.allSettled(items.map((item) => (item.isMonth ? fetchMonthApply(item.applyNo, read) : fetchApply(item.applyNo, read))));
    const today = todayOf(stamp);
    // 宛先は同じ人を 2 度読まない（勤務表と申請で、ページと同じ画面として読む）
    const monthEmail = emailLookup(today, TIMS_ATTENDANCE, read);
    const applyEmail = emailLookup(today, TIMS_APPLY, read);
    const mailJobs: (() => Promise<Mail>)[] = [];
    for (const [i, item] of items.entries()) {
      try {
        const got = loaded[i];
        if (got.status === 'rejected') throw got.reason;
        if (item.isMonth) {
          const m = got.value as Awaited<ReturnType<typeof fetchMonthApply>>;
          if (!m) throw new ApplyError('勤務表の申請が見つかりません');
          if (m.summary.status !== '申請中') throw new ApplyError(`「${item.title}」は、既に${m.summary.status.slice(0, 2)}されています`);
          const step = approveColumns(m.summary, me, me.isAdmin, stamp, false);
          await updateMonthApply(w, item.applyNo, step);
          mailJobs.push(() => monthMail(item.applyNo, m, afterStep(m.summary, step), m.summary.comment, me, stamp, monthEmail));
        } else {
          const a = got.value as Awaited<ReturnType<typeof fetchApply>>;
          if (!a) throw new ApplyError('申請データが見つかりません');
          if (a.status !== '申請中') throw new ApplyError(`「${a.title}」は、既に${a.status.slice(0, 2)}されています`);
          // 1 件ずつの承認と同じ書き込み（コメントは変えない）
          const step = await approveStep(w, a, me, stamp, now);
          mailJobs.push(() => mailAfter(a, afterStep(a, step), a.comment, me, stamp, read, applyEmail));
        }
      } catch (e) {
        throw numbered(i, e);
      }
    }
    // メールは書き終えてから並べて作る（宛先を読むだけ。作れなければ何件目かを付けて全部戻す）
    const built = await Promise.allSettled(mailJobs.map((job) => job()));
    return built.map((b, i) => {
      if (b.status === 'rejected') throw numbered(i, b.reason);
      return b.value;
    });
  });
  // 送るのは並べて（送れなくても承認は戻さない）
  const sent = await Promise.all(mails.map((m) => sendAfterCommit(m, TIMS_APPLY)));
  return { approved: items.length, unsentMails: sent.filter((ok) => !ok).length };
}
