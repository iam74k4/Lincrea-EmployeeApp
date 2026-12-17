// 会議室予約の CoCoToru へのつなぎ（src/server/cocotoru/ と src/rooms/roomsSource.ts）:
// 返事をアプリの形に直す・会議室の権限・予約の登録・変更・取消の送り方・ログインが切れたら SSO の印で入り直す（1 つずつ・一度だけ）・
// チェックイン・利用確認（一覧の読み方と答えの送り方）・
// サインインが要ればシートを頼んで待つ・ログアウトを確かめる・サインインした人を確かめる・たどる先を絞る・
// 端末を別の人が使うとき（ログアウトとログインの前に端末のクッキーを消す・本人と確かめる前のサインインで読まない）。
// 中身は作り物（実際の予約・名前は使わない）。
import { fetch as expoFetch } from 'expo/fetch';

import type { Session } from '../auth/login';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { clearCookies } from '../platform/cookies';
import { CanceledError, SignInDeclinedError } from '../server/http';

import {
  accountMatch,
  CoCoToruError,
  CoCoToruShapeError,
  finishSignIn,
  getJson,
  isSignInFrame,
  isSignInPage,
  logout,
  refusalOf,
  SignInRequiredError,
  signInMessageOf,
  startSignIn,
  withLoginHint,
  WrongAccountError,
  type Me,
} from '../server/cocotoru/client';
import {
  accessOf,
  cancelRoomReservation,
  createRoomReservation,
  editableBy,
  eventInputOf,
  FALLBACK_RULES,
  forgetRoomsBase,
  reservationOf,
  reservationsOn,
  roomsOf,
  rulesOf,
  sitesOf,
  updateRoomReservation,
  type RawEvent,
} from '../server/cocotoru/rooms';
import { checkinsOf, sendCheckinAnswer, type RawCheckin } from '../server/cocotoru/checkin';
import { checkinProblem } from '../rooms/roomRules';
import { roomsSignInRequested, settleRoomsSignIn } from '../rooms/roomsSignIn';
import {
  answerCheckin,
  cancelReservation,
  confirmRoomsSignIn,
  forgetRooms,
  loadCheckins,
  loadMyReservations,
  loadRoomsBase,
  ROOMS_SIGN_IN_NEEDED,
  roomsAccount,
  startRoomsSignIn,
  suggestedRoomsUserId,
  usesSampleRooms,
} from '../rooms/roomsSource';
import { linkAccounts, prepareAccounts, signOutAccounts } from '../session/linkedAccounts';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// 端末のクッキーを消す口（テストでは、ふだんは「消せない」〔口がない〕。消せるときを試すテストだけ true にする）
jest.mock('../platform/cookies', () => ({ clearCookies: jest.fn(async () => false) }));
const mockedClear = clearCookies as jest.MockedFunction<typeof clearCookies>;

const mockedFetch = expoFetch as jest.MockedFunction<typeof expoFetch>;

const COCOTORU = 'https://cocotoru.ttksv.com';
const SSO = 'https://sso.ttksv.com';

