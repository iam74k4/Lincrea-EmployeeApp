// 時間割（DayGrid）の寸法と、位置と時刻の行き来の計算。描く部品から切り離して、テストで確かめる。
import type { RoomRules } from '../../models/rooms';

/** 1 時間の高さ */
export const HOUR = 56;
/** 1 分の高さ */
export const PX = HOUR / 60;
/** 上下の余白（いちばん上・下の時刻の字が切れないように） */
export const PAD = 10;

/** 時刻（分）の縦の位置 */
export function yOf(t: number, rules: RoomRules): number {
  return PAD + (t - rules.open) * PX;
}

/** 時間割の高さ（予約できる時間の始まりから終わりまで） */
export function gridHeight(rules: RoomRules): number {
  return PAD * 2 + (rules.close - rules.open) * PX;
}

/**
 * 時間割の地の中の指の位置（地の左上から）→ 列の番号と時刻（分。刻みには丸めない）。
 * x・y は、指の下の部品ではなく地から測ったもの（予約の箱の上で押すと、箱から測った位置になるので、箱は指を受けない）
 */
export function pointAt(x: number, y: number, columnWidth: number, rules: RoomRules): { column: number; minute: number } {
  return { column: Math.floor(x / columnWidth), minute: rules.open + (y - PAD) / PX };
}

/** 予約の箱の上と高さ。予約できる時間の外にかかる分は切る（時間割からはみ出さない）。すべて外なら null */
export function blockBox(span: { start: number; end: number }, rules: RoomRules): { top: number; height: number } | null {
  const start = Math.max(span.start, rules.open);
  const end = Math.min(span.end, rules.close);
  if (end <= start) return null;
  return { top: yOf(start, rules), height: (end - start) * PX };
}
