// 時間割の寸法と、指の位置から会議室の列・時刻を出す計算（src/screens/rooms/gridGeometry.ts）。
import { DEMO_ROOM_RULES } from '../demo/demoRooms';
import { spanAt } from '../rooms/roomRules';
import { blockBox, gridHeight, HOUR, PAD, pointAt, PX, yOf } from '../screens/rooms/gridGeometry';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const rules = DEMO_ROOM_RULES; // 9:00〜21:00、15 分刻み

describe('時間割の寸法', () => {
  test('時刻の縦の位置: 始まりは上の余白の所、1 時間ごとに HOUR 下がる', () => {
    expect(yOf(9 * 60, rules)).toBe(PAD);
    expect(yOf(10 * 60, rules)).toBe(PAD + HOUR);
    expect(gridHeight(rules)).toBe(PAD * 2 + 12 * HOUR);
  });

  test('予約の箱は、予約できる時間の外にかかる分を切る（はみ出さない）。すべて外なら出さない', () => {
    expect(blockBox({ start: 10 * 60, end: 11 * 60 }, rules)).toEqual({ top: PAD + HOUR, height: HOUR });
    expect(blockBox({ start: 8 * 60, end: 9 * 60 + 30 }, rules)).toEqual({ top: PAD, height: 30 * PX });
    expect(blockBox({ start: 20 * 60, end: 24 * 60 }, rules)).toEqual({ top: yOf(20 * 60, rules), height: HOUR });
    expect(blockBox({ start: 7 * 60, end: 8 * 60 }, rules)).toBeNull();
    expect(blockBox({ start: 21 * 60, end: 22 * 60 }, rules)).toBeNull();
  });
});

describe('指の位置 → 会議室の列と時刻', () => {
  const columnWidth = 90;

  test('列は、地の左からの位置を列の幅で割った番号。時刻は、上の余白を除いた高さから', () => {
    expect(pointAt(10, yOf(9 * 60, rules), columnWidth, rules)).toEqual({ column: 0, minute: 9 * 60 });
    expect(pointAt(columnWidth * 2 + 5, yOf(13 * 60 + 20, rules), columnWidth, rules)).toEqual({ column: 2, minute: 13 * 60 + 20 });
    expect(pointAt(columnWidth - 0.5, PAD + HOUR / 2, columnWidth, rules).column).toBe(0);
    expect(pointAt(columnWidth, PAD + HOUR / 2, columnWidth, rules).column).toBe(1);
  });

  test('長押しした所から、選ぶ時間が決まる（刻みに切り下げた所から 1 時間。予約の上は選ばない）', () => {
    const list = [{ start: 10 * 60, end: 11 * 60 }].map((s) => ({ ...s, id: 'x', roomId: 'a', date: '2026-12-14' }));
    const at = pointAt(columnWidth + 20, yOf(9 * 60 + 10, rules), columnWidth, rules);
    expect(at.column).toBe(1);
    // 9:10 → 9:00 から、次の予約の 10:00 まで
    expect(spanAt(at.minute, list as never, rules, null)).toEqual({ start: 9 * 60, end: 10 * 60 });
    // 予約の上（10:30）は選ばない
    expect(spanAt(pointAt(20, yOf(10 * 60 + 30, rules), columnWidth, rules).minute, list as never, rules, null)).toBeNull();
  });
});
