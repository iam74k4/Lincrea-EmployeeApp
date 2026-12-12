// 日本の時刻（src/core/clock.ts）: アプリの「今日」「いまの時刻」と、サーバーへ書く日時は、端末の時間帯によらず日本の時刻。
// CI は UTC で動く。ここでは日本の日付が変わる前後（UTC の 15 時）を使って、端末の暦に引きずられないことを確かめる。
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

import { planReminders } from '../attendance/attendanceSchedule';
import { japanInstant, japanInstantOn, japanTime, todayString } from '../core/clock';
import { nowStamp } from '../server/ezcraft/tims/common';
import { calendarDateOf } from '../server/ezcraft/values';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// 日本の 2026-12-15（火）0:30:05 は、UTC では 12/14（月）15:30:05
const AFTER_MIDNIGHT = new Date(Date.UTC(2026, 11, 14, 15, 30, 5));

describe('日本の時刻', () => {
  test('今日・時刻・0 時からの分は、日本の時刻', () => {
    expect(japanTime(AFTER_MIDNIGHT)).toEqual({ date: '2026-12-15', time: '00:30:05', minutes: 30 });
    expect(todayString(AFTER_MIDNIGHT)).toBe('2026-12-15');
    expect(todayString(new Date(Date.UTC(2026, 11, 14, 14, 59, 59)))).toBe('2026-12-14');
  });

  test('日本の時刻のその時を作る（日・時が範囲を超えたら繰り上げる）', () => {
    expect(japanInstant(2026, 12, 15, 0, 30, 5).getTime()).toBe(AFTER_MIDNIGHT.getTime());
    expect(japanInstantOn('2026-12-15', 30).getTime()).toBe(japanInstant(2026, 12, 15, 0, 30).getTime());
    expect(japanInstant(2026, 12, 32).getTime()).toBe(japanInstant(2027, 1, 1).getTime());
    expect(japanInstantOn('2026-12-31', 24 * 60).getTime()).toBe(japanInstant(2027, 1, 1).getTime());
  });

  test('勤怠・申請に書く日時（ページの Sys.today と Sys.now）も日本の時刻', () => {
    expect(nowStamp(AFTER_MIDNIGHT)).toEqual({ date: '2026/12/15', time: '00:30', compact: '20261215003005' });
  });

  test('サーバーが UTC の時刻で返した日付を、日本の暦の日に戻す', () => {
    expect(calendarDateOf('2026-12-14T15:00:00.000Z')).toBe('2026-12-15');
    expect(calendarDateOf('2026-12-15T00:00:00+09:00')).toBe('2026-12-15');
  });

  test('勤怠登録の通知は、日本の水曜 12:00（日本の水曜の 0:30 は、UTC ではまだ火曜）', () => {
    // 11 月の勤務日がすべて未登録
    const now = japanInstant(2026, 11, 18, 0, 30); // 水曜
    const [first] = planReminders(now, { '2026-11': 'u'.repeat(30) });
    expect(first.date).toBe('2026-11-18');
    expect(first.at.getTime()).toBe(japanInstant(2026, 11, 18, 12).getTime());
  });
});

test('端末の時間帯の時刻（getHours など）を読むのは、開発中のログの時刻（clockOf）だけ', () => {
  const src = join(__dirname, '..');
  const files = (readdirSync(src, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('__tests__'))
    .map((f) => relative(src, join(src, f)));
  expect(files).toContain(join('components', 'ui', 'pickers.tsx')); // 調べる先が空でないこと
  const offenders = files.filter((f) => f !== join('core', 'clock.ts') && /\.get(Hours|Minutes|Seconds|TimezoneOffset)\(/.test(readFileSync(join(src, f), 'utf8')));
  expect(offenders).toEqual([]);
});
