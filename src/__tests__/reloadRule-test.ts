// 画面に戻ったときに読み直すかの決まり（src/components/ui/useServerData.ts の needsReload）。
// 詳細を見て戻るだけでは読み直さず、この端末で書いたあと・時間がたったあと・前の読み込みが失敗したあとは読み直す。
import { FRESH_MS, needsReload } from '../components/ui/useServerData';

jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('../session/relogin', () => ({ withLogin: jest.fn() }));
jest.mock('../session/SessionContext', () => ({ useSession: jest.fn() }));

const NOW = 1_800_000_000_000;

describe('戻ってきたときに読み直すか', () => {
  it('読んだばかりで、そのあと何も書いていなければ、読み直さない', () => {
    expect(needsReload({ at: NOW - 5_000, writes: 3 }, null, 3, NOW)).toBe(false);
    expect(needsReload({ at: NOW - (FRESH_MS - 1), writes: 3 }, null, 3, NOW)).toBe(false);
  });

  it('読んだあとで、この端末から書いていれば（登録・申請・取消 …）、すぐでも読み直す', () => {
    expect(needsReload({ at: NOW - 1_000, writes: 3 }, null, 4, NOW)).toBe(true);
  });

  it('読んでから時間がたっていれば読み直す（ほかの人の申請・予約が入っているかもしれない）', () => {
    expect(needsReload({ at: NOW - FRESH_MS, writes: 3 }, null, 3, NOW)).toBe(true);
    expect(needsReload({ at: NOW - 10 * FRESH_MS, writes: 3 }, null, 3, NOW)).toBe(true);
  });

  it('まだ読めていない・前の読み込みが失敗したあとは読み直す', () => {
    expect(needsReload(null, null, 0, NOW)).toBe(true);
  });

  it('いま読んでいる途中なら重ねて読まない。ただし、読み始めたあとで書いていれば読み直す', () => {
    expect(needsReload(null, 3, 3, NOW)).toBe(false);
    expect(needsReload({ at: NOW - 10 * FRESH_MS, writes: 2 }, 3, 3, NOW)).toBe(false);
    expect(needsReload(null, 3, 4, NOW)).toBe(true);
  });

  it('端末の時計が戻っていたら（読んだ時刻のほうが先）、読み直す', () => {
    expect(needsReload({ at: NOW + 60_000, writes: 3 }, null, 3, NOW)).toBe(true);
  });
});
