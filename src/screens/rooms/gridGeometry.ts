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

/** 枠を横に動かすとき、隣の列に替わるには、指がその列にどれだけ入っていなければならないか（縦に動かすつもりの指のぶれで、会議室が替わらないように） */
export const COLUMN_HYSTERESIS = 12;

/**
 * 枠を動かしている指の位置（地の左からの x）→ 枠を置く列。いまの列 current から替わるのは、指が新しい列に COLUMN_HYSTERESIS 以上入ったときだけ
 * （まだ入りきっていなければ、その手前の列。速く動かして列を飛ばしても、通り過ぎた列には置く）。地の左右の外は、端の列
 */
export function columnAt(x: number, current: number, columnWidth: number, count: number): number {
  const raw = Math.min(Math.max(Math.floor(x / columnWidth), 0), count - 1);
  if (raw > current) return x - raw * columnWidth >= COLUMN_HYSTERESIS ? raw : raw - 1;
  if (raw < current) return (raw + 1) * columnWidth - x >= COLUMN_HYSTERESIS ? raw : raw + 1;
  return current;
}

/** 枠を動かしている指が、見えている時間割の左右の端からこの幅に入ると、横に送る */
export const EDGE_ZONE = 36;
/** 横に送る 1 コマ（1/60 秒）の幅: 端に入ったばかりのときと、端いっぱいのとき */
const EDGE_SPEED = { min: 2, max: 8 };

/**
 * 枠を動かしている指の位置（見えている時間割の左からの x。幅 viewWidth）→ 横に 1 コマで送る幅（左はマイナス。送らないときは 0）。
 * 端に近いほど速い。offset は、いまの横の位置、max は送れる上限（会議室が見えている幅に収まるときは 0）
 */
export function edgeScroll(x: number, viewWidth: number, offset: number, max: number): number {
  const speed = (depth: number) => Math.round(EDGE_SPEED.min + (EDGE_SPEED.max - EDGE_SPEED.min) * Math.min(Math.max(depth, 0), 1));
  if (x < EDGE_ZONE && offset > 0) return -Math.min(offset, speed((EDGE_ZONE - x) / EDGE_ZONE));
  if (x > viewWidth - EDGE_ZONE && offset < max) return Math.min(max - offset, speed((x - (viewWidth - EDGE_ZONE)) / EDGE_ZONE));
  return 0;
}
