// 勤怠 TiMS の決まり（今のページ L_Tims の JS と同じ計算）。サーバーには聞かない、純粋な計算だけ。
//
// 時刻と時間は分の数（0 は空）、日付は 'YYYY-MM-DD'。どの計算も、ページのどこと同じかを関数ごとに書いた
// （行番号は private/screens/L_Tims__frmAttendance.js と private/specs/tims-attendance.md の節）。
// ページの計算に誤りがあると分かっている所（private/specs の U-xx）は、直したかどうかを書いた。
import type { CalendarDay, CompDayGrant, DatedProjectLine, DayRecord, DayTone, Furikyu, MonthTotals, ProjectLine, Span, SpecialSchedule, TimsNotice, WorkApply } from '../models/attendance';
import { addDays, addMonths, dateOf, daysOfMonth, dowOf, fiscalYearOf, isNationalHoliday, isSunday, monthEnd, shiftMonth, slash } from '../core/calendar';

// ---------------------------------------------------------------- 日付と時刻

// 暦の計算は core/calendar（ここから使う所のために出し直す）
export { addDays, addMonths, dateOf, dayString, daysOfMonth, daysOfRange, dowOf, fiscalYearOf, isSunday, monthEnd, shiftMonth, slash } from '../core/calendar';

/** 分 → 'HH:MM'（ページの TIME_FORMAT(…, "%H:%i") と同じ。時は 2 けた） */
export function hhmm(minutes: number): string {
  const sign = minutes < 0 ? '-' : '';
  const m = Math.abs(Math.round(minutes));
  return `${sign}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 休暇の量を「19日＋5時間」「2日＋1時間30分」と書く（日と、分で持つ時間） */
export function leaveAmount(days: number, minutes = 0): string {
  const m = Math.round(minutes);
  if (m <= 0) return `${days}日`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return `${days}日＋${h ? `${h}時間` : ''}${rest ? `${rest}分` : ''}`;
}

/** 分 → 'H:MM'（画面の表示。0 は空） */
export function hm(minutes: number): string {
  if (!minutes) return '';
  const m = Math.abs(Math.round(minutes));
  return `${minutes < 0 ? '-' : ''}${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** 'H:MM' → 分。空・読めないときは 0 */
export function minutesOf(text: string): number {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

// ---------------------------------------------------------------- 休日と勤務体系

/**
 * 休日か（ページの util.isHoliday: EZCraft の休日（土日・祝日と思われる）か、会社の休日の表 s_holiday にある日）。
 * EZCraft の休日の中身は資料がないので、土日と日本の祝日とした（勤務表を今の Web と突き合わせて確かめる）
 */
export function isOffDay(day: string, companyHolidays: ReadonlySet<string>): boolean {
  const d = dateOf(day);
  return d.getDay() === 0 || d.getDay() === 6 || isNationalHoliday(day) || companyHolidays.has(day);
}

/** 所定の勤務時間（分）。ページの baseTime（雇用区分の時短で変わる） */
export function baseMinutes(empClass: string): number {
  switch (empClass) {
    case '一般・時短5.5h':
      return 330;
    case '一般・時短6.0h':
      return 360;
    case '一般・時短6.5h':
      return 390;
    case '一般・時短7.0h':
      return 420;
    default:
      return 450;
  }
}

/** 休職などで、その日は登録・申請しない勤務体系か */
export function isAbsenceType(workType: string): boolean {
  return /休職|産前産後休業|育児休業|介護休業/.test(workType);
}

/**
 * その日の勤務体系（ページの workSchedule.getWorkTP。L21857-21923）。
 * 例: 一般・平日 / 監督・所定休日 / 一般・法定休日 / 休職。
 * furikyu を渡すと、承認済の振休で入れ替える（勤務表のカレンダーは渡さない、日の登録と申請は渡す）
 */
export function workTypeOf(day: string, empClass: string, offDay: boolean, specials: readonly SpecialSchedule[], furikyu?: readonly Furikyu[]): string {
  const empCls = empClass === '管理監督者' ? '監督' : empClass;
  const sunday = isSunday(day);
  let type = empCls + (sunday ? '・法定休日' : offDay ? '・所定休日' : '・平日');
  if (empClass.slice(0, 5) === '一般・時短' && (sunday || offDay)) type = sunday ? '一般・法定休日' : '一般・所定休日';
  const special = specials.find((s) => s.from <= day && s.to >= day);
  if (special) {
    if (special.workType.slice(0, 2) === '週休') {
      const at = special.workType.indexOf('：');
      // 設定の誤り（「：」がない）は、ページは窓を出して空を返す。ここでは週休を無視する
      if (at >= 0 && special.workType.slice(at + 1).split('、').includes(dowOf(day))) return '一般・所定休日';
    } else if (special.workType) {
      return special.workType;
    }
  }
  if (furikyu) {
    const asLeave = furikyu.find((f) => f.from === day);
    if (asLeave) return empCls + (isSunday(asLeave.transfer) ? '・法定休日' : '・所定休日');
    if (furikyu.some((f) => f.transfer === day)) return empCls + '・平日';
  }
  return type;
}

// ---------------------------------------------------------------- 1日の時間の計算

/**
 * 勤務時間（ページの attendanceDtlChkTime L10669-10764）。退勤 − 出勤 から、勤務の中に入る休憩・休暇の区間を引く。
 * 0 以下は 0（ページは半角空白にして保存する。U-11。ここでは 0 を保存する）
 */
export function workMinutesOf(start: number, end: number, spans: readonly Span[]): number {
  let t = end - start;
  for (const { from: f, to } of spans) {
    if (!(start <= to && end >= f)) continue;
    if (start > f) t -= to - start;
    else if (end < to) t -= end - f;
    else if (to - f > 0) t -= to - f;
  }
  return t > 0 ? t : 0;
}

/** 深夜割増 1（0〜5 時）と 2（22〜24 時）の分（ページの attendanceUpsert L11400-11440） */
export function nightMinutesOf(start: number, end: number, breaks: readonly Span[]): [number, number] {
  if (start === 0 && end === 0) return [0, 0];
  let n1 = 0;
  if (start >= 0 && start <= 300) {
    n1 = end > 0 && end <= 300 ? end - start : 300 - start;
    for (const b of breaks) if (b.from > 0 && b.from <= 300) n1 -= b.to > 0 && b.to <= 300 ? b.to - b.from : 300 - b.from;
  }
  let n2 = 0;
  if (end >= 1320 && end <= 1440) {
    n2 = start > 1320 && start <= 1440 ? end - start : end - 1320;
    for (const b of breaks) if (b.from > 1320 && b.from <= 1440) n2 -= b.to > 1320 && b.to <= 1440 ? b.to - b.from : 1440 - b.from;
  }
  return [n1, n2];
}

/** 平日の時間外（分）。雇用区分に「一般」を含み、休日でない日の、所定を超えた分（ページ L11373-11393） */
export function overMinutesOf(empClass: string, workType: string, work: number): number {
  const base = baseMinutes(empClass);
  return empClass.includes('一般') && !workType.includes('休日') && base < work ? work - base : 0;
}

/** 休日に働いた時間の種類（1: 所定休日・2: 法定休日。管理監督者と、所定・法定の休日でない日は null。ページの holiday_work1/2） */
export function holidayWorkKindOf(empClass: string, workType: string): 1 | 2 | null {
  if (empClass.includes('管理監督者')) return null;
  if (workType.includes('所定休日')) return 1;
  if (workType.includes('法定休日')) return 2;
  return null;
}

/** その日にかかる申請（開始日〜終了日にその日が入る物。日の画面の「申請」の欄） */
export function appliesOn<T extends Pick<WorkApply, 'from' | 'to'>>(applies: readonly T[], date: string): T[] {
  return applies.filter((a) => a.from <= date && date <= (a.to ?? a.from));
}

/**
 * 残業の申請が要る日か（登録した日で、残業があり、休日出勤ではなく、その日に残業の申請〔取消・却下を除く〕がない。勤務表の「要申請」）。
 * restDay は休日か（勤務表の offDay || spOffDay。休日は休日出勤で登録した日だけが登録済み）
 */
export function needsOverApply(record: DayRecord | null, applies: readonly Pick<WorkApply, 'kind' | 'from' | 'to'>[], date: string, restDay: boolean): boolean {
  return (
    record !== null &&
    isRegistered(record, restDay) &&
    record.overMinutes > 0 &&
    !record.isHolidayWork &&
    !applies.some((a) => a.kind === '残業' && a.from <= date && date <= (a.to ?? a.from))
  );
}

/** 勤務表で休日として扱う日か（暦の休日か、勤務体系が休日。calendarDaysOf の offDay || spOffDay と同じ） */
export function isRestDay(date: string, empClass: string, companyHolidays: ReadonlySet<string>, specials: readonly SpecialSchedule[]): boolean {
  const offDay = isOffDay(date, companyHolidays);
  return offDay || workTypeOf(date, empClass, offDay, specials).includes('休日');
}

/** 勤務表を直せる・出せる月か（まだ出していない・却下された） */
export function isMonthOpen(status: string): boolean {
  return status === '' || status === '却下';
}

/** 書く下書き。休暇1が全日の休暇・欠勤なら、出退勤・休憩・工数を空にする（ページの btnIns_onClick） */
export function draftToSave(draft: DayDraft): { d: DayDraft; fullDay: boolean } {
  const fullDay = draft.leave1 !== '' && !draft.leave1TimeUnit;
  return { d: fullDay ? { ...draft, start: 0, end: 0, breaks: packBreaks([]), lines: [] } : draft, fullDay };
}

// ---------------------------------------------------------------- 日の登録の画面

/** 休暇の選択肢（その日を含む申請から作る。ページの L12761-12920） */
export type LeaveChoice = { name: string; timeUnit: boolean; span?: Span };

export type DayChoices = {
  /** 休暇1の選択肢（全日の休暇と欠勤、または時間休） */
  leave1: LeaveChoice[];
  /** 休暇2の選択肢（時間休が2つのとき） */
  leave2: LeaveChoice[];
  /** 時間休の申請（時刻の初期値） */
  timeLeaves: LeaveChoice[];
  /** 遅刻・早退の申請（勤務表の遅刻・早退の印になる） */
  late: { kind: '遅刻申請' | '早退申請'; time: number }[];
};

/** その日を含む申請（申請中・承認済。リフレッシュ休暇は承認済だけ、残業・休日出勤は除く）から、選択肢を作る */
/** 時刻を持つ申請（申請中・承認済。種類と時刻） */
export type TimedApply = { kind: string; from: number; to: number };

/** 時間休が、申請した時間を超えていないか（ページの leaveCheck L12286-12415）。超えていたら止める文、よければ null */
export function timedLeaveProblem(applies: readonly TimedApply[], d: DayDraft): string | null {
  if (applies.length === 0) return null;
  const len = (s: { from: number; to: number }) => s.to - s.from;
  const over = '申請した時間を超えた休暇時間を選択しています。';
  if (d.leave1 && d.leave1 === d.leave2) {
    if (applies.length >= 2 && applies[0].kind !== applies[1].kind) return `${d.leave1}は1つしか申請されていません。`;
    const a = [...applies].sort((x, y) => x.from - y.from);
    const inputs = [d.leave1Span, d.leave2Span].sort((x, y) => x.from - y.from);
    // ページは申請が 1 件だと例外になる（U-25）。ある分だけ比べる
    if (inputs.some((s, i) => a[i] && len(s) > len(a[i]))) return over;
    return null;
  }
  if (applies.length >= 2 && applies[0].kind === applies[1].kind) {
    if (Math.max(len(applies[0]), len(applies[1])) < len(d.leave1Span)) return over;
    return null;
  }
  for (const a of applies) {
    if (a.kind === d.leave1 && len(a) < len(d.leave1Span)) return over;
    if (d.leave2 && a.kind === d.leave2 && len(a) < len(d.leave2Span)) return over;
  }
  return null;
}

/** 日の登録の画面の選び肢に使う申請（種類と時刻だけ） */
export type DayApply = Pick<WorkApply, 'kind' | 'tmFrom' | 'tmTo'>;

/** 工数の空の行（画面で行を足すとき） */
export const EMPTY_LINE: ProjectLine = { projectNo: '', projectName: '', contentId: '', contentName: '', telework: false, minutes: 0, remark: '' };

export function dayChoicesOf(applies: readonly DayApply[], workType: string, timeUnitKinds: ReadonlySet<string>): DayChoices {
  const full: LeaveChoice[] = [];
  const timed: LeaveChoice[] = [];
  const late: DayChoices['late'] = [];
  for (const a of applies) {
    if (a.kind === '遅刻') late.push({ kind: '遅刻申請', time: a.tmFrom });
    else if (a.kind === '早退') late.push({ kind: '早退申請', time: a.tmFrom });
    else if (timeUnitKinds.has(a.kind)) timed.push({ name: a.kind, timeUnit: true, span: { from: a.tmFrom, to: a.tmTo } });
    else full.push({ name: a.kind, timeUnit: false });
  }
  late.sort((x, y) => (x.kind < y.kind ? 1 : -1));
  timed.sort((x, y) => (x.span?.to ?? 0) - (y.span?.to ?? 0));
  const names = [...new Set(timed.map((t) => t.name))].map((name): LeaveChoice => ({ name, timeUnit: true }));
  // 時間休がある日は、全日の休暇の選択肢を時間休で置き換える（ページと同じ。U-10）
  const leave1 = names.length > 0 ? [...names] : uniqueByName(full);
  if (!workType.includes('休日')) leave1.push({ name: '欠勤', timeUnit: false });
  return { leave1, leave2: names, timeLeaves: timed, late: late.slice(0, 2) };
}

function uniqueByName(list: LeaveChoice[]): LeaveChoice[] {
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)));
}

