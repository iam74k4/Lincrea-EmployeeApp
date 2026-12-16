// 健康診断の決まり（今のページと同じ）: 期間 ID・選択肢の名前・できること・確かめ・知らせのメールの文。
import type { AgencyKind, Checkup, CourseCode } from '../models/health';

export const COURSES: readonly { value: Exclude<CourseCode, ''>; label: string }[] = [
  { value: 'A', label: 'Ａ健診（基本健診）' },
  { value: 'B', label: 'Ｂ健診（生活習慣病予防健診）' },
  { value: 'C', label: 'Ｃ健診（人間ドック）' },
];

/** メールに書く健診種別の名前（ページの選択肢の文字のまま。かっこの形も同じ） */
const COURSE_MAIL: Record<Exclude<CourseCode, ''>, string> = {
  A: 'Ａ健診(基本健診）',
  B: 'Ｂ健診(生活習慣病予防健診）',
  C: 'Ｃ健診(人間ドック）',
};

export const AGENCIES: readonly { value: Exclude<AgencyKind, ''>; label: string }[] = [
  { value: '1', label: '東中野保健センター' },
  { value: '2', label: '西新橋保健センター' },
  { value: '3', label: 'その他健診機関' },
];

/** 直営の健診センターなら、その名前（健診機関名は決まる）。その他なら null */
export function fixedAgencyName(kind: AgencyKind): string | null {
  return kind === '1' ? '東中野保健センター' : kind === '2' ? '西新橋保健センター' : null;
}

/**
 * 期間 ID（ページの MC_Common.getTerm_id(3, 日付)）: 年度の初めの年の下 2 桁と、上期 1・下期 2 をつないだもの。
 * 年度は 4 月から（組織の設定 fiscalStartMon がなく、EZCraft の決まりの 4 月）。例: 2026-12-09 → '262'
 */
export function termIdOf(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const fiscal = month >= 4 ? year : year - 1;
  const half = month >= 4 && month <= 9 ? 1 : 2;
  return `${String(fiscal).slice(-2)}${half}`;
}

/** 受診済みで、予約を変えられない（ページの判定のまま。精算済・提出済の値も見る） */
export function reservationLocked(c: Checkup): boolean {
  return c.checkedUp || c.adjusted === '2' || c.adjusted === '3' || c.reported === '2';
}

/** 受診の登録の画面で、できること */
export function resultActions(c: Checkup): { save: boolean; cancel: boolean; locked: boolean } {
  if (!c.reserved) return { save: false, cancel: false, locked: true };
  if (!c.checkedUp) return { save: true, cancel: false, locked: false };
  if (c.reported === '1') return { save: false, cancel: false, locked: true };
  return { save: true, cancel: true, locked: false };
}

/** 配偶者の受診の登録の画面で、できること */
export function spouseActions(c: Checkup): { save: boolean; cancel: boolean; locked: boolean } {
  if (!c.spouse.registered) return { save: true, cancel: false, locked: false };
  if (c.spouse.adjusted === '2') return { save: false, cancel: false, locked: true };
  return { save: true, cancel: true, locked: false };
}

/** 健診の年度の中の日か（ページの chkDate1。年度の行の start_date〜end_date） */
export function withinPeriod(date: string, period: { start: string; end: string } | null): boolean {
  return period !== null && date >= period.start && date <= period.end;
}

/** メールの日付（yyyy年m月d日） */
export function mailDate(date: string): string {
  if (!date) return '';
  return `${Number(date.slice(0, 4))}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

export type MailLine = { dept: string; person: string; course: CourseCode; date: string; agency: string };

// あいさつのあとは空行 1 つ（ページの本文の組み立て: 'お知らせです。' + '\n\n'）
const HEAD = 'L-Health Care からのお知らせです。\n\n';
const FOOT = '※当メールはシステムから自動的に送信されたメールです。\n  当メールに対する返信は行わないで下さい。\n';

function block(title: string, line: MailLine, dateLabel: '健診予定日' | '健診日　　'): string {
  return (
    `●${title}\n` +
    `　　所属部門　：${line.dept}\n` +
    `　　受診者　　：${line.person}\n` +
    `　　健診種別　：${line.course ? COURSE_MAIL[line.course] : ''}\n` +
    `　　${dateLabel}：${mailDate(line.date)}\n` +
    `　　健診機関名：${line.agency}\n\n\n`
  );
}

export type HealthMail = { subject: string; text: string };

/** 知らせのメールの件名と本文（ページの makeMailSentence のまま） */
export function healthMail(
  kind: 'reserve' | 'reserveUpdate' | 'reserveCancel' | 'result' | 'resultUpdate' | 'resultCancel',
  line: MailLine,
  before?: MailLine,
): HealthMail {
  switch (kind) {
    case 'reserve':
      return {
        subject: '【健診】健康診断予約登録のお知らせ',
        text:
          HEAD +
          '「健康診断予約」が登録されました。\n\n\n' +
          block('予約内容', line, '健診予定日') +
          '※当メールはシステムから自動的に送信されたメールです。当メールに対する返信は行わないで下さい。\n',
      };
    case 'reserveUpdate':
      return {
        subject: '【健診】健康診断予約更新のお知らせ',
        text: HEAD + '「健康診断予約」が更新されました。\n\n\n' + block('予約内容（更新前）', before ?? line, '健診予定日') + block('予約内容（更新後）', line, '健診予定日') + FOOT,
      };
    case 'reserveCancel':
      return { subject: '【健診】健康診断予約取消のお知らせ', text: HEAD + '「健康診断予約」が取消されました。\n\n\n' + block('取消内容', line, '健診予定日') + FOOT };
    case 'result':
      return { subject: '【健診】健康診断受診完了のお知らせ', text: HEAD + '「健康診断受診」が登録されました。\n\n\n' + block('受診内容', line, '健診日　　') + FOOT };
    case 'resultUpdate':
      return {
        subject: '【健診】健康診断受診更新のお知らせ',
        text: HEAD + '「健康診断受診」が更新されました。\n\n\n' + block('受診内容（更新前）', before ?? line, '健診日　　') + block('受診内容（更新後）', line, '健診日　　') + FOOT,
      };
    case 'resultCancel':
      return { subject: '【健診】健康診断受診取消のお知らせ', text: HEAD + '「健康診断受診」が取消されました。\n\n\n' + block('取消内容', line, '健診日　　') + FOOT };
  }
}
