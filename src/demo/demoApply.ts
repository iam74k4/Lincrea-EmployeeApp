// 審査用のデモの申請・承認（サーバーには聞かない。src/demo/demoAccount.ts）。申請は端末のメモリに持ち、勤務表の見本（demoAttendance）にも出る。
import { applyTitle, fieldsOf, type ApplyDraft, type ApplyForm } from '../apply/applyRules';
import { isOffDay, workTypeOf } from '../attendance/timsRules';
import { japanTime } from '../core/clock';
import type { Approver } from '../models/employee';
import type { ApplyStatus, MonthSummary, PendingItem, TimsPerson, WorkApply } from '../models/attendance';
import { demoApplies, demoLeave } from './demoAttendance';
import { slash } from '../core/calendar';

const KINDS: Record<ApplyForm, string[]> = {
  frmApply_zangyo: ['残業'],
  frmApply_yukyu: ['有休', '有休（時間単位）'],
  frmApply_chikokuSotai: ['遅刻', '早退'],
  frmApply_kyuzitu: ['休日出勤'],
  frmApply_daikyu: ['代休'],
  frmApply_hurikyu: ['振休'],
  frmApply_tokkyu: ['特別休暇（有給）', '特別休暇（無給）', 'リフレッシュ休暇', '介護休暇', '介護休暇（時間単位）', '看護休暇', '看護休暇（時間単位）'],
};

export function demoKinds(form: ApplyForm): string[] {
  return KINDS[form];
}

/** 休暇の残り（勤怠のデモと同じ物） */
export { demoLeave as demoBalance };

export function demoWorkType(date: string): string {
  return workTypeOf(date, '一般', isOffDay(date, new Set()), []);
}

let nextNo = 10000001;


export async function submitDemoApply(person: TimsPerson, draft: ApplyDraft, first: Approver, second: Approver | null, now: Date): Promise<{ applyNo: number }> {
  const f = fieldsOf(draft.form, draft.kind);
  const applyNo = nextNo++;
  const s = second ?? first;
  demoApplies.unshift({
    applyNo,
    applyDate: japanTime(now).date,
    applyTime: japanTime(now).time.slice(0, 5),
    empNo: person.empNo,
    empName: person.name,
    kind: draft.kind,
    title: applyTitle(draft, person.name),
    from: draft.from,
    to: f.to ? draft.to : null,
    transferDate: f.transfer ? draft.transferDate : null,
    tmFrom: f.tmFrom ? draft.tmFrom : 0,
    tmTo: f.tmTo ? draft.tmTo : 0,
    reason: draft.reason,
    remarks: draft.remarks,
    status: '申請中',
    approver1: first,
    approve1Date: null,
    approver2: s,
    approve2Date: null,
    comment: '',
    workType: demoWorkType(draft.from),
    deptCode: 'demo',
    deptName: 'デモ部 見本課',
  });
  return { applyNo };
}

function toItem(a: WorkApply): PendingItem {
  return {
    applyNo: a.applyNo,
    isMonth: false,
    kind: a.kind,
    title: a.title,
    empNo: a.empNo,
    empName: a.empName,
    applyDateTime: `${slash(a.applyDate)} ${a.applyTime}`,
    target: a.to && a.to !== a.from ? `${slash(a.from)}〜${slash(a.to)}` : slash(a.from),
    time: '',
    reason: a.reason,
    status: a.status,
    approver1: a.approver1,
    approve1Date: a.approve1Date,
    approver2: a.approver2,
    approve2Date: a.approve2Date,
  };
}

export function demoMyApplies(statuses: readonly string[]): PendingItem[] {
  return demoApplies.filter((a) => statuses.length === 0 || statuses.includes(a.status)).map(toItem);
}

export function demoApply(applyNo: number): WorkApply | null {
  return demoApplies.find((a) => a.applyNo === applyNo) ?? null;
}

export async function decideDemoApply(applyNo: number, _me: TimsPerson, state: '承認' | '却下' | '取消', comment: string): Promise<void> {
  const a = demoApplies.find((x) => x.applyNo === applyNo);
  if (!a) return;
  const status: ApplyStatus = state === '承認' ? '承認済' : state;
  Object.assign(a, { status, comment, approve1Date: a.approve1Date ?? japanTime().date });
}

/** デモの人は承認者ではないので、承認待ちは空 */
export function demoPending(_withApproved: boolean): PendingItem[] {
  return [];
}

export async function decideDemoMonth(_applyNo: number, _reject: boolean): Promise<void> {}

export function demoMonthApply(_applyNo: number): { month: string; empNo: string; empName: string; summary: MonthSummary; canDecide: boolean } | null {
  return null;
}

export async function bulkApproveDemo(items: readonly PendingItem[]): Promise<{ approved: number; unsentMails: number }> {
  return { approved: items.length, unsentMails: 0 };
}