/** 登録の画面の入力 */
export type DayDraft = {
  start: number;
  end: number;
  breaks: Span[];
  leave1: string;
  leave1TimeUnit: boolean;
  leave1Span: Span;
  leave2: string;
  leave2Span: Span;
  lines: ProjectLine[];
  remarks: string;
};

/** 勤務時間（画面の「勤務時間」。休暇1は名前があれば、休暇2は時間休のときだけ引く） */
export function draftWorkMinutes(d: DayDraft): number {
  const spans = [...d.breaks];
  if (d.leave1) spans.push(d.leave1Span);
  if (d.leave1TimeUnit && d.leave2) spans.push(d.leave2Span);
  return workMinutesOf(d.start, d.end, spans);
}

/** 画面の初期値（ページ L12761-12990: 申請の休暇を選んでおき、その日の行があれば流し込む） */
export function initialDraftFor(record: DayRecord | null, lines: readonly ProjectLine[], choices: DayChoices): DayDraft {
  const none = { from: 0, to: 0 };
  const d: DayDraft = {
    start: 0,
    end: 0,
    breaks: packBreaks([]),
    leave1: '',
    leave1TimeUnit: false,
    leave1Span: none,
    leave2: '',
    leave2Span: none,
    lines: lines.slice(0, 6).map((l) => ({ ...l })),
    remarks: '',
  };
  const t = choices.timeLeaves;
  if (choices.leave1[0]?.name === '振休') d.leave1 = '振休';
  if (t.length >= 1) {
    d.leave1 = t[0].name;
    d.leave1TimeUnit = true;
    d.leave1Span = t[0].span ?? none;
  }
  if (t.length >= 2) {
    d.leave2 = t[1].name;
    d.leave2Span = t[1].span ?? none;
  }
  if (record) {
    if (record.end !== 0) {
      d.start = record.start;
      d.end = record.end;
    }
    d.breaks = packBreaks(record.breaks);
    d.remarks = record.remarks;
    if (record.leave1) {
      d.leave1 = record.leave1;
      d.leave1TimeUnit = choices.leave1.some((c) => c.name === record.leave1 && c.timeUnit) || record.leave1.includes('時間単位');
      if (record.leave1Span.from || record.leave1Span.to) d.leave1Span = record.leave1Span;
    }
    if (record.leave2) {
      d.leave2 = record.leave2;
      if (record.leave2Span.from || record.leave2Span.to) d.leave2Span = record.leave2Span;
    }
  }
  if (!d.leave1TimeUnit) {
    d.leave2 = '';
    d.leave2Span = none;
  }
  return d;
}

