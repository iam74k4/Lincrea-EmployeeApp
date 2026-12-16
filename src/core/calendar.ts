// 暦の計算（日付は 'YYYY-MM-DD'、月は 'YYYY-MM'）。どの層からも使う、純粋な計算だけ。日付の文字どうしの計算で、時間帯は関わらない
// （端末の Date は曜日や月末を数えるのにだけ使う。今日といまの時刻は core/clock の todayString・japanTime で、日本の時刻）。
// ページ（EZCraft）が書く形 'YYYY/MM/DD' との行き来、画面に出す日付の書き方、日本の祝日もここに置く。

/** 曜日の字（0: 日曜 … 6: 土曜。Date の getDay と同じ並び） */
export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;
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
  return WEEKDAYS[dateOf(day).getDay()];
}

/** 'YYYY-MM-DD' を「2026/12/09(水)」にする（画面に出す日付）。空は空 */
export function dateLabel(day: string): string {
  if (!day) return '';
  return `${slash(day)}(${dowOf(day)})`;
}

export function isSunday(day: string): boolean {
  return dateOf(day).getDay() === 0;
}

/** 年度（4 月始まり）の年 */
export function fiscalYearOf(day: string): number {
  const [y, m] = day.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}

// ---- 日本の祝日（勤怠の休日・会議室を見る日・金券の土日祝日の判定に使う。会社の休日は、勤怠が s_holiday の表で別に見る） ----

/** その月の n 回目の月曜日（ハッピーマンデー） */
function nthMonday(year: number, month: number, n: number): number {
  const first = new Date(year, month - 1, 1).getDay();
  return 1 + ((8 - first) % 7) + (n - 1) * 7;
}

/** 春分の日・秋分の日（1980〜2099 年に使える、よく知られた式） */
function equinox(year: number, base: number): number {
  return Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

/** その年の、法律で決まっている祝日（振替休日・国民の休日の前。'M-D' の集まり） */
function fixedHolidays(year: number): Set<string> {
  const days: [number, number][] = [
    [1, 1],
    [1, nthMonday(year, 1, 2)], // 成人の日
    [2, 11],
    [2, 23], // 天皇誕生日
    [3, equinox(year, 20.8431)], // 春分の日
    [4, 29],
    [5, 3],
    [5, 4],
    [5, 5],
    [7, nthMonday(year, 7, 3)], // 海の日
    [8, 11], // 山の日
    [9, nthMonday(year, 9, 3)], // 敬老の日
    [9, equinox(year, 23.2488)], // 秋分の日
    [10, nthMonday(year, 10, 2)], // スポーツの日
    [11, 3],
    [11, 23],
  ];
  return new Set(days.map(([m, d]) => `${m}-${d}`));
}

const holidayCache = new Map<number, Set<string>>();

/** その年の祝日・振替休日・国民の休日（'M-D' の集まり） */
function holidaysOf(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const base = fixedHolidays(year);
  const key = (d: Date) => `${d.getMonth() + 1}-${d.getDate()}`;
  const all = new Set(base);
  for (const k of base) {
    const [m, d] = k.split('-').map(Number);
    const day = new Date(year, m - 1, d);
    // 振替休日: 日曜の祝日のあと、祝日でない最初の日
    if (day.getDay() === 0) {
      const next = new Date(year, m - 1, d + 1);
      while (base.has(key(next))) next.setDate(next.getDate() + 1);
      if (next.getFullYear() === year) all.add(key(next));
    }
    // 国民の休日: 祝日にはさまれた平日（9 月の敬老の日と秋分の日のあいだなど）
    const after = new Date(year, m - 1, d + 2);
    const between = new Date(year, m - 1, d + 1);
    if (base.has(key(after)) && !base.has(key(between)) && between.getDay() !== 0) all.add(key(between));
  }
  holidayCache.set(year, all);
  return all;
}

/** 'YYYY-MM-DD' が日本の祝日・振替休日・国民の休日か */
export function isNationalHoliday(day: string): boolean {
  const [y, m, d] = day.split('-').map(Number);
  return holidaysOf(y).has(`${m}-${d}`);
}
