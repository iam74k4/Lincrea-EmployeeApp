// 時刻を「16:20:01.234」の形にする（開発中のログで、通信の前後を見比べるため）。ほかの部品に頼らない

export function clockOf(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

// ---- 日本の時刻 ----
// 会社のサーバー（EZCraft・CoCoToru）の日付と時刻は日本の時刻。端末の時間帯が日本でなくても（出張先など）、
// アプリの「今日」「いまの時刻」と、サーバーへ書く日時は、ここで日本の時刻にして決める（端末の時間帯は使わない）

/** 日本の時刻のずれ（分）。日本には夏時間がない */
const JAPAN_OFFSET = 9 * 60;

/** 日本の時刻での日（'YYYY-MM-DD'）・時刻（'HH:MM:SS'）と、0 時からの分 */
export function japanTime(now: Date = new Date()): { date: string; time: string; minutes: number } {
  const t = new Date(now.getTime() + JAPAN_OFFSET * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`,
    time: `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}`,
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

/** 日本の暦の今日（'YYYY-MM-DD'）。now を渡すと、その時の日本の日 */
export function todayString(now: Date = new Date()): string {
  return japanTime(now).date;
}

/** 日本の時刻で y 年 m 月 d 日 h 時 mi 分 s 秒の時（m は 1〜12。日・時などが範囲を超えたら繰り上げる） */
export function japanInstant(y: number, m: number, d: number, h = 0, mi = 0, s = 0): Date {
  return new Date(Date.UTC(y, m - 1, d, h, mi, s) - JAPAN_OFFSET * 60_000);
}

/** 日本の日（'YYYY-MM-DD'）の、0 時から minutes 分たった時 */
export function japanInstantOn(day: string, minutes = 0): Date {
  const [y, m, d] = day.split('-').map(Number);
  return japanInstant(y, m, d, 0, minutes);
}