/** 休憩を左に詰める（ページの cmnBreak）。4 組にそろえる */
export function packBreaks(breaks: readonly Span[]): Span[] {
  const used = breaks.filter((b) => b.from || b.to);
  return [...used, ...Array.from({ length: 4 - used.length }, () => ({ from: 0, to: 0 }))].slice(0, 4);
}

const overlap = (a: Span, b: Span) => a.from < b.to && a.to > b.from;

/**
 * 登録の前の確かめ（ページの validate L13154-13426）。誤りの文の一覧（重なりは1つにまとめる）。
 * 全日の休暇・欠勤（timeUnit でない休暇1）は確かめない（ページと同じ）
 */
export function validateDay(d: DayDraft): string[] {
  if (d.leave1 && !d.leave1TimeUnit) return [];
  const errors = new Set<string>();
  const breaks = d.breaks.filter((b) => b.from && b.to);
  if (d.breaks.some((b) => (b.from && !b.to) || (!b.from && b.to))) errors.add('休憩の開始と終了を、両方入れてください');
  const leaves: Span[] = [];
  if (d.leave1TimeUnit) {
    leaves.push(d.leave1Span);
    if (d.leave2) leaves.push(d.leave2Span);
  }
  for (const l of leaves) {
    if (!l.from || !l.to) errors.add('休暇の開始と終了を、両方入れてください');
    else if ((l.to - l.from) % 60 !== 0) errors.add('時間休は1時間単位で設定してください');
  }
  const pairs: Span[] = [{ from: d.start, to: d.end }, ...breaks, ...leaves];
  if (pairs.some((p) => p.from && p.to && p.from >= p.to)) errors.add('開始時間と終了時間の整合性エラー');
  const lines = d.lines.filter((l) => l.projectNo || l.minutes);
  // 工数の行がないと、ページは書き込み（delIns）で「データがありません」になって登録できない（U-16）。先に知らせる
  if (lines.length === 0) errors.add('プロジェクトを1行以上入れてください');
  if (!d.start || !d.end) errors.add('出勤と退勤を入れてください');
  if (lines.some((l) => !l.projectNo || !l.projectName)) errors.add('プロジェクトを選んでください');
  if (lines.some((l) => !l.contentId)) errors.add('作業内訳を選んでください');
  const fullLeaves = leaves.filter((l) => l.from && l.to);
  if (breaks.some((b) => fullLeaves.some((l) => overlap(b, l)))) errors.add('休憩時間と休暇時間が重複しています');
  if (breaks.some((b, i) => breaks.some((c, j) => i < j && overlap(b, c)))) errors.add('休憩時間が重複しています');
  if (fullLeaves.some((b, i) => fullLeaves.some((c, j) => i < j && overlap(b, c)))) errors.add('休暇時間が重複しています');
  if (d.start && d.end) {
    if (breaks.some((b) => !(d.start <= b.from && d.end >= b.to))) errors.add('実績時間外に休憩時間が入力されています');
    if (fullLeaves.some((b) => !(d.start <= b.from && d.end >= b.to))) errors.add('実績時間外に休暇時間が入力されています');
    if (lines.length > 0 && lines.reduce((s, l) => s + l.minutes, 0) !== draftWorkMinutes(d)) errors.add('勤務時間とプロジェクトの総時間数が一致していません');
  }
  return [...errors];
}

