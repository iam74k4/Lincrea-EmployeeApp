// 暦の計算（日付は 'YYYY-MM-DD'、月は 'YYYY-MM'）。どの層からも使う、純粋な計算だけ。日付の文字どうしの計算で、時間帯は関わらない
// （端末の Date は曜日や月末を数えるのにだけ使う。今日といまの時刻は core/clock の todayString・japanTime で、日本の時刻）。
// ページ（EZCraft）が書く形 'YYYY/MM/DD' との行き来もここに置く。

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const two = (n: number) => String(n).padStart(2, '0');

export function dateOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function dayString(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function addDays(day: string, n: number): string {
  const d = dateOf(day);
  d.setDate(d.getDate() + n);
  return dayString(d);
}

/** 月を足す（ページの addMonth と同じく、月末を越えたら翌月に溢れさせず月末にそろえる） */
export function addMonths(day: string, n: number): string {
  const d = dateOf(day);
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  target.setDate(Math.min(d.getDate(), daysInMonth(dayString(target).slice(0, 7))));
  return dayString(target);
}

/** from から to までの毎日（to が前なら from だけ） */
export function daysOfRange(from: string, to: string): string[] {
  const out = [from];
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** その月の日数（'2026-02' → 28） */
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/** 'YYYY-MM' の月の日（1日〜末日） */
export function daysOfMonth(month: string): string[] {
  return Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${two(i + 1)}`);
}

export function monthEnd(month: string): string {
  return `${month}-${two(daysInMonth(month))}`;
}

export function shiftMonth(month: string, n: number): string {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

/** 'YYYY-MM-DD' → 'YYYY/MM/DD'（ページが SQL と書き込みに使う形）。空は空 */
export function slash(day: string): string {
  return day.replace(/-/g, '/');
}

/** 'YYYY/MM/DD' → 'YYYY-MM-DD' */
export function dashed(day: string): string {
  return day.replace(/\//g, '-');
}

export function dowOf(day: string): string {
  return DOW[dateOf(day).getDay()];
}

export function isSunday(day: string): boolean {
  return dateOf(day).getDay() === 0;
}

/** 年度（4 月始まり）の年 */
export function fiscalYearOf(day: string): number {
  const [y, m] = day.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}
