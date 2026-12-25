// 勤怠 TiMS の勤務表・申請・承認で使う形。どの外部 API から読んでも、この形に直してから渡す
// （いまは EZCraft の内部の口。src/server/ezcraft/tims/）。
//
// 日付は 'YYYY-MM-DD'、年月は 'YYYY-MM'。時刻と時間は 0:00 からの分の数（ページの表と同じ。0 は「空」）。
import type { Approver, Employee } from './employee';

/** 勤怠の社員（社員の表の行に、勤怠の決まりで使う欄を足したもの） */
export type TimsPerson = Employee & {
  email: string;
  /** 退職日（なければ null） */
  retireDate: string | null;
  /** システムを使い始めた日（この日より前は登録・申請できない） */
  useStartDate: string | null;
  /** 勤怠の管理者 */
  isAdmin: boolean;
  /** 全社員のデータを見られる人（data_auth が ALL） */
  dataAll: boolean;
  /** ほかの人の承認者になっているか（管理者も） */
  isApprover: boolean;
};

/** 休憩・休暇の区間（分） */
export type Span = { from: number; to: number };

/** 1日の勤務（t_attendance の行） */
export type DayRecord = {
  date: string;
  workType: string;
  start: number;
  end: number;
  /** 休憩 1〜4（空の組は 0, 0） */
  breaks: Span[];
  leave1: string;
  leave1Span: Span;
  leave2: string;
  leave2Span: Span;
  workMinutes: number;
  overMinutes: number;
  /** 所定休日・法定休日に働いた時間 */
  holidayWork1: number;
  holidayWork2: number;
  /** 深夜割増 1（0〜5 時）・2（22〜24 時） */
  night1: number;
  night2: number;
  isLate: boolean;
  isEarlyLeave: boolean;
  isHolidayWork: boolean;
  remarks: string;
  /** その日の工数にテレワークの行があるか */
  telework: boolean;
};

/** 工数の1行（t_attd_work_details） */
export type ProjectLine = {
  projectNo: string;
  projectName: string;
  contentId: string;
  contentName: string;
  telework: boolean;
  minutes: number;
  remark: string;
};

/** 日付つきの工数の1行（月の工数を、プロジェクトごと・日ごとにまとめる） */
export type DatedProjectLine = ProjectLine & { date: string };

/** 月の工数と、その月の日ごとの勤務時間（工数の画面。勤務時間と工数の合計が合っているかを見る） */
export type MonthWork = { lines: DatedProjectLine[]; workByDate: Record<string, number> };

/** 工数を付けたことのあるプロジェクト（プロジェクトを選ぶとき、最近使ったものを上に出す。date は使った最後の日） */
export type UsedProject = { no: string; name: string; content: string; date: string };

/** 申請の状態 */
export type ApplyStatus = '申請中' | '承認済' | '却下' | '取消' | '';

/** 勤怠の申請（t_work_apply の行） */
export type WorkApply = {
  applyNo: number;
  /** 申請日時（'YYYY-MM-DD' と 'HH:MM'） */
  applyDate: string;
  applyTime: string;
  empNo: string;
  empName: string;
  /** 申請区分（残業・有休・振休 など。ページの apply_tp） */
  kind: string;
  title: string;
  from: string;
  to: string | null;
  /** 振休・代休の休日出勤日 */
  transferDate: string | null;
  /** 時刻（分。ないときは 0） */
  tmFrom: number;
  tmTo: number;
  reason: string;
  remarks: string;
  status: ApplyStatus;
  approver1: Approver | null;
  approve1Date: string | null;
  approver2: Approver | null;
  approve2Date: string | null;
  comment: string;
  workType: string;
  deptCode: string;
  deptName: string;
};

/** 月の集計（t_attd_mon の行）と、勤務表の申請の状態 */
export type MonthSummary = {
  /** 行があるか（まだ1日も登録していない月はない） */
  exists: boolean;
  applyNo: number;
  applyDate: string;
  applyTime: string;
  status: ApplyStatus;
  approver1: Approver | null;
  approve1Date: string | null;
  approver2: Approver | null;
  approve2Date: string | null;
  comment: string;
  empClass: string;
  deptId: string;
  deptName: string;
  /** 月の集計の数 */
  totals: MonthTotals;
  /** 有休の残り（この月の初めの時点。日と分） */
  paidLeaveRemaining: { days: number; minutes: number };
  /** この月に付いた代休の数 */
  compDaysGranted: number;
};

