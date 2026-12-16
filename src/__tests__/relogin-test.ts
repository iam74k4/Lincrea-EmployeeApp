// ログインが切れたときに、いまの画面のまま入り直す（src/session/relogin.ts）。
// 入り直せたら一度だけやり直すこと、やり直しても切れていたら止まらずに失敗にすること、
// 入り直さずに閉じた・ログアウトした・つながらないときに、呼んだ側が見分けられることを確かめる。
import { biometry, faceIdUser, loginWithFaceId } from '../auth/faceId';
import { login, LoginError } from '../auth/login';
import { loadRememberedUsername } from '../auth/rememberedUsername';
import { NetworkError, SessionExpiredError } from '../server/http';
import {
  LOGIN_NEEDED,
  reloginBiometry,
  reloginWithBiometrics,
  reloginWithPassword,
  STILL_EXPIRED,
  withLogin,
  type Reauth,
} from '../session/relogin';

jest.mock('../auth/faceId', () => ({ biometry: jest.fn(), faceIdUser: jest.fn(), loginWithFaceId: jest.fn() }));
jest.mock('../auth/login', () => {
  class LoginError extends Error {}
  return { LoginError, login: jest.fn() };
});
jest.mock('../auth/rememberedUsername', () => ({ loadRememberedUsername: jest.fn() }));

const faceId = loginWithFaceId as jest.MockedFunction<typeof loginWithFaceId>;
const password = login as jest.MockedFunction<typeof login>;

beforeEach(() => {
  jest.clearAllMocks();
});

/** 1回目はログインが切れていて、2回目からは then を返す work */
function expiredOnce<T>(then: () => Promise<T>) {
  let calls = 0;
  return jest.fn(async () => {
    calls += 1;
    if (calls === 1) throw new SessionExpiredError();
    return then();
  });
}

describe('withLogin: ログインが切れていたら入り直して、一度だけやり直す', () => {
  test('切れていなければ、そのまま返す（入り直さない）', async () => {
    const reauth = jest.fn<Promise<Reauth>, []>();
    await expect(withLogin(async () => 42, reauth)).resolves.toBe(42);
    expect(reauth).not.toHaveBeenCalled();
  });

  test('切れていたら入り直して、もう一度だけする', async () => {
    const work = expiredOnce(async () => 'ok');
    const reauth = jest.fn(async (): Promise<Reauth> => 'ok');
    await expect(withLogin(work, reauth)).resolves.toBe('ok');
    expect(work).toHaveBeenCalledTimes(2);
    expect(reauth).toHaveBeenCalledTimes(1);
  });

  test('入り直したのに、また切れていたら、文のある失敗にする（ログアウト扱いにして止まったままにしない・何度も聞かない）', async () => {
    const work = jest.fn(async () => {
      throw new SessionExpiredError();
    });
    const reauth = jest.fn(async (): Promise<Reauth> => 'ok');
    const failure = withLogin(work, reauth);
    await expect(failure).rejects.toThrow(STILL_EXPIRED);
    await expect(failure).rejects.not.toBeInstanceOf(SessionExpiredError);
    expect(work).toHaveBeenCalledTimes(2);
    expect(reauth).toHaveBeenCalledTimes(1);
  });

  test('入り直さずにシートを閉じたら、文のある失敗にする（やり直さない）', async () => {
    const work = expiredOnce(async () => 'ok');
    const failure = withLogin(work, async () => 'cancelled');
    await expect(failure).rejects.toThrow(LOGIN_NEEDED);
    await expect(failure).rejects.not.toBeInstanceOf(SessionExpiredError);
    expect(work).toHaveBeenCalledTimes(1);
  });

  test('ログアウトしたら、ログインが切れた失敗のまま投げる（呼んだ側は何も出さない）', async () => {
    const work = expiredOnce(async () => 'ok');
    await expect(withLogin(work, async () => 'signedOut')).rejects.toBeInstanceOf(SessionExpiredError);
    expect(work).toHaveBeenCalledTimes(1);
  });

  test('入り直すときにつながらなかったら、つながらない失敗にする（ログアウトさせない）', async () => {
    const work = expiredOnce(async () => 'ok');
    await expect(withLogin(work, async () => 'offline')).rejects.toBeInstanceOf(NetworkError);
  });

  test('ログイン切れ以外の失敗は、入り直さずにそのまま投げる', async () => {
    const reauth = jest.fn<Promise<Reauth>, []>();
    const boom = new Error('サーバーで失敗しました');
    await expect(
      withLogin(async () => {
        throw boom;
      }, reauth),
    ).rejects.toBe(boom);
    expect(reauth).not.toHaveBeenCalled();
  });
});

