// 内部の口の返事の値（行の1つの欄）を、アプリの型に直す小さな道具。返事の生の形を知るのは server/ezcraft/ の中だけ。
import { japanTime } from '../../core/clock';

/**
 * サーバーの日付を 'YYYY-MM-DD' にする（読めなければ null）。
 * '2026-01-01' '2026/1/1' は、そのまま日付として読む。
 * '2026-12-31T15:00:00.000Z' のように時刻と時差がついたもの（DB の日付を、サーバーが UTC の時刻にして返したもの）は、
 * 日本の暦の日に戻す（そのまま先頭の10文字を取ると、1日前になる）
 */
export function calendarDateOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    const time = Date.parse(text);
    if (Number.isNaN(time)) return null;
    return japanTime(new Date(time)).date;
  }
  const m = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 文字の欄（null・数は文字に。前後の空白は落とす） */
export function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** 真偽の欄（1・'1'・true・'true' を真。DB の型が tinyint でも bit でも文字でも同じに読む） */
export function flagOf(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') return value.trim() === '1' || value.trim().toLowerCase() === 'true';
  return false;
}

/** 数の欄（数でなければ 0。count(*) が文字で返っても読む） */
export function countOf(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
}
