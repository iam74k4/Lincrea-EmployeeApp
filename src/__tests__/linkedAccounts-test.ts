// ほかのサービスのサインインの始末（src/session/linkedAccounts.ts）: 端末のクッキーは、各サービスのサインアウトのあとに 1 回だけ消す
import { clearCookies } from '../platform/cookies';
import { accountsSettled, linkAccounts, prepareAccounts, signOutAccounts, type LinkedAccount } from '../session/linkedAccounts';

jest.mock('../platform/cookies', () => ({ clearCookies: jest.fn(async () => true) }));
const mockedClear = clearCookies as jest.MockedFunction<typeof clearCookies>;

/** 呼ばれた順の記録 */
let log: string[] = [];

/** 見本のサービス。signOut は release を呼ぶまで終わらない（済むまでクッキーを消さないことを見る） */
function service(name: string, needsClear = false) {
  let release = () => {};
  const account: LinkedAccount = {
    beforeLogin: async (username) => {
      log.push(`${name}.beforeLogin ${username}`);
      return needsClear;
    },
    signOut: (byUser) => {
      log.push(`${name}.signOut ${byUser}`); // すぐに片付ける（最初の await より前）
      return new Promise<void>((resolve) => {
        release = () => {
          log.push(`${name}.signedOut`);
          resolve();
        };
      });
    },
    cookiesCleared: async () => {
      log.push(`${name}.cookiesCleared`);
    },
  };
  return { account, release: () => release() };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

beforeEach(async () => {
  await accountsSettled();
  log = [];
  mockedClear.mockReset();
  mockedClear.mockImplementation(async () => {
    log.push('clearCookies');
    return true;
  });
});

test('使う人のログアウト: 各サービスをすぐに片付け、サインアウトが全部済んでから、クッキーを 1 回だけ消して知らせる', async () => {
  const rooms = service('rooms');
  const vouchers = service('vouchers');
  linkAccounts([rooms.account, vouchers.account]);
  signOutAccounts(true);
  expect(log).toEqual(['rooms.signOut true', 'vouchers.signOut true']);
  rooms.release();
  await settle();
  expect(mockedClear).not.toHaveBeenCalled(); // 金券のサインアウトがまだ
  vouchers.release();
  await accountsSettled();
  expect(log).toEqual([
    'rooms.signOut true',
    'vouchers.signOut true',
    'rooms.signedOut',
    'vouchers.signedOut',
    'clearCookies',
    'rooms.cookiesCleared',
    'vouchers.cookiesCleared',
  ]);
});

test('ログインが切れて戻るとき（使う人のログアウトでない）は、片付けるだけで、クッキーは消さない', async () => {
  const rooms = service('rooms');
  linkAccounts([rooms.account]);
  signOutAccounts(false);
  rooms.release();
  await accountsSettled();
  expect(mockedClear).not.toHaveBeenCalled();
  expect(log).toEqual(['rooms.signOut false', 'rooms.signedOut']);
});

test('クッキーを消せなければ、サービスには知らせない（サービスは、次に読む前にサインアウトし直す）', async () => {
  mockedClear.mockResolvedValue(false);
  const rooms = service('rooms');
  linkAccounts([rooms.account]);
  signOutAccounts(true);
  rooms.release();
  await accountsSettled();
  expect(mockedClear).toHaveBeenCalledTimes(1);
  expect(log).not.toContain('rooms.cookiesCleared');
});

test('サービスのサインアウトが失敗しても、クッキーは消す', async () => {
  linkAccounts([
    {
      beforeLogin: async () => false,
      signOut: async () => {
        throw new Error('つながらない');
      },
      cookiesCleared: async () => {},
    },
  ]);
  signOutAccounts(true);
  await accountsSettled();
  expect(mockedClear).toHaveBeenCalledTimes(1);
});

test('ログインの前: 前のログアウトの始末を待ってから確かめ、どれかが頼めばクッキーを 1 回だけ消す', async () => {
  const rooms = service('rooms', false);
  const vouchers = service('vouchers', true);
  linkAccounts([rooms.account, vouchers.account]);
  signOutAccounts(false);
  const preparing = prepareAccounts('taro');
  await settle();
  expect(log).toEqual(['rooms.signOut false', 'vouchers.signOut false']); // まだ確かめない
  rooms.release();
  vouchers.release();
  await preparing;
  expect(log.slice(4)).toEqual(['rooms.beforeLogin taro', 'vouchers.beforeLogin taro', 'clearCookies', 'rooms.cookiesCleared', 'vouchers.cookiesCleared']);
});

test('ログインの前: どれも頼まなければ、クッキーは消さない（同じ人の SSO の印を残す）', async () => {
  linkAccounts([service('rooms').account, service('vouchers').account]);
  await prepareAccounts('taro');
  expect(mockedClear).not.toHaveBeenCalled();
});