/** 返事（URL・ステータス・本文・ヘッダー） */
function reply(url: string, status: number, body: unknown = '', headers: Record<string, string> = {}) {
  return {
    url,
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Awaited<ReturnType<typeof expoFetch>>;
}

const redirect = (url: string, to: string) => reply(url, 302, '', { location: to });

const ok = (url: string, data: unknown) => reply(url, 200, { status: 'success', data });
const expired = (url: string) => reply(url, 401, { status: 'error', error_code: 4001, error_msg: 'ログインしてください' });

/**
 * CoCoToru の入口（/login/request/）と、そこからのリダイレクト: SSO を通って、印があれば CoCoToru の画面、なければ SSO のログイン画面に着く。
 * 入口でなければ null
 */
function entrance(url: string, signedIn: boolean) {
  if (url === `${COCOTORU}/login/request/`) return redirect(url, `${SSO}/login/request/123/`);
  if (url === `${SSO}/login/request/123/`) return redirect(url, signedIn ? `${COCOTORU}/login/saml/?result=1` : '/login/login/reserved/');
  if (url === `${COCOTORU}/login/saml/?result=1`) return redirect(url, '/client/main_menu/');
  if (url === `${COCOTORU}/client/main_menu/` || url === `${SSO}/login/login/reserved/`) return reply(url, 200, '<html></html>');
  return null;
}

const MICROSOFT_LOGOUT = 'https://login.microsoftonline.com/common/oauth2/v2.0/logout';

/** 自分（ID 8、部門 5） */
const ME: Me = { id: 8, sections: [5] };
const meAs = (id: number, sections: number[] = []): Me => ({ id, sections });

const calls = () => mockedFetch.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url).replace(/\?.*$/, '')}`);

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {}); // 開発中だけの通信の記録（パスと状態）は出さない
  mockedFetch.mockReset();
  mockedFetch.mockImplementation(async (url) => reply(String(url), 200));
  await logout(); // 覚えていた自分の ID を忘れる
  forgetRoomsBase();
  await forgetRooms({ byUser: false }); // 確かめた人を忘れる
  linkAccounts([roomsAccount]); // アプリのログイン・ログアウトに合わせた始末（ふだんは app/_layout.tsx がつなぐ）
  await AsyncStorage.clear();
  mockedFetch.mockReset();
  mockedClear.mockReset();
  mockedClear.mockResolvedValue(false);
});

const event = (over: Partial<RawEvent> = {}): RawEvent => ({
  id: 101,
  resource_id: 11,
  start_datetime: '2026-12-14 10:00:00',
  end_datetime: '2026-12-14 11:30:00',
  name: '定例',
  detail: 'メモ',
  event_type_id: 1,
  event_type_name: '社内',
  user_id: 7,
  user_name: '登録 太郎',
  user_sections: [{ name: '総務' }],
  organizer: { id: 8, name: '主催 花子', has_sections: [{ name: '営業' }] },
  ...over,
});

describe('返事をアプリの形に直す', () => {
  test('拠点は並び順（sort_key）で、ID は文字にする。名前の終わりの「会議室」は省く', () => {
    expect(
      sitesOf([
        { id: 2, name: '関西会議室', sort_key: 2 },
        { id: 1, name: '品川会議室', sort_key: 1 },
        { id: 3, name: '会議室', sort_key: 3 },
        { id: 4, name: '本社', sort_key: 4 },
      ]),
    ).toEqual([
      { id: '1', name: '品川' },
      { id: '2', name: '関西' },
      { id: '3', name: '会議室' },
      { id: '4', name: '本社' },
    ]);
  });

  test('会議室は、見えないもの（permission 0）を外し、種別と権限を持たせる', () => {
    const rooms = roomsOf(
      [
        { id: 12, name: '会議室 2', permission: 2, sort_key: 2, event_types: [{ id: 1, name: '社内' }] },
        { id: 13, name: '見えない部屋', permission: 0, sort_key: 3 },
        { id: 11, name: '役員会議室', permission: 1, sort_key: 1, description: null, event_types: [] },
      ],
      '1',
    );
    expect(rooms.map((r) => [r.name, r.access])).toEqual([
      ['役員会議室', 'view'],
      ['会議室 2', 'own'],
    ]);
    expect(rooms[1]).toEqual({ id: '12', siteId: '1', name: '会議室 2', description: '', kinds: [{ id: '1', name: '社内' }], access: 'own' });
  });

  test('会議室の権限の値は、Web 版と同じ場合分けにする', () => {
    expect([0, null, 1, 2, 12, 3, 13, 4, 11, 20].map((p) => accessOf(p))).toEqual([null, null, 'view', 'own', 'own', 'section', 'section', 'all', 'all', 'all']);
  });

  test('変えられる予約か: 見るだけの会議室は不可、own は登録者か主催者が自分、section は同じ部門の人、all はすべて（Web 版と同じ）', () => {
    const own = event({ user_id: 8, organizer: { id: 9, name: '主催' } }); // 自分が代わりに登録した
    const led = event({ user_id: 7, organizer: { id: 8, name: '自分' } }); // 自分が主催者
    const other = event({ user_id: 7, user_sections: [{ id: 5, name: '総務' }], organizer: { id: 9, name: '主催', has_sections: [{ id: 6, name: '営業' }] } });
    expect(editableBy(own, ME, 'own')).toBe(true);
    expect(editableBy(led, ME, 'own')).toBe(true);
    expect(editableBy(other, ME, 'own')).toBe(false);
    expect(editableBy(other, ME, 'section')).toBe(true); // 登録者が同じ部門（5）
    expect(editableBy(other, meAs(8, [6]), 'section')).toBe(true); // 主催者が同じ部門（6）
    expect(editableBy(other, meAs(8, [1]), 'section')).toBe(false);
    expect(editableBy(other, ME, 'all')).toBe(true);
    expect(editableBy(own, ME, 'view')).toBe(false); // 見るだけの会議室は、自分の予約でも不可
    expect(editableBy(event({ id: 0, user_id: 8 }), ME, 'all')).toBe(false); // 中身が公開されていない予約
  });

  test('予約の決まりは、画面の HTML の settings から読む（値が JSON の文字でも、そのままの文字でも）', () => {
    const settings = {
      USEING_HOURS: JSON.stringify({ children: { START: { current: '08:00' }, END: { current: '22:00' }, DAY_OF_WEEK: { current: ['1', '2', '3', '4', '5', '6', '0'] } } }),
      BUSINESS_HOURS: JSON.stringify({ children: { START: { current: '09:00' }, END: { current: '17:30' }, DAY_OF_WEEK: { current: [1, 2, 3] } } }),
      SLOT_TIME: JSON.stringify({ children: { DAY_OF_WEEK: { current: [1, 2, 3, 4, 5] } } }),
      IS_DISABLE_OUT_OF_BUSINESS_HOURS: JSON.stringify({ current: false }),
      SLOT_DURATION: '00:15',
      USE_DURATION: JSON.stringify({ current: '365' }),
    };
    const page = (s: object) => `<script>\nlet settings = ${JSON.stringify(s)};\nlet other = 1;\n</script>`;
    // 曜日は、表示曜日（SLOT_TIME。Web 版はほかの曜日を出さない）と予約可能曜日の両方にあるもの
    expect(rulesOf(page(settings))).toEqual({ open: 480, close: 1320, step: 15, maxDays: 365, days: [1, 2, 3, 4, 5] });
    // 「営業時間・曜日を予約可能範囲にする」なら営業時間と営業曜日。予約期間 0 は期限なし（画面では 1 年）
    expect(rulesOf(page({ ...settings, IS_DISABLE_OUT_OF_BUSINESS_HOURS: JSON.stringify({ current: true }), SLOT_DURATION: JSON.stringify({ current: '00:30' }), USE_DURATION: '0' }))).toEqual({
      open: 540,
      close: 1050,
      step: 30,
      maxDays: 365,
      days: [1, 2, 3],
    });
    expect(rulesOf('<html>設定なし</html>')).toEqual(FALLBACK_RULES);
  });

  test('予約: 時刻は分、自分の予約かは登録した人か主催者で見る。「（自分）」は主催者が自分のときだけ', () => {
    expect(reservationOf(event({ entrant_users: [{ id: 8, name: '主催 花子' }, { id: 9, name: '参加 次郎' }], event_group_id: 3 }), ME, undefined, 'own')).toEqual({
      id: '101',
      roomId: '11',
      date: '2026-12-14',
      start: 600,
      end: 690,
      title: '定例',
      detail: 'メモ',
      kind: { id: '1', name: '社内' },
      organizer: { id: '8', name: '主催 花子', dept: '営業' },
      attendees: ['主催 花子', '参加 次郎'],
      mine: true,
      organizerIsMe: true,
      editable: true,
      repeating: true,
      hidden: false,
    });
    // 自分（7）が代わりに登録した予約: 自分の予約だが、主催者は自分でない
    expect(reservationOf(event(), meAs(7), undefined, 'own')).toMatchObject({ mine: true, organizerIsMe: false, editable: true });
    expect(reservationOf(event(), meAs(9), undefined, 'own')).toMatchObject({ mine: false, organizerIsMe: false, editable: false });
    // 権限を渡さなければ、見るだけ（変えられない）
    expect(reservationOf(event(), ME)?.editable).toBe(false);
    // 主催者がいなければ、登録した人
    expect(reservationOf(event({ organizer: null }), meAs(9))?.organizer).toEqual({ id: '7', name: '登録 太郎', dept: '総務' });
    expect(reservationOf(event({ organizer: null }), meAs(7))?.organizerIsMe).toBe(true);
  });

  test('日をまたぐ予約は、その日の分に切る。その日にかからない予約は出さない', () => {
    const night = event({ start_datetime: '2026-12-14 20:00:00', end_datetime: '2026-12-15 09:00:00' });
    expect(reservationOf(night, meAs(1), '2026-12-14')).toMatchObject({ date: '2026-12-14', start: 1200, end: 1440 });
    expect(reservationOf(night, meAs(1), '2026-12-15')).toMatchObject({ date: '2026-12-15', start: 0, end: 540 });
    expect(reservationsOn([night, event()], '2026-12-16', meAs(1))).toEqual([]);
    // 0 時ちょうどに終わる予約は、次の日には出さない
    expect(reservationOf(event({ start_datetime: '2026-12-14 22:00:00', end_datetime: '2026-12-15 00:00:00' }), meAs(1), '2026-12-15')).toBeNull();
  });

  test('中身が公開されていない予約（id 0）は、名前を出さず、自分の予約にもしない', () => {
    const hidden = reservationOf(event({ id: 0, name: '秘密', user_id: 1, entrant_users: [{ id: 2, name: '参加' }] }), meAs(1), undefined, 'all');
    expect(hidden).toMatchObject({ title: '非公開の予約', detail: '', attendees: [], mine: false, organizerIsMe: false, editable: false, hidden: true });
    expect(hidden?.id).toMatch(/^hidden-/);
  });
});

describe('ログインが切れたときの入り直し', () => {
  test('401 なら、CoCoToru の入口から SSO の印で入り直して、一度だけ読み直す', async () => {
    let signedIn = false;
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      const hop = entrance(u, true);
      if (hop) {
        signedIn = true;
        return hop;
      }
      return signedIn ? ok(u, [1, 2]) : expired(u);
    });
    await expect(getJson('events/x')).resolves.toEqual([1, 2]);
    expect(calls()).toEqual([
      `GET ${COCOTORU}/api/events/x`,
      `GET ${COCOTORU}/login/request/`,
      `GET ${SSO}/login/request/123/`,
      `GET ${COCOTORU}/login/saml/`,
      `GET ${COCOTORU}/client/main_menu/`,
      `GET ${COCOTORU}/api/events/x`,
    ]);
    // リダイレクトは 1 回ずつ送る（行き先ごとに、その行き先のクッキーが付くように）
    expect(mockedFetch.mock.calls.every(([, init]) => init?.credentials === 'include')).toBe(true);
    expect(mockedFetch.mock.calls.filter(([u]) => !String(u).includes('/api/')).every(([, init]) => init?.redirect === 'manual')).toBe(true);
  });

  test('SSO の印がない（SSO のログイン画面に着いた）なら、サインインが要る', async () => {
    mockedFetch.mockImplementation(async (url) => entrance(String(url), false) ?? expired(String(url)));
    await expect(getJson('events/x')).rejects.toBeInstanceOf(SignInRequiredError);
  });

  test('入り直しても 401 なら、もう一度は入り直さない', async () => {
    mockedFetch.mockImplementation(async (url) => entrance(String(url), true) ?? expired(String(url)));
    await expect(getJson('events/x')).rejects.toBeInstanceOf(SignInRequiredError);
    expect(calls().filter((c) => c.endsWith('/login/request/'))).toHaveLength(1);
  });

  test('同時に切れていたら、入り直しは 1 つにまとめる（印は使うたびに替わる）', async () => {
    let signedIn = false;
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      const hop = entrance(u, true);
      if (hop) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        signedIn = true;
        return hop;
      }
      return signedIn ? ok(u, u) : expired(u);
    });
    await Promise.all([getJson('a'), getJson('b'), getJson('c')]);
    expect(calls().filter((c) => c.endsWith('/login/request/'))).toHaveLength(1);
  });

  test('CoCoToru が断った返事は CoCoToruError（CoCoToru の文は画面に出さない）', async () => {
    mockedFetch.mockImplementation(async (url) => reply(String(url), 400, { status: 'error', error_code: 3001, error_msg: 'パラメータが不足しています', error_detail: '詳細' }));
    const error = await getJson('events/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoCoToruError);
    expect((error as CoCoToruError).message).toBe('CoCoToru で処理できませんでした。しばらくしてから再度お試しください。');
    expect((error as CoCoToruError).detail).toBe('パラメータが不足しています 詳細');
  });
});

describe('サインインの始め方', () => {
  test('SSO の印が効いていれば、Microsoft の画面なしで入れる', async () => {
    mockedFetch.mockImplementation(async (url) => entrance(String(url), true) ?? expired(String(url)));
    await expect(startSignIn('user@example.com')).resolves.toEqual({ kind: 'signedIn' });
  });

  test('印がなければ、ユーザー名を「ログイン情報を保存する」付きで SSO に送り、Microsoft の画面の URL を返す', async () => {
    mockedFetch.mockImplementation(async (url) => entrance(String(url), false) ?? ok(String(url), null));
    await expect(startSignIn('user@example.com')).resolves.toEqual({ kind: 'microsoft', url: `${SSO}/login/saml_request/` });
    const [url, init] = mockedFetch.mock.calls.find(([u]) => String(u) === `${SSO}/api/login/saml_request/`)!;
    expect(url).toBe(`${SSO}/api/login/saml_request/`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ user_id: 'user@example.com', is_save_login: '1' });
  });

  test('SSO の入口が Microsoft へ送るなら、その URL にメールアドレスを login_hint で付けて返す（Microsoft でユーザー名を入れ直さない）', async () => {
    const microsoft = 'https://login.microsoftonline.com/tenant-id/saml2?SAMLRequest=abc%3D&RelayState=x';
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      if (u === `${SSO}/login/saml_request/`) return redirect(u, microsoft);
      return entrance(u, false) ?? ok(u, null);
    });
    await expect(startSignIn('user@example.com')).resolves.toEqual({ kind: 'microsoft', url: `${microsoft}&login_hint=user%40example.com` });
  });

  test('login_hint は、Microsoft の URL に、メールアドレスのときだけ、まだなければ付ける', () => {
    expect(withLoginHint('https://login.microsoftonline.com/t/saml2', 'a@b.jp')).toBe('https://login.microsoftonline.com/t/saml2?login_hint=a%40b.jp');
    expect(withLoginHint('https://login.microsoftonline.com/t/saml2?x=1&login_hint=c%40d.jp', 'a@b.jp')).toBe('https://login.microsoftonline.com/t/saml2?x=1&login_hint=c%40d.jp');
    expect(withLoginHint('https://evil.example.com/login.microsoftonline.com/', 'a@b.jp')).toBe('https://evil.example.com/login.microsoftonline.com/');
    expect(withLoginHint('https://login.microsoftonline.com/t/saml2', 'taro')).toBe('https://login.microsoftonline.com/t/saml2');
  });

  test('SSO が断った理由を、画面の文にする', () => {
    expect(signInMessageOf(JSON.stringify({ status: 'error', error_code: 3002 }))).toBe('このメールアドレスではサインインできません。メールアドレスを確認してください。');
    expect(signInMessageOf(JSON.stringify({ status: 'error', error_code: 3007 }))).toBe('サインインの有効期限が切れました。再度お試しください。');
    expect(signInMessageOf('<html>')).toBe('サインインできませんでした。しばらくしてから再度お試しください。');
  });
});

describe('予約の登録・変更・取消（CoCoToru へ書く）', () => {
  const draft = { roomId: '11', date: '2026-12-14', start: 9 * 60 + 30, end: 10 * 60, title: ' 定例 ', detail: 'メモ', kindId: '2' };

  /** 書いたものを覚える CoCoToru（自分は 7。予約 101 は、主催者 8・参加者 8 と 9 の予約） */
  function cocotoru(sent: { method: string; url: string; body: unknown }[], options: { refuse?: string; expireOnce?: boolean } = {}) {
    let expire = options.expireOnce ?? false;
    mockedFetch.mockImplementation(async (url, init) => {
      const u = String(url);
      const hop = entrance(u, true);
      if (hop) return hop;
      const method = init?.method ?? 'GET';
      if (method !== 'GET') {
        if (expire) {
          expire = false;
          return expired(u);
        }
        sent.push({ method, url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (options.refuse) return reply(u, 400, { status: 'error', error_code: 3002, error_msg: 'パラメータが正しくありません', error_detail: options.refuse });
        return ok(u, null);
      }
      if (u.includes('/api/users/get_me')) return ok(u, { id: 7 });
      if (u.includes('/api/resource_groups/get_list/enable/')) return ok(u, [{ id: 1, name: '品川会議室', sort_key: 1 }]);
      if (u.includes('/api/resources/get_list/1')) {
        return ok(u, [
          { id: 11, name: '会議室-1', permission: 2, event_types: [{ id: 1, name: '社内' }] },
          { id: 12, name: '役員会議室', permission: 1, event_types: [{ id: 1, name: '社内' }] },
        ]);
      }
      const one = (id: number, user: number) => ok(u, { id, resource_id: 11, start_datetime: '2026-12-14 10:00:00', end_datetime: '2026-12-14 11:00:00', user_id: user });
      if (u.includes('/api/events/get/101')) return one(101, 7);
      if (u.includes('/api/events/get/102')) return one(102, 3); // ほかの人の予約
      if (u.includes('/api/events/get/103')) return one(103, 7); // その日の拠点の一覧にない（作りが変わった など）
      // 日をまたぐ予約（12/14 18:00〜12/15 09:30）
      if (u.includes('/api/events/get/104')) return ok(u, { id: 104, resource_id: 11, start_datetime: '2026-12-14 18:00:00', end_datetime: '2026-12-15 09:30:00', user_id: 7 });
      if (u.includes('/api/events/get_list_resource_group/1')) {
        return ok(u, [
          event({ id: 101, user_id: 7, organizer: { id: 8, name: '主催 花子' }, entrant_users: [{ id: 8 }, { id: 9 }] }),
          event({ id: 102, user_id: 3, organizer: { id: 4, name: 'ほか' } }),
          event({ id: 104, user_id: 7, organizer: { id: 7, name: '自分' }, entrant_users: [], start_datetime: '2026-12-14 18:00:00', end_datetime: '2026-12-15 09:30:00' }),
        ]);
      }
      return reply(u, 200, '<html></html>');
    });
  }

  test('入力を CoCoToru の予約の形にする（日時は YYYY/MM/DD HH:MM:SS、ID は文字）', () => {
    expect(eventInputOf(draft, 7)).toEqual({
      resource_id: '11',
      start_datetime: '2026/12/14 09:30:00',
      end_datetime: '2026/12/14 10:00:00',
      name: '定例',
      detail: 'メモ',
      event_type_id: '2',
      organize_user_id: '7',
      entrant_user_ids: [],
    });
    expect(() => eventInputOf({ ...draft, start: null }, 7)).toThrow('入力内容を確認してください。');
  });

  test('登録は events/news に、主催者を自分にして送る（Outlook・Google カレンダーへは写さない）', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    await createRoomReservation(draft);
    expect(sent).toEqual([
      { method: 'POST', url: `${COCOTORU}/api/events/news`, body: { is_sync_outlook: false, is_sync_gcalendar: false, events: [eventInputOf(draft, 7)] } },
    ]);
  });

  test('変更は events/changes/ に、主催者と参加者をいまのままにして送る（繰り返しのまとまりからは外す）', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    await updateRoomReservation('101', draft);
    expect(sent).toEqual([{ method: 'POST', url: `${COCOTORU}/api/events/changes/`, body: [{ id: '101', event_group_id: null, ...eventInputOf(draft, 8, [8, 9]) }] }]);
  });

  test('日時を変えない変更は、いまの日時をそのまま送る（日をまたぐ予約の終わりを、始まる日の 24:00 に変えない）', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    // アプリは、始まる日の 18:00〜24:00 として見せている。件名だけ直す
    const same = { roomId: '11', date: '2026-12-14', start: 18 * 60, end: 24 * 60, title: '直した', detail: '', kindId: '1' };
    await updateRoomReservation('104', same);
    expect(sent).toEqual([
      {
        method: 'POST',
        url: `${COCOTORU}/api/events/changes/`,
        body: [{ id: '104', event_group_id: null, ...eventInputOf(same, 7, []), start_datetime: '2026/12/14 18:00:00', end_datetime: '2026/12/15 09:30:00' }],
      },
    ]);
    // 時刻を変えたら、入力の日時で送る
    sent.length = 0;
    const moved = { ...same, start: 18 * 60, end: 19 * 60 };
    await updateRoomReservation('104', moved);
    expect((sent[0].body as { end_datetime: string }[])[0].end_datetime).toBe('2026/12/14 19:00:00');
  });

  test('取消は events/delete/<予約>/ に DELETE を送る', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    await cancelRoomReservation('101');
    expect(sent).toEqual([{ method: 'DELETE', url: `${COCOTORU}/api/events/delete/101/`, body: undefined }]);
    await expect(cancelRoomReservation('hidden-11-x')).rejects.toThrow('予約が見つかりませんでした。');
  });

  test('ログインが切れていたら（書かれていない）、入り直して一度だけ送り直す', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent, { expireOnce: true });
    await cancelRoomReservation('101');
    expect(sent).toHaveLength(1);
    expect(calls()).toContain('GET https://cocotoru.ttksv.com/login/request/');
  });

  test('CoCoToru が断ったら、その理由を画面の文にする（重なりは、アプリのほかの画面と同じ文。長すぎる文は切る）', async () => {
    cocotoru([], { refuse: '既に他の予定がある場所があります' });
    await expect(createRoomReservation(draft)).rejects.toThrow('指定の時間には既に予約があります。');
    cocotoru([], { refuse: '予約可能範囲外です' });
    await expect(createRoomReservation(draft)).rejects.toThrow('予約可能範囲外です');
    expect(refusalOf('<html>')).toBeNull();
    expect(refusalOf(JSON.stringify({ status: 'error' }))).toBeNull();
    expect(refusalOf(JSON.stringify({ status: 'error', error_detail: 'あ'.repeat(500) }))).toBe(`${'あ'.repeat(200)}…`);
  });

  test('見るだけの会議室（permission 1）には、登録も変更も送らない', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    await expect(createRoomReservation({ ...draft, roomId: '12' })).rejects.toThrow('選択した会議室は閲覧のみのため、予約できません。');
    await expect(updateRoomReservation('101', { ...draft, roomId: '12' })).rejects.toThrow('選択した会議室は閲覧のみのため、予約できません。');
    expect(sent).toEqual([]);
  });

  test('変えられない予約（own の会議室の、ほかの人の予約）は、変更も取消も送らない', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    await expect(updateRoomReservation('102', draft)).rejects.toThrow('この予約を変更する権限がありません。');
    await expect(cancelRoomReservation('102')).rejects.toThrow('この予約を取り消す権限がありません。');
    expect(sent).toEqual([]);
  });

  test('変更は、その日の拠点の一覧に予約が見つからなければ送らない（主催者・参加者を消さない）', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru(sent);
    await expect(updateRoomReservation('103', draft)).rejects.toThrow('予約の情報を取得できませんでした。しばらくしてから再度お試しください。');
    expect(sent).toEqual([]);
  });
});

/**
 * ログアウト・サインインを試す偽の CoCoToru: signedIn のあいだは API が読める。/login/logout/ は、logoutWorks なら
 * サインインを消す（つながらないときは logoutWorks: 'offline'）。自分は ID 7・部門 5・メールアドレス email
 */
/**
 * 作り物の CoCoToru・SSO。logoutWorks: true はログアウトで印とセッションが消える、'markOnly' は SSO の印だけ消え CoCoToru のセッションが残る、
 * false は何も消えない、'offline' はつながらない。email に null を渡すと、自分の情報にメールアドレスがない（作りが変わった）
 */
function account(state: { signedIn: boolean; logoutWorks: boolean | 'offline' | 'markOnly'; email?: string | null }) {
  let sessionOnly = false;
  mockedFetch.mockImplementation(async (url) => {
    const u = String(url);
    if (u === `${COCOTORU}/login/logout/`) {
      if (state.logoutWorks === 'offline') throw new TypeError('Network request failed');
      if (state.logoutWorks === 'markOnly') sessionOnly = state.signedIn;
      if (state.logoutWorks) state.signedIn = false;
      return redirect(u, `${SSO}/login/logout/reserved/`);
    }
    if (u === `${SSO}/login/logout/reserved/` || u === MICROSOFT_LOGOUT || u === `${SSO}/login/saml_request/`) return reply(u, 200, '<html></html>');
    if (u === `${SSO}/api/login/saml_request/`) return ok(u, null);
    const hop = entrance(u, state.signedIn);
    if (hop) return hop;
    if (!state.signedIn && !sessionOnly) return expired(u);
    const email = state.email === undefined ? 'taro@example.com' : state.email;
    if (u.includes('/api/users/get_me')) return ok(u, email === null ? { id: 7, section: [{ id: 5 }] } : { id: 7, email, public_id: email, section: [{ id: 5 }] });
    return ok(u, []);
  });
}

describe('ログアウトとサインインの確かめ（端末を別の人が使うとき）', () => {
  test('ログアウトは、入り直しの入口が SSO のログイン画面に着く（もう入れない）ことまで確かめ、Microsoft からもログアウトする', async () => {
    account({ signedIn: true, logoutWorks: true });
    await expect(logout()).resolves.toBe(true);
    expect(calls()).toEqual([
      `GET ${COCOTORU}/login/logout/`,
      `GET ${SSO}/login/logout/reserved/`,
      `GET ${COCOTORU}/login/request/`,
      `GET ${SSO}/login/request/123/`,
      `GET ${SSO}/login/login/reserved/`,
      // CoCoToru のセッションも切れたか（読めず、入り直しもできない）
      `GET ${COCOTORU}/api/users/get_me`,
      `GET ${COCOTORU}/login/request/`,
      `GET ${SSO}/login/request/123/`,
      `GET ${SSO}/login/login/reserved/`,
      `GET ${MICROSOFT_LOGOUT}`,
    ]);
  });

  test('SSO の印が消えても、CoCoToru のセッションが残っていれば false（Microsoft には送らない）', async () => {
    account({ signedIn: true, logoutWorks: 'markOnly' });
    await expect(logout()).resolves.toBe(false);
    expect(calls()).toContain(`GET ${COCOTORU}/api/users/get_me`);
    expect(calls()).not.toContain(`GET ${MICROSOFT_LOGOUT}`);
  });

  test('ログアウトしても、まだ入れる・つながらないなら false（Microsoft には送らない）', async () => {
    account({ signedIn: true, logoutWorks: false });
    await expect(logout()).resolves.toBe(false);
    account({ signedIn: true, logoutWorks: 'offline' });
    await expect(logout()).resolves.toBe(false);
    expect(calls()).not.toContain(`GET ${MICROSOFT_LOGOUT}`);
  });

  test('サインインのあと、入ったのがサインインに使ったメールアドレスの人か比べる（大文字小文字は区別しない）', async () => {
    account({ signedIn: true, logoutWorks: true, email: 'Taro@Example.com' });
    await expect(finishSignIn(' taro@example.com ')).resolves.toBeUndefined();
  });

  test('別の人だったら、その人の CoCoToru からログアウトして WrongAccountError', async () => {
    account({ signedIn: true, logoutWorks: true, email: 'hanako@example.com' });
    const error = await finishSignIn('taro@example.com').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WrongAccountError);
    expect((error as WrongAccountError).signedOut).toBe(true);
    expect((error as Error).message).toBe('入力したメールアドレスと、サインインしたアカウントが一致しません。メールアドレスを確認して、再度サインインしてください。');
    expect(calls()).toContain(`GET ${COCOTORU}/login/logout/`);
  });

  test('比べる: 同じ・違う・比べられない（メールアドレスが返ってこない・使ったメールアドレスが空）', () => {
    expect(accountMatch({ id: 7, email: 'a@b.jp', public_id: 'A@B.JP' }, 'a@b.jp')).toBe('same');
    expect(accountMatch({ id: 7, public_id: 'a@b.jp' }, 'A@b.jp')).toBe('same');
    expect(accountMatch({ id: 7, email: 'a@b.jp' }, 'c@b.jp')).toBe('other');
    expect(accountMatch({ id: 7 }, 'taro@example.com')).toBe('unknown');
    expect(accountMatch({ id: 7, email: ' ' }, 'taro@example.com')).toBe('unknown');
    expect(accountMatch({ id: 7, email: 'a@b.jp' }, '  ')).toBe('unknown');
  });

  test('メールアドレスが返ってこなければ（作りが変わった）、本人か確かめられないので通さない（ログアウトして、更新を促す）', async () => {
    account({ signedIn: true, logoutWorks: true, email: null });
    const error = await finishSignIn('taro@example.com').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoCoToruShapeError);
    expect(calls()).toContain(`GET ${COCOTORU}/login/logout/`);
  });
});

describe('たどる先を絞る', () => {
  test('API がリダイレクトを返したら、たどらずにログインが切れた扱いにする（セッションをほかへ渡さない）', async () => {
    let signedIn = false;
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      const hop = entrance(u, true);
      if (hop) {
        signedIn = true;
        return hop;
      }
      return signedIn ? ok(u, [1]) : redirect(u, 'https://evil.example.com/steal');
    });
    await expect(getJson('events/x')).resolves.toEqual([1]);
    expect(calls().some((c) => c.includes('evil.example.com'))).toBe(false);
    expect(mockedFetch.mock.calls.every(([, init]) => init?.redirect === 'manual')).toBe(true);
  });

  test('リダイレクトの先が CoCoToru・SSO・Microsoft でなければ、たどらない', async () => {
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      if (u === `${COCOTORU}/login/request/`) return redirect(u, 'https://evil.example.com/login');
      return expired(u);
    });
    await expect(getJson('events/x')).rejects.toThrow('CoCoToru に接続できませんでした。しばらくしてから再度お試しください。');
    expect(calls().some((c) => c.includes('evil.example.com'))).toBe(false);
  });

  test('SSO の入口が Microsoft でない所へ送るなら、その URL は開かない（SSO の入口のまま）', async () => {
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      if (u === `${SSO}/login/saml_request/`) return redirect(u, 'https://evil.example.com/login.microsoftonline.com/');
      return entrance(u, false) ?? ok(u, null);
    });
    await expect(startSignIn('user@example.com')).resolves.toEqual({ kind: 'microsoft', url: `${SSO}/login/saml_request/` });
  });

  test('サインインの WebView が開いてよいのは、CoCoToru・SSO・Microsoft のサインインの画面（https）だけ', () => {
    expect(isSignInPage('https://login.microsoftonline.com/t/saml2')).toBe(true);
    expect(isSignInPage('https://login.live.com/x')).toBe(true);
    expect(isSignInPage('https://mysignins.microsoft.com/register')).toBe(true);
    expect(isSignInPage('https://autologon.microsoftazuread-sso.com/t/winauth/sso')).toBe(true);
    // Microsoft のサイトでも、サインインでない画面は開かない
    expect(isSignInPage('https://www.microsoft.com/ja-jp/servicesagreement')).toBe(false);
    expect(isSignInPage('https://answers.microsoft.com/x')).toBe(false);
    expect(isSignInPage('https://outlook.live.com/mail')).toBe(false);
    expect(isSignInPage('https://aadcdn.msauth.net/x')).toBe(false);
    expect(isSignInPage(`${SSO}/login/saml/`)).toBe(true);
    expect(isSignInPage(`${COCOTORU}/client/main_menu/`)).toBe(true);
    expect(isSignInPage('http://login.microsoftonline.com/t')).toBe(false);
    expect(isSignInPage('https://evil.example.com/login.microsoftonline.com')).toBe(false);
    expect(isSignInPage('https://login.microsoftonline.com.evil.example.com/')).toBe(false);
    expect(isSignInPage('https://www.example.com/terms')).toBe(false);
  });

  test('サインインの画面の中の枠（iframe）は、Microsoft のサインインの仕組みの先と、ページが作る空の枠だけ読む', () => {
    expect(isSignInFrame('https://login.microsoftonline.com/common/prefetch')).toBe(true);
    expect(isSignInFrame('https://aadcdn.msauth.net/shared/x.html')).toBe(true);
    expect(isSignInFrame('about:blank')).toBe(true);
    expect(isSignInFrame(`${COCOTORU}/client/main_menu/`)).toBe(true);
    expect(isSignInFrame('http://login.microsoftonline.com/x')).toBe(false);
    expect(isSignInFrame('https://evil.example.com/frame')).toBe(false);
    expect(isSignInFrame('https://msauth.net.evil.example.com/')).toBe(false);
    expect(isSignInFrame('data:text/html,<p>x</p>')).toBe(false);
  });
});

describe('会議室予約の読み先（roomsSource）', () => {
  const real: Session = { username: 'taro' };
  const demo: Session = { username: 'appreview', demo: true };

  test('審査用のデモは見本を返し、CoCoToru にはつながない（予約の取消も、見本だけを変える）', async () => {
    const base = await loadRoomsBase(demo);
    expect(base.sites.length).toBeGreaterThan(0);
    const mine = (await loadMyReservations(demo))[0];
    await cancelReservation(demo, mine.id);
    expect((await loadMyReservations(demo)).some((r) => r.id === mine.id)).toBe(false);
    expect(mockedFetch).not.toHaveBeenCalled();
    expect(usesSampleRooms(demo)).toBe(true);
    expect(usesSampleRooms(real)).toBe(false);
  });

  test('サインインが要れば、シートを頼んで待ち、サインインできたら一度だけ読み直す', async () => {
    let signedIn = false;
    mockedFetch.mockImplementation(async (url) => {
      const u = String(url);
      const hop = entrance(u, signedIn);
      if (hop) return hop;
      if (!signedIn) return expired(u);
      if (u.includes('/api/users/get_me')) return ok(u, { id: 7 });
      return ok(u, [{ id: 5, resource_id: 11, start_datetime: '2026-12-14 10:00:00', end_datetime: '2026-12-14 11:00:00', name: '定例', user_id: 7 }]);
    });
    const loading = loadMyReservations(real);
    await settle();
    expect(roomsSignInRequested()).toBe(true);
    signedIn = true; // シートで Microsoft のサインインを終えた
    settleRoomsSignIn('ok');
    const list = await loading;
    expect(list.map((r) => [r.id, r.mine])).toEqual([['5', true]]);
    expect(roomsSignInRequested()).toBe(false);
  });

  test('シートを閉じたら、サインインしていないことを失敗として返す（画面は「サインイン」の押し手を出す）', async () => {
    mockedFetch.mockImplementation(async (url) => entrance(String(url), false) ?? expired(String(url)));
    const loading = loadMyReservations(real).catch((e: unknown) => e);
    await settle();
    settleRoomsSignIn('cancel');
    const error = await loading;
    expect(error).toBeInstanceOf(SignInDeclinedError);
    expect((error as Error).message).toBe(ROOMS_SIGN_IN_NEEDED);
  });

  const saved = async () => JSON.parse((await AsyncStorage.getItem('rooms.account')) ?? 'null') as unknown;

  test('前にこの端末でサインインした別の人の CoCoToru は、ログアウトを確かめてから読む', async () => {
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'hanako', userId: 'hanako@example.com' }));
    const state = { signedIn: true, logoutWorks: true as boolean | 'offline' };
    account(state);
    const loading = loadMyReservations(real).catch((e: unknown) => e);
    await settle();
    // 前の人のまま読まない: 先にログアウトし、そのあとの読み込みはサインインが要る（シートを頼む）
    const log = calls();
    expect(log[0]).toBe(`GET ${COCOTORU}/login/logout/`);
    expect(log.findIndex((c) => c.includes('my_get_list'))).toBeGreaterThan(log.indexOf(`GET ${MICROSOFT_LOGOUT}`));
    expect(roomsSignInRequested()).toBe(true);
    settleRoomsSignIn('cancel');
    await loading;
    expect(await saved()).toBeNull();
  });

  test('別の人の CoCoToru からのログアウトを確かめられなければ、読まずに断る（次に開いたときに、もう一度ログアウトする）', async () => {
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'hanako', userId: 'hanako@example.com' }));
    account({ signedIn: true, logoutWorks: 'offline' });
    await expect(loadMyReservations(real)).rejects.toThrow('前回の CoCoToru のサインインを終了できませんでした。通信環境の良い場所で再度お試しください。');
    expect(calls().some((c) => c.includes('my_get_list'))).toBe(false);
    expect(await saved()).toEqual({ owner: 'hanako', userId: 'hanako@example.com' });
  });

  test('アプリからログアウトして CoCoToru のログアウトができなかったら、次に読む前にもう一度ログアウトする', async () => {
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'taro', userId: 'taro@example.com' }));
    const state = { signedIn: true, logoutWorks: 'offline' as boolean | 'offline' };
    account(state);
    signOutAccounts(true);
    await settle();
    expect(await saved()).toEqual({ owner: 'taro', userId: 'taro@example.com', signedOut: true });
    // 同じ人がまたログインしても、CoCoToru のログアウトを済ませてから
    state.logoutWorks = true;
    mockedFetch.mockClear();
    const loading = loadMyReservations(real).catch((e: unknown) => e);
    await settle();
    expect(calls()[0]).toBe(`GET ${COCOTORU}/login/logout/`);
    settleRoomsSignIn('cancel');
    await loading;
    expect(await saved()).toBeNull();
  });

  test('サインインを始めたら持ち主を覚え、メールアドレスはサインインが済んで本人と確かめてから覚える', async () => {
    account({ signedIn: false, logoutWorks: true });
    await startRoomsSignIn(real, 'taro@example.com');
    expect(await saved()).toEqual({ owner: 'taro', userId: '', pending: 'taro@example.com' });
    // 違うメールアドレスだった（Microsoft で別の人がサインインした）: 覚えない
    account({ signedIn: true, logoutWorks: true, email: 'hanako@example.com' });
    await expect(confirmRoomsSignIn(real, 'taro@example.com')).rejects.toBeInstanceOf(WrongAccountError);
    expect(await saved()).toBeNull();
    // 本人だった
    await startRoomsSignIn(real, 'taro@example.com');
    account({ signedIn: true, logoutWorks: true, email: 'taro@example.com' });
    await confirmRoomsSignIn(real, 'taro@example.com');
    expect(await saved()).toEqual({ owner: 'taro', userId: 'taro@example.com' });
    await expect(suggestedRoomsUserId(real)).resolves.toBe('taro@example.com');
  });

  test('別の人だったときに、その人の CoCoToru からログアウトできなければ「ログアウト待ち」と覚える', async () => {
    account({ signedIn: false, logoutWorks: true });
    await startRoomsSignIn(real, 'taro@example.com');
    account({ signedIn: true, logoutWorks: 'offline', email: 'hanako@example.com' });
    await expect(confirmRoomsSignIn(real, 'taro@example.com')).rejects.toBeInstanceOf(WrongAccountError);
    expect(await saved()).toEqual({ owner: 'taro', userId: '', signedOut: true });
  });

  test('アプリからログアウトしたら、CoCoToru からのログアウトのあとで端末のクッキーをすべて消し、覚えていたアカウントも消す（ログアウトがつながらなくても）', async () => {
    mockedClear.mockResolvedValue(true);
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'taro', userId: 'taro@example.com' }));
    account({ signedIn: true, logoutWorks: 'offline' });
    signOutAccounts(true);
    await settle();
    expect(calls()[0]).toBe(`GET ${COCOTORU}/login/logout/`);
    expect(mockedClear).toHaveBeenCalledTimes(1);
    expect(mockedClear.mock.invocationCallOrder[0]).toBeGreaterThan(mockedFetch.mock.invocationCallOrder[0]);
    expect(await saved()).toBeNull();
    // CoCoToru を使っていなくても、クッキーは消す（EZCraft のログインのクッキーも残さない。CoCoToru にはつながない）
    mockedFetch.mockClear();
    mockedClear.mockClear();
    signOutAccounts(true);
    await settle();
    expect(mockedClear).toHaveBeenCalledTimes(1);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test('ログインが切れて戻るとき（使う人のログアウトでない）は、クッキーを消さない', async () => {
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'taro', userId: 'taro@example.com' }));
    signOutAccounts(false);
    await settle();
    expect(mockedClear).not.toHaveBeenCalled();
    expect(await saved()).toEqual({ owner: 'taro', userId: 'taro@example.com' });
  });

  test('ログインする前: 前に別の人が CoCoToru を使っていたら、端末のクッキーを消してアカウントを忘れる（つながない）。同じ人なら消さない', async () => {
    mockedClear.mockResolvedValue(true);
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'hanako', userId: 'hanako@example.com' }));
    await prepareAccounts('taro');
    expect(mockedClear).toHaveBeenCalledTimes(1);
    expect(await saved()).toBeNull();
    // 同じ人: 消さない（SSO の印が残り、Microsoft のサインインはし直さなくてよい）
    mockedClear.mockClear();
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'taro', userId: 'taro@example.com' }));
    await prepareAccounts('taro');
    expect(mockedClear).not.toHaveBeenCalled();
    // 同じ人でも、ログアウトを確かめられていなければ消す
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'taro', userId: '', signedOut: true }));
    await prepareAccounts('taro');
    expect(mockedClear).toHaveBeenCalledTimes(1);
    expect(await saved()).toBeNull();
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test('ログインする前にクッキーを消せなければ、アカウントは覚えたまま（読む前に CoCoToru からログアウトする）', async () => {
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'hanako', userId: 'hanako@example.com' }));
    await prepareAccounts('taro');
    expect(mockedClear).toHaveBeenCalledTimes(1);
    expect(await saved()).toEqual({ owner: 'hanako', userId: 'hanako@example.com' });
  });

  test('本人と確かめる前にサインインのシートを閉じたら、次に読む前に確かめる: 別の人なら、その人の CoCoToru からログアウトして読まない', async () => {
    account({ signedIn: false, logoutWorks: true });
    await startRoomsSignIn(real, 'taro@example.com');
    // Microsoft で別の人が入り、確かめる前に閉じた
    account({ signedIn: true, logoutWorks: true, email: 'hanako@example.com' });
    mockedFetch.mockClear();
    const loading = loadMyReservations(real).catch((e: unknown) => e);
    await settle();
    const log = calls();
    expect(log[0]).toBe(`GET ${COCOTORU}/api/users/get_me`);
    expect(log[1]).toBe(`GET ${COCOTORU}/login/logout/`);
    // 別の人のまま読まない: 読むのはログアウトのあと（サインインが要るので、シートを頼む）
    expect(log.findIndex((c) => c.includes('my_get_list'))).toBeGreaterThan(log.indexOf(`GET ${MICROSOFT_LOGOUT}`));
    expect(roomsSignInRequested()).toBe(true);
    settleRoomsSignIn('cancel');
    await loading;
    expect(await saved()).toBeNull();
  });

  test('本人と確かめる前に閉じたサインイン: 本人なら覚えて読む。入っていなければ（Microsoft の画面で閉じた）印だけ消す', async () => {
    account({ signedIn: false, logoutWorks: true });
    await startRoomsSignIn(real, 'taro@example.com');
    account({ signedIn: true, logoutWorks: true, email: 'taro@example.com' });
    await expect(loadMyReservations(real)).resolves.toEqual([]);
    expect(await saved()).toEqual({ owner: 'taro', userId: 'taro@example.com' });

    forgetRooms({ byUser: false }); // 確かめた人を忘れる（アプリを開き直した）
    await startRoomsSignIn(real, 'taro@example.com');
    account({ signedIn: false, logoutWorks: true });
    const loading = loadMyReservations(real).catch((e: unknown) => e);
    await settle();
    expect(calls()).not.toContain(`GET ${COCOTORU}/login/logout/`);
    expect(roomsSignInRequested()).toBe(true);
    settleRoomsSignIn('cancel');
    await loading;
    expect(await saved()).toEqual({ owner: 'taro', userId: 'taro@example.com' });
  });

  test('ログアウト待ちの印が残っていたら、サインインを始める前にログアウトする（確かめられなければ始めない）', async () => {
    await AsyncStorage.setItem('rooms.account', JSON.stringify({ owner: 'taro', userId: '', signedOut: true }));
    account({ signedIn: true, logoutWorks: 'offline' });
    await expect(startRoomsSignIn(real, 'taro@example.com')).rejects.toThrow('前回の CoCoToru のサインインを終了できませんでした。通信環境の良い場所で再度お試しください。');
    expect(calls().some((c) => c.includes('saml_request'))).toBe(false);
    expect(await saved()).toEqual({ owner: 'taro', userId: '', signedOut: true });
  });

  test('自分の情報の問い合わせは画面どうしで分け合うが、先に頼んだ画面を閉じても、あとから待つ画面の読み込みは止まらない', async () => {
    account({ signedIn: true, logoutWorks: true });
    const answer = mockedFetch.getMockImplementation()!;
    // 少し遅れて答える。止められた問い合わせには答えない
    mockedFetch.mockImplementation(async (url, init) => {
      await new Promise((resolve) => setImmediate(resolve));
      if (init?.signal?.aborted) throw new Error('aborted');
      return answer(url, init);
    });
    const first = new AbortController();
    const closed = loadMyReservations(real, { signal: first.signal }).catch((e: unknown) => e);
    first.abort(); // 先に開いた画面を閉じた
    await expect(loadMyReservations(real)).resolves.toEqual([]);
    expect(await closed).toBeInstanceOf(CanceledError);
  });
});

describe('チェックイン・利用確認（CoCoToru の「リマインド・チェックイン一覧」）', () => {
  const real: Session = { username: 'taro' };
  const demo: Session = { username: 'appreview', demo: true };

  const raw = (over: Partial<RawCheckin> = {}): RawCheckin => ({
    id: 31,
    event_actual_code: 1,
    resource_name: '会議室-1',
    start_datetime: '2026-12-17 10:00:00',
    end_datetime: '2026-12-17 11:00:00',
    event_name: '定例',
    organizer: { name: '主催 花子' },
    ...over,
  });

  /** CoCoToru: 一覧は list を返し、書き込みは sent に書き留める（refuse なら断る） */
  function cocotoru(list: unknown[], sent: { method: string; url: string; body: unknown }[], options: { refuse?: string } = {}) {
    mockedFetch.mockImplementation(async (url, init) => {
      const u = String(url);
      const hop = entrance(u, true);
      if (hop) return hop;
      const method = init?.method ?? 'GET';
      if (method !== 'GET') {
        sent.push({ method, url: u, body: init?.body });
        if (options.refuse) return reply(u, 400, { status: 'error', error_code: 3002, error_msg: 'パラメータが正しくありません', error_detail: options.refuse });
        return ok(u, null);
      }
      if (u.endsWith('/api/remind_checkin_user/get_list_me')) return ok(u, list);
      return reply(u, 200, '<html></html>');
    });
  }

  test('一覧をアプリの形にする（18 は利用確認、ほかはチェックイン。始まる順。日をまたぐ予約は 24:00 まで。読めない項目は外す）', () => {
    expect(
      checkinsOf([
        raw({ id: 32, event_actual_code: 18, start_datetime: '2026-12-17 13:00:00', end_datetime: '2026-12-17 14:30:00' }),
        raw(),
        raw({ id: '33', start_datetime: '2026-12-17 18:00:00', end_datetime: '2026-12-18 09:00:00', organizer: null, event_name: null }),
        raw({ id: 'x' }),
        raw({ id: 34, start_datetime: '' }),
        raw({ id: 35, end_datetime: '2026-12-17 09:00:00' }),
        null,
      ]),
    ).toEqual([
      { id: '31', kind: 'checkin', roomName: '会議室-1', date: '2026-12-17', start: 600, end: 660, title: '定例', organizer: '主催 花子' },
      { id: '32', kind: 'confirm', roomName: '会議室-1', date: '2026-12-17', start: 780, end: 870, title: '定例', organizer: '主催 花子' },
      { id: '33', kind: 'checkin', roomName: '会議室-1', date: '2026-12-17', start: 1080, end: 1440, title: '', organizer: '' },
    ]);
    expect(() => checkinsOf({})).toThrow(CoCoToruShapeError);
  });

  test('答えてよいか: 一覧にあるもので、種類に合う答え（チェックインには「チェックイン」、利用確認には「確定する」「取消」）だけ', () => {
    const list = checkinsOf([raw(), raw({ id: 32, event_actual_code: 18 })]);
    expect(checkinProblem(list, '31', 'checkin')).toBeNull();
    expect(checkinProblem(list, '32', 'confirm')).toBeNull();
    expect(checkinProblem(list, '32', 'cancel')).toBeNull();
    expect(checkinProblem(list, '31', 'cancel')).toBe('この予約には実行できない操作です。');
    expect(checkinProblem(list, '32', 'checkin')).toBe('この予約には実行できない操作です。');
    expect(checkinProblem(list, '99', 'checkin')).toBe('対象の予約が見つかりませんでした。受付時間が過ぎたか、すでに処理済みの可能性があります。');
  });

  test('送る直前に一覧を読み直し、Web 版と同じく本文なしで POST する', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru([raw(), raw({ id: 32, event_actual_code: 18 })], sent);
    await expect(loadCheckins(real)).resolves.toHaveLength(2);
    await answerCheckin(real, '31', 'checkin');
    await answerCheckin(real, '32', 'confirm');
    await answerCheckin(real, '32', 'cancel');
    expect(sent).toEqual([
      { method: 'POST', url: `${COCOTORU}/api/remind_checkin_user/checkin/31`, body: undefined },
      { method: 'POST', url: `${COCOTORU}/api/remind_checkin_user/confirm/32`, body: undefined },
      { method: 'POST', url: `${COCOTORU}/api/remind_checkin_user/cancel/32`, body: undefined },
    ]);
  });

  test('一覧にない（受付時間を過ぎた・済んだ）もの、種類に合わない答え、数でない ID は送らない', async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    cocotoru([raw()], sent);
    await expect(answerCheckin(real, '99', 'checkin')).rejects.toThrow('対象の予約が見つかりませんでした。');
    await expect(answerCheckin(real, '31', 'cancel')).rejects.toThrow('この予約には実行できない操作です。');
    await expect(sendCheckinAnswer('31/../x', 'checkin')).rejects.toThrow('対象の予約が見つかりませんでした。');
    expect(sent).toEqual([]);
  });

  test('CoCoToru が断ったら、その理由を画面の文にする', async () => {
    cocotoru([raw()], [], { refuse: 'チェックイン可能時間外です' });
    await expect(answerCheckin(real, '31', 'checkin')).rejects.toThrow('チェックイン可能時間外です');
  });

  test('審査用のデモは見本だけを変え、CoCoToru にはつながない（答えたものは一覧から外れ、取消は予約も取り消す）', async () => {
    const list = await loadCheckins(demo);
    expect(list.map((c) => c.kind)).toEqual(['checkin', 'confirm']);
    const [checkin, confirmItem] = list;
    await expect(answerCheckin(demo, checkin.id, 'cancel')).rejects.toThrow('この予約には実行できない操作です。');
    await answerCheckin(demo, checkin.id, 'checkin');
    expect((await loadCheckins(demo)).map((c) => c.id)).toEqual([confirmItem.id]);
    const before = (await loadMyReservations(demo)).length;
    await answerCheckin(demo, confirmItem.id, 'cancel');
    expect(await loadCheckins(demo)).toEqual([]);
    expect(await loadMyReservations(demo)).toHaveLength(before - 1);
    await expect(answerCheckin(demo, checkin.id, 'checkin')).rejects.toThrow('対象の予約が見つかりませんでした。');
    expect(mockedFetch).not.toHaveBeenCalled();
  });
});