/** Prj-No. が 3 けたで 9 始まりのものは、作業内訳を「その他」（127）に決める（ページの cmnTxtProj・cmnPrjTopAlign） */
export function fixedContentOf(projectNo: string): { id: string; name: string } | null {
  return /^9\d\d$/.test(projectNo) ? { id: '127', name: 'その他' } : null;
}

// ---------------------------------------------------------------- 勤務表（月）

/** 健康管理時間（時間。ページ L8551-8565） */
export function healthHoursOf(month: string): number {
  const [y, m] = month.split('-').map(Number);
  if (m === 2) return y % 4 === 0 ? 165 : 160;
  return [4, 6, 9, 11].includes(m) ? 171 : 177;
}

/** 登録済みか（ページの ifEntry L8806-8819） */
export function isRegistered(record: DayRecord | null, offDay: boolean): boolean {
  if (!record) return false;
  if (offDay) return record.isHolidayWork;
  return !(record.leave1 === '' && record.start === 0 && record.end === 0);
}

const SHORT: [RegExp, string][] = [
  [/特別休暇/, '特休'],
  [/時間単位/, '時'],
  [/リフレッシュ休暇/, 'リフ休'],
  [/有給/, '有'],
  [/無給/, '無'],
  [/介護休暇/, '介護'],
  [/看護休暇/, '看護'],
  [/休日出勤/, '休出'],
  [/（/, '('],
  [/）/, ')'],
];

