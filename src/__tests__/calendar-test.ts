// 暦（src/core/calendar.ts）: 画面に出す日付の書き方と、日本の祝日
import { dateLabel, dowOf, isNationalHoliday, WEEKDAYS } from '../core/calendar';

test('dateLabel: YYYY-MM-DD を「YYYY/MM/DD(曜)」にする。空は空', () => {
  expect(dateLabel('2026-12-09')).toBe('2026/12/09(水)');
  expect(dateLabel('2027-01-03')).toBe('2027/01/03(日)');
  expect(dateLabel('')).toBe('');
});

test('曜日の字は Date の getDay と同じ並び', () => {
  expect(WEEKDAYS).toEqual(['日', '月', '火', '水', '木', '金', '土']);
  expect(dowOf('2026-12-14')).toBe('月');
});

describe('isNationalHoliday: 日本の祝日・振替休日・国民の休日', () => {
  test.each([
    ['2027-01-01', '元日'],
    ['2027-01-11', '成人の日（1 月の第 2 月曜）'],
    ['2026-03-20', '春分の日'],
    ['2026-05-06', '振替休日（5/3 が日曜）'],
    ['2026-09-22', '国民の休日（敬老の日と秋分の日のあいだ）'],
    ['2026-09-23', '秋分の日'],
    ['2026-11-23', '勤労感謝の日'],
  ])('%s は祝日（%s）', (day) => {
    expect(isNationalHoliday(day)).toBe(true);
  });

  test.each(['2026-12-14', '2026-12-29', '2027-01-04', '2026-05-07'])('%s は祝日でない', (day) => {
    expect(isNationalHoliday(day)).toBe(false);
  });
});
