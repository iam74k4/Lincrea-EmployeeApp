// 勤怠の申請・承認の決まり（サーバーに聞かない部分）。今のページ（L_Tims の frmApply・frmApply_*）と同じ文言と順。
// ページの誤りを直した所は、その場所に書いた（private/specs/tims-apply.md 14 節の番号）。
import type { Approver } from '../models/employee';
import type { ApplyChange, ApplyStatus, DayRecord, PendingItem, Stamp, WorkApply } from '../models/attendance';
import { slash } from '../core/calendar';

/** 承認・却下で書く物（理由は呼ぶ側が足す） */
export type ApprovalStep = Omit<ApplyChange, 'comment'>;

/** 新規申請の 7 種類（ページの frmApply の新規申請タブ）。short は、承認待ちの絞り込みに出す短い名前 */
export const APPLY_FORMS = [
  { form: 'frmApply_zangyo', label: '残業申請', short: '残業', note: '残業又は深夜勤務をする場合に使用' },
  { form: 'frmApply_yukyu', label: '有給休暇申請', short: '有休', note: '有給休暇を取得する場合に使用' },
  { form: 'frmApply_chikokuSotai', label: '遅刻早退申請', short: '遅刻早退', note: '遅刻・早退をする場合に使用' },
  { form: 'frmApply_kyuzitu', label: '休日出勤申請', short: '休日出勤', note: '休日に出勤する場合に使用' },
  { form: 'frmApply_daikyu', label: '代休申請', short: '代休', note: '休日に出勤し、その分別の日に休暇を取得する場合に使用' },
  { form: 'frmApply_hurikyu', label: '振休申請', short: '振休', note: '休日を通常出勤日に振り替える場合に使用' },
  { form: 'frmApply_tokkyu', label: '特別休暇申請', short: '特別休暇', note: '特別休暇を取得する場合に使用' },
] as const;

export type ApplyForm = (typeof APPLY_FORMS)[number]['form'];

/** 休暇を取る申請（日の画面の休暇の欄から、その日の申請へ進める物） */
export const LEAVE_APPLY_FORMS: readonly ApplyForm[] = ['frmApply_yukyu', 'frmApply_tokkyu', 'frmApply_daikyu', 'frmApply_hurikyu'];

export function isApplyForm(value: string): value is ApplyForm {
  return APPLY_FORMS.some((f) => f.form === value);
}

export function formLabel(form: ApplyForm): string {
  return APPLY_FORMS.find((f) => f.form === form)?.label ?? '';
}

/** 画面の入力 */
export type ApplyDraft = {
  form: ApplyForm;
  /** 申請区分（ラジオで選ぶ画面の種類。ほかは m_apply_type の 1 つ） */
  kind: string;
  from: string;
  /** 終わりの日（有給・特別休暇の日単位） */
  to: string;
  /** 休日出勤日（代休・振休） */
  transferDate: string;
  tmFrom: number;
  tmTo: number;
  reason: string;
  remarks: string;
};

/** 種類ごとに、どの欄を使うか（ページの各画面の部品） */
export function fieldsOf(form: ApplyForm, kind: string) {
  const timeUnit = kind.includes('時間単位');
  const leave = form === 'frmApply_yukyu' || form === 'frmApply_tokkyu';
  return {
    /** 終わりの日 */
    to: leave && !timeUnit,
    /** 開始の時刻 */
    tmFrom: form === 'frmApply_zangyo' || form === 'frmApply_kyuzitu' || form === 'frmApply_chikokuSotai' || (leave && timeUnit),
    /** 終わりの時刻 */
    tmTo: form === 'frmApply_zangyo' || form === 'frmApply_kyuzitu' || (leave && timeUnit),
    transfer: form === 'frmApply_daikyu' || form === 'frmApply_hurikyu',
    /** 種類を選ぶ（有給・特別休暇・遅刻早退） */
    kindChoice: leave || form === 'frmApply_chikokuSotai',
    timeUnit,
  };
}