/** 申請区分を縮める（カレンダーのリボン。ページ L8889-9008） */
export function shortKind(kind: string): string {
  return SHORT.reduce((s, [re, to]) => s.replace(re, to), kind);
}

export type MonthInput = {
  month: string;
  empClass: string;
  retireDate: string | null;
  companyHolidays: ReadonlySet<string>;
  specials: readonly SpecialSchedule[];
  records: readonly DayRecord[];
  /** その月にかかる申請（取消・却下を除く） */
  applies: readonly WorkApply[];
  /** 振出の日がこの月にある振休（取消・却下を除く） */
  furiApplies: readonly WorkApply[];
  lsmartHolidays: ReadonlySet<string>;
};

/** 勤務表の日ごとの見え方（ページの showCalendar と getAttd の表示 L8645-8887） */
export function calendarDaysOf(input: MonthInput): CalendarDay[] {
  const byDate = new Map(input.records.map((r) => [r.date, r]));
  return daysOfMonth(input.month).map((date): CalendarDay => {
    const offDay = isOffDay(date, input.companyHolidays);
    const workType = workTypeOf(date, input.empClass, offDay, input.specials);
    const spOffDay = !offDay && workType.includes('休日');
    const record = byDate.get(date) ?? null;
    const apply = input.applies.find((a) => a.from <= date && date <= (a.to ?? a.from)) ?? null;
    const furi = input.furiApplies.find((a) => a.transferDate === date) ?? null;
    const retired = input.retireDate !== null && input.retireDate < date;
    const registered = isRegistered(record, offDay || spOffDay);
    let label: string;
    let tone: DayTone;
    let hint = '';
    // 登録が要るのに、まだの日（平日の未登録と、休日の振出の未登録）。勤務表の未登録の日数と、勤怠登録の通知に使う
    let unregistered = false;
    if (offDay || spOffDay) {
      tone = offDay ? 'off' : 'spOff';
      if (furi) {
        const asWeekday = isRegistered(record, false);
        label = asWeekday ? weekdayLabel(record) + '（振出）' : '未登録（振出）';
        hint = `振休先： ${slash(furi.from)}`;
        if (!asWeekday) tone = 'none';
        unregistered = !asWeekday;
      } else if (registered) {
        label = '休日出勤';
        tone = 'holidayWork';
      } else {
        label = isSunday(date) ? '法定休日' : '所定休日';
      }
    } else if (!registered) {
      label = '未登録';
      tone = 'none';
      unregistered = true;
    } else {
      label = weekdayLabel(record);
      tone = record?.isHolidayWork ? 'holidayWork' : (record?.overMinutes ?? 0) > 0 ? 'over' : record?.leave1 ? 'leave' : 'normal';
      if (record?.leave2) hint = ` + ${record.leave2}`;
      if (record?.leave1 === '振休' && apply?.transferDate) hint = `振休元： ${slash(apply.transferDate)}`;
    }
    if (registered && !offDay && !spOffDay && record) {
      if (record.isLate) label += ' (遅)';
      if (record.isEarlyLeave) label += ' (早)';
    }
    if (record && record.night1 > 0) {
      label += ' (深1)';
      hint = [hint, `深夜割増1 (0～5時) ${hhmm(record.night1)}`].filter(Boolean).join('\n');
    }
    if (record && record.night2 > 0) {
      label += ' (深2)';
      hint = [hint, `深夜割増2 (22～24時) ${hhmm(record.night2)}`].filter(Boolean).join('\n');
    }
    if (retired) {
      label = '退職';
      tone = 'retired';
      unregistered = false;
    }
    if (isAbsenceType(workType)) {
      label = workType;
      tone = 'special';
      unregistered = false;
    }
    return {
      date,
      workType,
      offDay,
      spOffDay,
      registered,
      unregistered,
      label,
      tone,
      hint,
      apply: apply ? { short: shortKind(apply.kind), kind: apply.kind, approved: apply.status === '承認済' } : null,
      telework: record?.telework ?? false,
      lsmartHoliday: input.lsmartHolidays.has(date),
      furiTo: furi?.from ?? null,
      openable: !retired && !isAbsenceType(workType),
      overApplyMissing: needsOverApply(record, input.applies, date, offDay || spOffDay),
      record,
    };
  });
}

function weekdayLabel(record: DayRecord | null): string {
  if (!record) return '未登録';
  if (record.isHolidayWork) return '休日出勤';
  if (record.overMinutes > 0) return `残業 ${hhmm(record.overMinutes)}`;
  if (record.leave1) return record.leave1;
  return '通常勤務';
}

/**
 * 勤務表の日の行に出す文。time は出勤〜退勤（登録した日だけ）、value は右の状態。
 * 状態は calendarDaysOf の label（ページと同じ文）を行の右に合わせて縮める: 通常勤務は実働（8:00）にし、残業の時は 0 を付けない（残業 0:30。月の集計と同じ書き方）
 */
