// 最近使った件名（src/rooms/recentTitles.ts）: いまの人の分だけ、新しい順に覚え、ログアウトで消す。
import { forgetRecentTitles, recentTitles, rememberTitle, withTitle } from '../rooms/recentTitles';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

describe('最近使った件名', () => {
  beforeEach(() => forgetRecentTitles());

  test('新しい順に、同じ件名は 1 つにまとめ、5 件まで。前後の空白は取り、空の件名は足さない', () => {
    expect(withTitle([], ' 定例MTG ')).toEqual(['定例MTG']);
    expect(withTitle(['1on1', '定例MTG'], '定例MTG')).toEqual(['定例MTG', '1on1']);
    expect(withTitle(['a', 'b', 'c', 'd', 'e'], 'f')).toEqual(['f', 'a', 'b', 'c', 'd']);
    expect(withTitle(['a'], '  ')).toEqual(['a']);
  });

  test('覚えた人の分だけ返す（別の人には出さない。別の人が覚えると、前の人の分は消える）', async () => {
    await rememberTitle('yamada', '定例MTG');
    await rememberTitle('yamada', '1on1');
    expect(await recentTitles('yamada')).toEqual(['1on1', '定例MTG']);
    expect(await recentTitles('sato')).toEqual([]);
    await rememberTitle('sato', '来客打合せ');
    expect(await recentTitles('sato')).toEqual(['来客打合せ']);
    expect(await recentTitles('yamada')).toEqual([]);
  });

  test('ログアウトで消す', async () => {
    await rememberTitle('yamada', '定例MTG');
    await forgetRecentTitles();
    expect(await recentTitles('yamada')).toEqual([]);
  });
});