describe('reloginWithPassword: いまの人のパスワードで入り直す', () => {
  test('入れたら ok。ユーザー名を保持している人は、サーバーのログインも保持する', async () => {
    (loadRememberedUsername as jest.Mock).mockResolvedValue('taro');
    password.mockResolvedValue({ session: { username: 'taro' }, refreshToken: 'secret' });
    await expect(reloginWithPassword('taro', 'pw')).resolves.toEqual({ ok: true });
    expect(password).toHaveBeenCalledWith('taro', 'pw', true);
  });

  test('ユーザー名を保持していなければ、保持しない', async () => {
    (loadRememberedUsername as jest.Mock).mockResolvedValue(null);
    password.mockResolvedValue({ session: { username: 'taro' }, refreshToken: 'secret' });
    await reloginWithPassword('taro', 'pw');
    expect(password).toHaveBeenCalledWith('taro', 'pw', false);
  });

  test('パスワード違いなどは、その文を出す', async () => {
    (loadRememberedUsername as jest.Mock).mockResolvedValue(null);
    password.mockRejectedValue(new LoginError('ユーザー名またはパスワードが違います。'));
    await expect(reloginWithPassword('taro', 'pw')).resolves.toEqual({ ok: false, offline: false, message: 'ユーザー名またはパスワードが違います。' });
  });

  test('それ以外は、つながらなかったことにする（中身の英語の文は出さない）', async () => {
    (loadRememberedUsername as jest.Mock).mockResolvedValue(null);
    password.mockRejectedValue(new Error('Network request failed'));
    const result = await reloginWithPassword('taro', 'pw');
    expect(result).toMatchObject({ ok: false, offline: true });
    expect(JSON.stringify(result)).not.toContain('Network');
  });
});

describe('reloginWithBiometrics: いまの人の Face ID で入り直す', () => {
  test('いまの人の鍵でだけ入る', async () => {
    faceId.mockResolvedValue({ ok: true, session: { username: 'taro' } });
    await expect(reloginWithBiometrics('taro')).resolves.toEqual({ ok: true });
    // 黙って試すときは、Face ID が止まっていてもパスコードを聞かない
    expect(faceId).toHaveBeenCalledWith(null, 'taro', false);
  });

  test('シートのボタンを押したときは、Face ID が止まっていたらパスコードを聞いてよい', async () => {
    faceId.mockResolvedValue({ ok: true, session: { username: 'taro' } });
    await reloginWithBiometrics('taro', true);
    expect(faceId).toHaveBeenCalledWith(null, 'taro', true);
  });

  test('Face ID の画面を出さずに断られたら、その理由を出す（何も出さずに黙らない）', async () => {
    const message = 'Face ID の確かめの画面が出ませんでした。Face ID の登録を変えたときは、ログイン画面でパスワードでログインし直すと、また使えます。';
    faceId.mockResolvedValue({ ok: false, reason: 'refused', message });
    await expect(reloginWithBiometrics('taro')).resolves.toEqual({ ok: false, offline: false, message });
  });

  test('Face ID が止まっていたら、その理由を出す（何も出さずに黙らない）', async () => {
    const message = 'Face ID は、何度も認識できなかったため止まっています。パスコードを入れると、また使えます。';
    faceId.mockResolvedValue({ ok: false, reason: 'locked', message });
    await expect(reloginWithBiometrics('taro')).resolves.toEqual({ ok: false, offline: false, message });
  });

  test('やめた・使っていないときは、何も言わない（パスワードで入れる）', async () => {
    faceId.mockResolvedValue({ ok: false, reason: 'cancel' });
    await expect(reloginWithBiometrics('taro')).resolves.toEqual({ ok: false, offline: false, message: null });
    faceId.mockResolvedValue({ ok: false, reason: 'off' });
    await expect(reloginWithBiometrics('taro')).resolves.toEqual({ ok: false, offline: false, message: null });
  });

  test('鍵が使えなくなったときは、その理由を出す', async () => {
    const message = 'Face ID でのログインの期限が切れました。パスワードでログインしてください。';
    faceId.mockResolvedValue({ ok: false, reason: 'expired', message });
    await expect(reloginWithBiometrics('taro')).resolves.toEqual({ ok: false, offline: false, message });
  });

  test('つながらなかったときは、offline', async () => {
    faceId.mockResolvedValue({ ok: false, reason: 'offline', message: '通信できませんでした。' });
    await expect(reloginWithBiometrics('taro')).resolves.toMatchObject({ ok: false, offline: true });
  });
});

describe('reloginBiometry: シートから Face ID で入り直せるか', () => {
  test('いまの人の鍵があれば、その名前', async () => {
    (faceIdUser as jest.Mock).mockResolvedValue('taro');
    (biometry as jest.Mock).mockResolvedValue('Face ID');
    await expect(reloginBiometry('taro')).resolves.toBe('Face ID');
  });

  test('別の人の鍵しかなければ null（その人の鍵では入らない）', async () => {
    (faceIdUser as jest.Mock).mockResolvedValue('hanako');
    await expect(reloginBiometry('taro')).resolves.toBeNull();
    expect(biometry).not.toHaveBeenCalled();
  });
});