export function dayRowText(day: CalendarDay): { time: string; value: string } {
  const r = day.record;
  const time = day.registered && r && r.end ? `${hhmm(r.start)}–${hhmm(r.end)}` : '';
  let value = day.label.replace(/残業 (\d+):(\d{2})/, (_, h: string, m: string) => `残業 ${Number(h)}:${m}`);
  if (r && day.tone === 'normal') value = value.replace('通常勤務', hm(r.workMinutes) || '通常勤務');
  return { time, value };
}

/** 日の登録の「別の日からコピー」で並べる、写す元の日。start・end は出勤・退勤（なければ 0）、breaks は休憩、lines はその日の工数（休暇は写さないので持たない） */
export type CopySourceDay = { date: string; start: number; end: number; breaks: Span[]; lines: Pick<ProjectLine, 'projectName' | 'contentName' | 'minutes'>[] };

/**
 * 「別の日からコピー」で並べる、写す元の日（新しい日から）。写す物（出勤・退勤か工数）がない日、写す先の日（target）、
 * 今日より先の日は出さない。出勤・退勤は、退勤まで入れた日だけ（写すとき〔loadCopy〕と同じ）
 */
export function copySourcesOf(records: readonly DayRecord[], lines: readonly DatedProjectLine[], target: string, today: string): CopySourceDay[] {
  const byDate = new Map(records.map((r) => [r.date, r]));
  const dates = new Set([...records.map((r) => r.date), ...lines.map((l) => l.date)]);
  return [...dates]
    .filter((date) => date !== target && date <= today)
    .sort((a, b) => (a < b ? 1 : -1))
    .flatMap((date) => {
      const r = byDate.get(date);
      const worked = r !== undefined && r.end !== 0;
      const dayLines = lines.filter((l) => l.date === date).map((l) => ({ projectName: l.projectName, contentName: l.contentName, minutes: l.minutes }));
      if (!worked && dayLines.length === 0) return [];
      return [{ date, start: worked ? r.start : 0, end: worked ? r.end : 0, breaks: (r?.breaks ?? []).filter((b) => b.to > b.from), lines: dayLines }];
    });
}

/** 工数をプロジェクトごとにまとめた時間（出てきた順）。コピー元の日の 1 行の要約 */
export function projectTotalsOf(lines: readonly Pick<ProjectLine, 'projectName' | 'minutes'>[]): { name: string; minutes: number }[] {
  const totals = new Map<string, number>();
  for (const l of lines) totals.set(l.projectName, (totals.get(l.projectName) ?? 0) + l.minutes);
  return [...totals].map(([name, minutes]) => ({ name, minutes }));
}

/** コピー元にできる日か（出勤・退勤を登録した日。全日の休暇の日は写す物がない） */
export function canCopyFrom(day: CalendarDay): boolean {
  return day.registered && day.record !== null && day.record.end > 0;
}

/**
 * 写して登録できる日か（勤務日。先の日も、登録済みの日〔上書き〕も選べる）。
 * コピー元の日・休日・開けない日と、全日の休暇で登録した日（出勤・退勤を入れると休暇と食い違う）は除く
 */
export function canPasteTo(day: CalendarDay, from: string): boolean {
  if (!day.openable || day.offDay || day.spOffDay || day.date === from) return false;
  return !day.registered || (day.record !== null && day.record.end > 0);
}

/** 勤務表申請の前に、要る申請がそろっているか（ページの chkApply L7979-8032）。足りない日の文の一覧 */
export function missingApplies(records: readonly DayRecord[], applies: readonly WorkApply[], furiApplies: readonly WorkApply[]): string[] {
  const messages: string[] = [];
  const approved = (date: string, kind: string) => applies.some((a) => a.kind === kind && a.status === '承認済' && a.from <= date && date <= (a.to ?? a.from));
  for (const r of records) {
    if (r.leave1 === '欠勤') continue;
    const day = slash(r.date);
    const need = (kind: string, suffix = '') => {
      if (!approved(r.date, kind)) messages.push(`${day} の「${kind}${suffix}」が、申請／承認されていません`);
    };
    if (r.overMinutes > 0) need('残業');
    else if ((r.night1 > 0 || r.night2 > 0) && !r.isHolidayWork) need('残業', '申請');
    if (r.isLate) need('遅刻');
    if (r.isEarlyLeave) need('早退');
    if (r.isHolidayWork) {
      const furi = furiApplies.find((a) => a.transferDate === r.date);
      if (furi) {
        if (furi.status !== '承認済') messages.push(`${day} の「振休申請（振出）」が承認されていません`);
      } else need('休日出勤');
    }
    if (r.leave1) need(r.leave1);
    if (r.leave2) need(r.leave2);
  }
  return messages;
}