/** 月の集計の数（日数は日、時間は分） */
export type MonthTotals = {
  workDays: number;
  /** 休日に働いた日数 */
  holidayWorkDays: number;
  workMinutes: number;
  lateDays: number;
  earlyLeaveDays: number;
  paidLeaveDays: number;
  paidLeaveMinutes: number;
  /** 特別休暇（有給・無給・リフレッシュ・看護・介護）の日数の合計 */
  specialLeaveDays: number;
  specialLeavePaidDays: number;
  specialLeaveUnpaidDays: number;
  refreshLeaveDays: number;
  nursingLeaveDays: number;
  careLeaveDays: number;
  /** 看護・介護の時間単位の休暇の合計 */
  specialLeaveMinutes: number;
  nursingLeaveMinutes: number;
  careLeaveMinutes: number;
  absenceDays: number;
  compDays: number;
  overMinutes: number;
  /** 所定休日・法定休日に働いた時間 */
  holidayWork1: number;
  holidayWork2: number;
  /** 深夜割増 1・2 */
  night1: number;
  night2: number;
};

/** 勤務表の1日の見え方 */
export type DayTone = 'off' | 'spOff' | 'none' | 'holidayWork' | 'over' | 'leave' | 'normal' | 'special' | 'retired';

/** 勤務表の1日 */
export type CalendarDay = {
  date: string;
  workType: string;
  /** 休日（土日・祝日・会社の休日） */
  offDay: boolean;
  /** 平日だが勤務体系で休み（週休3日など） */
  spOffDay: boolean;
  registered: boolean;
  /** 登録が要るのに、まだの日（平日の未登録と、休日の振出の未登録。退職後・休職などの日は含まない） */
  unregistered: boolean;
  /** 状態の文（未登録・通常勤務・残業 1:30・有休 など。末尾の (遅) (深1) も含む。画面に出すだけで、判定には使わない） */
  label: string;
  tone: DayTone;
  /** 補足（振休元・深夜割増の時間など） */
  hint: string;
  /** その日を含む申請（1件目）。リボンに出す */
  apply: { short: string; kind: string; approved: boolean } | null;
  telework: boolean;
  lsmartHoliday: boolean;
  /** 振出の日なら、振休先の日 */
  furiTo: string | null;
  /** 開けるか（退職後・休職などの日は開けない） */
  openable: boolean;
  /** 残業したのに、その日にかかる残業の申請がない（取消・却下を除く。申請中はあることにする） */
  overApplyMissing: boolean;
  record: DayRecord | null;
};

/** お知らせ（勤務表の締日・会社のお知らせ） */
export type TimsNotice = { kind: string; date: string; text: string };

/** 勤務表の月 */
export type AttendanceMonth = {
  person: TimsPerson;
  month: string;
  days: CalendarDay[];
  summary: MonthSummary;
  /** 勤務表申請を押せるか（未申請・却下で、前の月が承認済か行がない） */
  canApply: boolean;
  /** 読み取りだけか（承認済・申請中の月、他人の勤務表） */
  readOnly: boolean;
  /** 健康管理時間（時間） */
  healthHours: number;
  notices: TimsNotice[];
};

/** 承認待ちの1行（申請と勤務表の申請） */
export type PendingItem = {
  applyNo: number;
  /** 勤務表の申請か */
  isMonth: boolean;
  kind: string;
  title: string;
  empNo: string;
  empName: string;
  applyDateTime: string;
  /** 対象日（勤務表は 'YYYY/MM'） */
  target: string;
  time: string;
  reason: string;
  status: ApplyStatus;
  approver1: Approver | null;
  approve1Date: string | null;
  approver2: Approver | null;
  approve2Date: string | null;
};

/** 承認待ちの絞り込み（いくつかあれば、全部に合う物）。empNo・kinds・status が空なら、その条件では絞らない */
export type PendingFilter = {
  empNo: string;
  /** 申請区分（PendingItem の kind。勤務表の申請は '勤務表'） */
  kinds: readonly string[];
  status: '' | '承認済' | '却下';
};

/** 休暇の残り（有休・リフレッシュ休暇・介護休暇・看護休暇） */
export type LeaveBalance = {
  kind: string;
  grantDays: number;
  grantHours: number;
  useDays: number;
  useHours: number;
  expireDays: number;
  expireHours: number;
  /** 残り（日と分） */
  remainingDays: number;
  remainingMinutes: number;
  /** その年度の付与から使った時間（時間単位の年の上限の確かめに使う） */
  usedHours: number;
  /** 付与の行ごとの期限と残り */
  details: { expire: string; days: number; hours: number }[];
};

/** 特殊な勤務体系（t_work_schedule の行。休職・週休3日など） */
export type SpecialSchedule = { from: string; to: string; workType: string };

/** 承認済の振休（その日の勤務体系を入れ替える） */
export type Furikyu = { from: string; transfer: string };