/**
 * 入力だけで分かる問題（サーバーに聞かない）。なければ null。画面は「次へ」で、承認者を選ぶ前に確かめる。
 * 出す処理（applySource の checkDraft）も同じ物で止める。並びは画面の上からの順（休日出勤日・日付・終了日・時刻・理由）
 */
export function draftProblem(draft: ApplyDraft): string | null {
  const f = fieldsOf(draft.form, draft.kind);
  if (f.transfer && !draft.transferDate) return '休日出勤日を選択してください';
  if (!draft.from) return '日付を選択してください';
  if (f.to && !draft.to) return '終了日を選択してください';
  if (f.to && draft.to < draft.from) return '日付が不正です';
  if ((f.tmFrom && !draft.tmFrom) || (f.tmTo && !draft.tmTo)) return '時刻を入力してください';
  // 開始と終了が同じ（0 分）の申請も止める
  if (f.tmFrom && f.tmTo && draft.tmFrom >= draft.tmTo) return '時刻が不正です';
  if (!draft.reason.trim()) return '理由を入力してください';
  if (draft.reason.length > 255 || draft.remarks.length > 255) return '理由と備考は255文字以内で入力してください';
  return null;
}

/** 申請のタイトル（ページ: 日付_名前_種類。有給・特別休暇の日単位で 2 日以上なら 日付~日付） */
export function applyTitle(draft: ApplyDraft, name: string): string {
  const f = fieldsOf(draft.form, draft.kind);
  // ページの特別休暇は「有休（時間単位）」と比べるため、時間単位でも ~ が付く（14 節 9）。種類が時間単位かで決める
  const range = f.to && draft.to && draft.to !== draft.from ? `~${slash(draft.to)}` : '';
  return `${slash(draft.from)}${range}_${name}_${draft.kind}`;
}


/** 重なる申請のお知らせ（ページの各画面の processData の文言） */
export function overlapMessage(draft: ApplyDraft, hits: readonly WorkApply[]): string {
  const first = hits[0];
  const from = slash(draft.from);
  const f = fieldsOf(draft.form, draft.kind);
  switch (draft.form) {
    case 'frmApply_zangyo':
    case 'frmApply_chikokuSotai':
      return first.from === draft.from ? `既に${from}に${first.kind}申請済みのため、申請できません。` : `${from}は振休申請の振替元日のため、申請できません。`;
    case 'frmApply_kyuzitu':
      return `既に${from}に${first.kind}申請済みのため、申請できません。`;
    case 'frmApply_daikyu':
      return first.from === draft.from ? `既に${from}に${first.kind}申請済みのため、申請できません。` : `入力された休日出勤日は${first.kind}申請済みのため、申請できません。`;
    case 'frmApply_hurikyu':
      if (first.from === draft.from) return `既に${from}に${first.kind}申請済みのため、申請できません。`;
      if (first.transferDate === draft.from) return `入力された振替休日は${first.kind}申請済みのため、申請できません。`;
      return `入力された休日出勤日は${first.kind}申請済みのため、申請できません。`;
    default:
      if (f.timeUnit && first.kind.includes('時間単位')) {
        return `既に${from} ${hm(first.tmFrom)}~${hm(first.tmTo)}で${first.kind}申請済みのため、申請できません。`;
      }
      return `既に${from}に${first.kind}${hits.length > 1 ? `（他${hits.length - 1}件）` : ''}申請済みのため、申請できません。`;
  }
}

/**
 * 残業申請（1 件ずつ・まとめて）に初めに入れておく時刻。その日の出勤から退勤まで（残業の分だけでなく、勤務の始まりから終わりまでを申請する）。
 * 残業がない日・退勤が出勤より後でない（記録がそろっていない）日は null（画面で入れてもらう）
 */
export function overtimeSpan(record: Pick<DayRecord, 'start' | 'end' | 'overMinutes'>): { tmFrom: number; tmTo: number } | null {
  const { start, end, overMinutes } = record;
  if (overMinutes <= 0 || end <= start) return null;
  return { tmFrom: start, tmTo: end };
}