/** 月の集計（ページの attdMonUpsert L11535-11726）。日数は日、時間は分 */
export function monthTotalsOf(records: readonly DayRecord[]): MonthTotals {
  const t: MonthTotals = {
    workDays: 0,
    holidayWorkDays: 0,
    workMinutes: 0,
    lateDays: 0,
    earlyLeaveDays: 0,
    paidLeaveDays: 0,
    paidLeaveMinutes: 0,
    specialLeaveDays: 0,
    specialLeavePaidDays: 0,
    specialLeaveUnpaidDays: 0,
    refreshLeaveDays: 0,
    nursingLeaveDays: 0,
    careLeaveDays: 0,
    specialLeaveMinutes: 0,
    nursingLeaveMinutes: 0,
    careLeaveMinutes: 0,
    absenceDays: 0,
    compDays: 0,
    overMinutes: 0,
    holidayWork1: 0,
    holidayWork2: 0,
    night1: 0,
    night2: 0,
  };
  const add = (key: keyof MonthTotals, n: number) => (t[key] += n);
  const span = (s: Span) => s.to - s.from;
  const full: Record<string, keyof MonthTotals> = {
    '特別休暇（有給）': 'specialLeavePaidDays',
    '特別休暇（無給）': 'specialLeaveUnpaidDays',
    リフレッシュ休暇: 'refreshLeaveDays',
    看護休暇: 'nursingLeaveDays',
    介護休暇: 'careLeaveDays',
  };
  for (const d of records) {
    const holiday = d.workType.includes('休日');
    if ((!holiday || d.leave1 === '振休') && d.workMinutes > 0) add('workDays', 1);
    if (holiday && d.leave1 !== '振休') add('holidayWorkDays', d.isHolidayWork ? 1 : 0);
    add('workMinutes', d.workMinutes);
    add('lateDays', d.isLate ? 1 : 0);
    add('earlyLeaveDays', d.isEarlyLeave ? 1 : 0);
    if (d.leave1 === '有休') add('paidLeaveDays', 1);
    for (const [tp, s] of [
      [d.leave1, d.leave1Span],
      [d.leave2, d.leave2Span],
    ] as const) {
      if (tp === '有休（時間単位）') add('paidLeaveMinutes', span(s));
      if (tp === '看護休暇（時間単位）') {
        add('nursingLeaveMinutes', span(s));
        add('specialLeaveMinutes', span(s));
      }
      if (tp === '介護休暇（時間単位）') {
        add('careLeaveMinutes', span(s));
        add('specialLeaveMinutes', span(s));
      }
    }
    const kind = Object.hasOwn(full, d.leave1) ? full[d.leave1] : undefined;
    if (kind) {
      add(kind, 1);
      add('specialLeaveDays', 1);
    }
    if (d.leave1 === '欠勤') add('absenceDays', 1);
    if (d.leave1 === '代休') add('compDays', 1);
    add('overMinutes', d.overMinutes);
    add('holidayWork1', d.holidayWork1);
    add('holidayWork2', d.holidayWork2);
    add('night1', d.night1);
    add('night2', d.night2);
  }
  return t;
}

/** 休日に働いた日に付ける代休（ページの daikyuAdd。期限は翌月末。年度はページの暦年ではなく 4 月始まりの年度にする。U-17） */
export function compDayGrantOf(empNo: string, empName: string, date: string): CompDayGrant {
  return { empNo, empName, date, fiscalYear: fiscalYearOf(date), expire: monthEnd(shiftMonth(date.slice(0, 7), 1)) };
}

/**
 * 36 協定の時間（分。ページの calc36kyotei L9031-9135。週は土曜始まり）。
 * ページは見るたびに t_attd_mon.val36kyotei に書く。ここでは月の集計を書くときに一緒に書く。
 * 計算はページのまま（日曜の時間を 60 で二重に割る・足さずに入れ替える。U-4）。管理者の数字と合わせるため
 */
export function kyotei36Of(month: string, records: readonly DayRecord[]): number {
  const weekOf = (date: string) => {
    let w = 0;
    for (const d of daysOfMonth(month)) {
      if (d > date) break;
      if (d.endsWith('-01')) continue;
      if (dateOf(d).getDay() === 6) w++;
    }
    return w;
  };
  const weeks = new Map<number, { work: number; holiday: number; over8: number }>();
  for (const r of records) {
    const w = weekOf(r.date);
    const v = weeks.get(w) ?? { work: 0, holiday: 0, over8: 0 };
    const hours = r.workMinutes / 60;
    if (isSunday(r.date)) v.holiday = hours / 60;
    else {
      v.work += hours;
      v.over8 += Math.max(0, hours - 8);
    }
    weeks.set(w, v);
  }
  let total = 0;
  for (const v of weeks.values()) total += Math.max(0, v.work - v.holiday - v.over8 - 40) + v.over8;
  return Math.round(total * 60);
}

/** 営業日（休日でない日）の n 番目（1 始まり） */
function businessDay(month: string, n: number, companyHolidays: ReadonlySet<string>): string | null {
  const days = daysOfMonth(month).filter((d) => !isOffDay(d, companyHolidays));
  return days[n - 1] ?? null;
}