// ---------------------------------------------------------------- 書くもの（どの外部 API に書くときも、この形で渡す）

/** 申請・承認の日時（'YYYY/MM/DD' と 'HH:MM'。書く形のまま） */
export type Stamp = { date: string; time: string };

/** 書いた人と時刻（日の行の記録に残す） */
export type WrittenBy = { userId: string; at: Date };

/** 日の行に書く物（日の登録）。時刻は 0 時からの分で、0 は空 */
export type DayEntry = {
  date: string;
  empNo: string;
  empName: string;
  deptId: string;
  deptName: string;
  empClass: string;
  workType: string;
  /** 勤務時間。出退勤がなければ null（空にする） */
  workMinutes: number | null;
  start: number;
  end: number;
  breaks: Span[];
  overMinutes: number;
  night1: number;
  night2: number;
  leave1: string;
  /** 休暇1が時間単位のときの休暇1・2の時間（休暇2の名前は空でもよい）。全日の休暇・休暇なしは null */
  timedLeaves: { leave1Span: Span; leave2: string; leave2Span: Span } | null;
  isLate: boolean;
  isEarlyLeave: boolean;
  isHolidayWork: boolean;
  remarks: string;
  /** 休日に働いた時間（所定休日は 1、法定休日は 2）。どちらでもなければ null で、前の値のまま */
  holidayWork: { kind: 1 | 2; minutes: number } | null;
};

/** 日を決める物（社員と日） */
export type DayOwner = { empNo: string; empName: string; date: string };

/** 休日に働いた日に付ける代休 */
export type CompDayGrant = { empNo: string; empName: string; date: string; fiscalYear: number; expire: string };

/** 月の集計の行の、社員と組織 */
export type MonthHead = { month: string; empNo: string; empName: string; deptId: string; deptName: string; empClass: string };

/** 月の集計に書く物 */
export type MonthEntry = MonthHead & {
  paidLeaveRemaining: { days: number; minutes: number };
  compDaysGranted: number;
  /** 36 協定の時間（分） */
  kyotei36: number;
  totals: MonthTotals;
};

/** 勤務表申請で、空いた日に補う行（休日・退職後・休職） */
export type MonthDayFill = { date: string; empNo: string; empName: string; deptId: string; deptName: string; empClass: string; workType: string };

/** 承認・却下・取消で、申請の行を書き直す物。書かない欄は undefined */
export type ApplyChange = {
  status: ApplyStatus;
  /** 承認した段の日時 */
  approved1?: Stamp;
  approved2?: Stamp;
  /** 管理者が押したとき、その段の承認者を押した人に置き換える */
  approver1?: Approver;
  approver2?: Approver;
  comment?: string;
};

/** 申請の種類ごとの欄。書かない欄は undefined、空にする欄は null（日付は ''） */
export type ApplyFields = {
  workType: string;
  to?: string;
  transferDate?: string;
  tmFrom?: number | null;
  tmTo?: number | null;
};

/** 新しい申請の行 */
export type NewApply = ApplyFields & {
  applied: Stamp;
  empNo: string;
  empName: string;
  deptCode: string;
  deptName: string;
  kind: string;
  title: string;
  from: string;
  reason: string;
  remarks: string;
  applicantId: string;
  applicantName: string;
  first: Approver;
  second: Approver | null;
};

/** 振休の承認・取消で直す日の行 */
export type FuriDayFix = {
  date: string;
  empNo: string;
  empName: string;
  empClass: string;
  workType: string;
  holidayWork1: number;
  holidayWork2: number;
  isHolidayWork: boolean;
  /** 残業を書き直すとき（一般の平日）だけ */
  overMinutes?: number;
};

/** 遅刻・早退の申請の取消で、勤務表の印を外す日 */
export type LateMarkClear = { date: string; empNo: string; empName: string; empClass: string; workType: string; kind: '遅刻' | '早退' };

/** 自分が承認者になっているメンバー（チームの有休取得日数） */
export type TeamMember = {
  empNo: string;
  name: string;
  /** 承認済の勤務表の最後の月（'YYYY-MM'。なければ null） */
  lastApprovedMonth: string | null;
  /** システムを使い始めた日 */
  useStartDate: string | null;
};

/** 勤務表で有休を取った 1 行（minutes は時間単位のときの分） */
export type TeamLeaveUse = { empNo: string; date: string; kind: string; minutes: number };

/** 承認済の有休の申請（to が null なら from の 1 日） */
export type TeamLeaveApply = { empNo: string; from: string; to: string | null; kind: string; minutes: number };

/** メンバーが取った有休（minutes は、時間単位で取った合計の分） */
export type MemberLeave = { empNo: string; name: string; days: number; minutes: number };
