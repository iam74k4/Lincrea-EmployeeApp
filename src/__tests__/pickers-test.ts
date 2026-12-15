// 選ぶ部品の、文字の直し方（src/components/ui/pickers.tsx）
import { japanInstant } from '../core/clock';
import { nowMinutes } from '../components/ui/pickers';
import { dateLabel } from '../core/calendar';

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-haptics', () => ({ selectionAsync: () => Promise.resolve() }));
// シートの中の入り直しのシート（ログインの仕組みまで読み込まない）
jest.mock('../components/ReloginSheet', () => ({ ReloginHost: () => null }));

describe('nowMinutes（終わりの時刻を空から開いたときの始めの値）', () => {
  it('いまの時刻を 5 分に丸める。23:55 で止める', () => {
    expect(nowMinutes(japanInstant(2026, 12, 9, 18, 7))).toBe(18 * 60 + 5);
    expect(nowMinutes(japanInstant(2026, 12, 9, 18, 58))).toBe(19 * 60);
    expect(nowMinutes(japanInstant(2026, 12, 9, 23, 59))).toBe(23 * 60 + 55);
  });
});

describe('dateLabel', () => {
  it('YYYY/MM/DD(曜) にする。空は空', () => {
    expect(dateLabel('2026-12-09')).toBe('2026/12/09(水)');
    expect(dateLabel('')).toBe('');
  });
});