/** 勤務表の締日のお知らせ（ページの getAnnouncement の 1。L19425-19598） */
export function closingNotice(today: string, companyHolidays: ReadonlySet<string>): TimsNotice | null {
  const month = today.slice(0, 7);
  const days = daysOfMonth(month).filter((d) => !isOffDay(d, companyHolidays));
  let target: string | null = null;
  if (days[days.length - 1] === today) target = shiftMonth(month, 1);
  else if (days[0] === today || days[1] === today) target = month;
  if (!target) return null;
  const first = businessDay(target, 1, companyHolidays);
  const second = businessDay(target, 2, companyHolidays);
  if (!first || !second) return null;
  const md = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日(${dowOf(d)})`;
  return { kind: '勤務表締日', date: today, text: `勤務表申請：${md(first)}、勤務表承認：${md(second)}です。` };
}

// ---------------------------------------------------------------- 休暇の残り

export type LeaveGrant = { expire: string; grantDays: number; grantHours: number };
export type LeaveUse = { date: string; kind: string; minutes: number };

/**
 * 休暇の付与・使用・期限切れ（ページの leaveMan3 L21210-21562）。
 * 使った日を、付与の行に期限の早い順に当てる。時間単位は時間（1 日 = 8 時間）で数える
 */
export function leaveTally(
  baseDate: string,
  grants: readonly LeaveGrant[],
  attendanceUses: readonly LeaveUse[],
  applies: readonly WorkApply[],
  applyRange: { from: string; to: string },
) {
  const lv = grants.map((g) => ({ ...g, useDays: 0, useHours: 0, remainDays: g.grantDays, remainHours: g.grantHours, expireDays: 0, expireHours: 0 }));
  let last = '';
  const spend = (date: string, nDay: number, nMinutes: number) => {
    last = date;
    let useHours = nMinutes / 60;
    for (let i = 0; i < lv.length; i++) {
      const g = lv[i];
      if (!(g.remainDays > 0 || g.remainHours > 0)) continue;
      if (date > g.expire) {
        g.expireDays = g.remainDays;
        g.expireHours = g.remainHours;
        g.remainDays = 0;
        g.remainHours = 0;
        continue;
      }
      if (nDay > 0) {
        if (g.remainDays > 0) {
          g.useDays += 1;
          g.remainDays -= 1;
          break;
        }
        if (i + 1 < lv.length) {
          lv[i + 1].remainHours = g.remainHours;
          g.useHours += g.remainHours;
          lv[i + 1].useHours -= g.remainHours;
        }
        g.remainHours = 0;
      } else if (nMinutes) {
        if (g.remainHours >= useHours) {
          g.remainHours -= useHours;
          g.useHours += useHours;
          break;
        }
        if (g.remainDays > 0) {
          g.remainDays -= 1;
          g.remainHours += 8 - useHours;
          g.useHours += useHours;
          break;
        }
        const can = g.remainHours;
        g.useHours += can;
        g.remainHours = 0;
        useHours -= can;
      }
    }
  };
  for (const u of attendanceUses) {
    if (u.kind.includes('時間単位')) spend(u.date, 0, u.minutes);
    else spend(u.date, 1, 0);
  }
  for (const a of applies) {
    const from = a.from < applyRange.from ? applyRange.from : a.from;
    let to = a.to ?? from;
    if (to > applyRange.to) to = applyRange.to;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (a.kind.includes('時間単位')) spend(d, 0, a.tmTo - a.tmFrom);
      else spend(d, 1, 0);
    }
  }
  if (baseDate > last) spend(baseDate, 0, 0);
  const sum = (key: 'grantDays' | 'grantHours' | 'useDays' | 'useHours' | 'expireDays' | 'expireHours') => lv.reduce((s, g) => s + g[key], 0);
  const grantDays = sum('grantDays');
  const grantHours = sum('grantHours');
  const useDays = sum('useDays');
  const useHours = sum('useHours');
  const expireDays = sum('expireDays');
  const expireHours = sum('expireHours');
  // 残り（ページの calcRemain）: 時間が負なら日を崩す
  let days = grantDays - useDays - expireDays;
  let hours = grantHours - useHours - expireHours;
  if (hours < 0) {
    const pick = Math.floor(Math.abs(hours) / 8) + 1;
    days -= pick;
    hours += pick * 8;
    if (hours === 8) {
      hours = 0;
      days++;
    }
  }
  return {
    grantDays,
    grantHours,
    useDays,
    useHours,
    expireDays,
    expireHours,
    remainingDays: days,
    remainingMinutes: Math.round(hours * 60),
    usedHours: useHours,
    details: lv.map((g) => ({ expire: g.expire, days: g.remainDays, hours: g.remainHours })),
  };
}

/**
 * 休暇を数える期間（ページの setDates）。承認済の勤務表の最後の月（なければ利用開始の前の月）までは勤務表で、そのあとは申請で数える。
 * 基準日の年度と違う年度なら、勤務表は見ずに申請だけを年度全体で見る
 */
export function leaveRanges(baseDate: string, lastApprovedMonth: string | null, useStartDate: string | null) {
  const lastMonth = lastApprovedMonth ?? (useStartDate ? addMonths(`${useStartDate.slice(0, 7)}-01`, -1).slice(0, 7) : baseDate.slice(0, 7));
  const fy = fiscalYearOf(baseDate);
  const lastFy = fiscalYearOf(`${lastMonth}-01`);
  if (fy !== lastFy) return { use: null, apply: { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }, fiscalYear: fy };
  const useEnd = monthEnd(lastMonth);
  return { use: { from: `${lastFy}-04-01`, to: useEnd }, apply: { from: addDays(useEnd, 1), to: `${lastFy + 1}-03-31` }, fiscalYear: fy };
}