/** 'H:MM' */
export function hm(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- 承認・却下

/** 承認・却下で書く列（ページの approveApply / rejectApply の setApproveDt） */
export type ApproveRow = {
  approver1: Approver | null;
  approve1Date: string | null;
  approver2: Approver | null;
  approve2Date: string | null;
  status: ApplyStatus;
};

export class ApproveRuleError extends Error {}

/**
 * 承認・却下のあとの列。me は押した人。管理者が押したら、その段の承認者を押した人に置き換える（ページと同じ）
 * 戻り値は書く物（承認日は 'YYYY/MM/DD'、時刻は 'HH:MM'）と、あとの状態
 */
export function approveColumns(row: ApproveRow, me: Approver, isAdmin: boolean, stamp: Stamp, reject: boolean): ApprovalStep {
  const out: ApprovalStep = { status: row.status };
  const id1 = row.approver1?.empNo ?? '';
  const id2 = row.approver2?.empNo ?? '';
  const by = { empNo: me.empNo, name: me.name };
  if (!row.approve1Date) {
    if (id1 !== me.empNo && !isAdmin) throw new ApproveRuleError('第一承認が未承認です。承認までお待ちください');
    out.approved1 = stamp;
    if (id1 === id2) {
      out.approved2 = stamp;
      out.status = '承認済';
      if (isAdmin) out.approver2 = by;
    }
    if (isAdmin) out.approver1 = by;
  } else if (!row.approve2Date) {
    if (id2 !== me.empNo && !isAdmin) throw new ApproveRuleError(reject ? '承認者が不正です。' : '承認者が不正です');
    out.approved2 = stamp;
    out.status = '承認済';
    if (isAdmin) out.approver2 = by;
  } else {
    throw new ApproveRuleError('申請中から更新されています');
  }
  if (reject) out.status = '却下';
  return out;
}

/** 承認・却下のあとの申請の承認者・日と状態（メールの宛先を決める） */
export function afterStep<T extends ApproveRow>(row: T, step: ApprovalStep) {
  return {
    approver1: step.approver1 ?? row.approver1,
    approver2: step.approver2 ?? row.approver2,
    approve1Date: step.approved1?.date ?? row.approve1Date,
    approve2Date: step.approved2?.date ?? row.approve2Date,
    status: step.status,
  };
}

/** 押した人が、この申請の今の段を承認できるか（ページの chkIfApprover の canApprove） */
export function canApprove(row: ApproveRow, me: string, isAdmin: boolean): boolean {
  if (row.status !== '申請中') return false;
  if (isAdmin) return true;
  if (row.approver1?.empNo === me && !row.approve1Date) return true;
  // ページは第 1 承認の前でも第 2 承認者に承認の画面を出し、押すと止める（14 節 15）。ここでは第 1 承認のあとだけ
  return row.approver2?.empNo === me && !row.approve2Date && Boolean(row.approve1Date);
}

/** 詳細の画面で何ができるか（ページの chkMode。approve: 承認・却下、cancel: 取消） */
export function actionsOf(row: ApproveRow & { empNo: string }, me: string, isAdmin: boolean): { approve: boolean; reject: boolean; cancel: boolean } {
  const isApprover = isAdmin || row.approver1?.empNo === me || row.approver2?.empNo === me;
  const self = row.empNo === me;
  const approve = isApprover && canApprove(row, me, isAdmin);
  if (row.status === '取消') return { approve: false, reject: false, cancel: false };
  // 自分が自分の承認者（管理監督者）のときは、却下の代わりに取消
  if (approve) return { approve: true, reject: !self, cancel: self };
  return { approve: false, reject: false, cancel: self || isApprover };
}

/**
 * 自分の申請の一覧を、対象の日付の新しい順に並べる（同じ日なら、あとに申請した順）。
 * サーバーは申請した順に返すので、一括申請を何回かに分けて出すと、日付が前後して並ぶ。
 * 期間の申請は開始日で、勤務表はその月の終わり（その月の日の申請より上）に並べる
 */
export function byTargetDate(items: readonly PendingItem[]): PendingItem[] {
  const keyOf = (it: PendingItem) => (it.isMonth ? `${it.target}/32` : it.target.slice(0, 10));
  return items
    .map((it, i) => ({ it, i, key: keyOf(it) }))
    .sort((a, b) => (a.key === b.key ? a.i - b.i : a.key < b.key ? 1 : -1))
    .map((x) => x.it);
}

/** ステータスの 2 行（ページの getApplyData の grdStatus） */
export function statusRows(row: ApproveRow): { step: string; approver: string; state: string; date: string | null }[] {
  const head = row.status.slice(0, 2);
  const id1 = row.approver1?.empNo ?? '';
  const id2 = row.approver2?.empNo ?? '';
  let s1: string;
  let s2: string;
  if (head === '取消') {
    s1 = s2 = '取消';
  } else if (id1 === id2) {
    s1 = s2 = head === '申請' ? '承認待ち' : head;
  } else {
    s1 = row.approve1Date ? (head === '却下' && !row.approve2Date ? '却下' : '承認') : '承認待ち';
    s2 = row.approve2Date ? head : head === '却下' ? '-' : '承認待ち';
  }
  const first = { step: '第1承認者', approver: row.approver1?.name ?? '', state: s1, date: row.approve1Date };
  // 第2承認者を選ばなかった申請は、第2承認者の列にも第1承認者が入る（ページと同じ書き方）。同じ人を 2 行出さない
  if (id1 === id2) return [first];
  return [first, { step: '第2承認者', approver: row.approver2?.name ?? '', state: s2, date: row.approve2Date }];
}

// ---------------------------------------------------------------- メール（ページの applyLogics.sendMail）

export type MailFacts = {
  applyNo: number;
  kind: string;
  title: string;
  empName: string;
  applyDate: string;
  applyTime: string;
  remarks: string;
  comment: string;
};

/** 承認依頼のメール（新規と、1 人目の承認のあと） */
export function requestMail(f: MailFacts, url: string) {
  return {
    subject: `【L-TiMS】承認依頼のお知らせ [${f.kind}申請]`,
    text: [
      `${f.empName} 様から「${f.kind}申請」の申請がありました。`,
      `申請番号：${f.applyNo}`,
      `タイトル：${f.title}`,
      `申請者：${f.empName}`,
      `申請書タイプ：${f.kind}申請`,
      `申請日時：${slash(f.applyDate)} ${f.applyTime}`,
      `備考：${f.remarks}`,
      `URL：${url}`,
    ].join('\n\n'),
  };
}

/** 結果のお知らせ（承認済・却下・取消）。by は押した人の名前 */
export function resultMail(f: MailFacts, state: string, by: string, stamp: { date: string; time: string }, url: string) {
  return {
    subject: `【L-TiMS】${state}のお知らせ[${f.kind}申請]`,
    text: [
      `${by} 様に${state}されました。`,
      `申請番号：${f.applyNo}`,
      `タイトル：${f.title}`,
      `申請者：${f.empName}`,
      `申請書タイプ:${f.kind}申請`,
      `申請日時：${slash(f.applyDate)} ${f.applyTime}`,
      `コメント等：${f.comment}`,
      `${state}日時：${stamp.date} ${stamp.time}`,
      `URL:${url}`,
    ].join('\n\n'),
  };
}

/** 結果のお知らせの宛先（社員番号。ページの getMailObj。取消は、元が却下なら却下と同じ決め方） */
/** 宛先を決めるのに使う、承認の段（だれが・いつ承認したか） */
export type DecidedSteps = { approver1: { empNo: string } | null; approver2: { empNo: string } | null; approve1Date: string | null; approve2Date: string | null };

export function resultRecipients(row: DecidedSteps & { empNo: string }, state: string, wasRejected: boolean): string[] {
  const out = [row.empNo];
  const a1 = row.approver1?.empNo;
  const a2 = row.approver2?.empNo;
  const both = () => [a1, a2].filter((x): x is string => Boolean(x));
  if (state === '取消' && !wasRejected) out.push(...(row.approve1Date ? both() : a1 ? [a1] : []));
  else if (state === '却下' || state === '取消') out.push(...(row.approve2Date ? both() : a1 ? [a1] : []));
  // 同じ人を 2 回入れない（ページは重ねて入れる。14 節 未確定 10）
  return [...new Set(out)];
}
