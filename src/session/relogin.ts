// ログインが切れたときに、いまの画面のまま入り直す。
// まず Face ID で（使っていれば）。入り直せなければ、画面の上にシートを出して、パスワード（または Face ID）で入り直してもらう
// （シートは src/components/ReloginSheet.tsx。出すのは src/session/SessionContext.tsx の reauthenticate）。
// 書きかけの画面は、シートの下にそのまま残る。入り直すのは、いまの人だけ（別の人で入ると、画面の人とサーバーにログインした人が食い違う）。
import { biometry, faceIdUser, loginWithFaceId, type Biometry } from '../auth/faceId';
import { login, LoginError } from '../auth/login';
import { loadRememberedUsername } from '../auth/rememberedUsername';
import { NetworkError, SessionExpiredError } from '../server/http';

/**
 * 入り直した結果:
 *   ok        … 入り直せた（そのまま続ける）
 *   offline   … つながらなかった（ログインのまま。電波のよい所でもう一度）
 *   cancelled … 入り直さずにシートを閉じた（画面はそのまま。次にサーバーへ行くときに、また聞く）
 *   signedOut … ログアウトした（ログイン画面へ戻る）
 */
export type Reauth = 'ok' | 'offline' | 'cancelled' | 'signedOut';

/** 入り直さずにシートを閉じたときの失敗の文（読み込みの画面・保存の知らせに出す） */
export const LOGIN_NEEDED = 'ログインの有効期限が切れています。再度お試しいただくと、ログインし直せます。';
/** 入り直したのに、また切れていると言われたときの文（何度も聞き直さずに、失敗として出す。止まったままにしない） */
export const STILL_EXPIRED = 'ログインし直しましたが、サーバーに受け付けられませんでした。しばらくしてから再度お試しください。';

/**
 * work をして、ログインが切れていたら入り直し、もう一度だけ work をする（src/components/ui/useServerData.ts の useWithSession）。
 * 内部の口は、ログインが切れているとき最初の通信で断る（何も書かない）ので、やり直しても2回は書かない。
 * 続けられないときに投げるもの:
 *   NetworkError         … つながらない
 *   SessionExpiredError  … ログアウトした（ログイン画面へ戻るので、呼んだ側は何も出さない）
 *   Error(LOGIN_NEEDED)  … 入り直さずにシートを閉じた
 *   Error(STILL_EXPIRED) … 入り直したのに、また切れていた
 */
export async function withLogin<T>(work: () => Promise<T>, reauthenticate: () => Promise<Reauth>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof SessionExpiredError)) throw e;
    const again = await reauthenticate();
    if (again === 'offline') throw new NetworkError();
    if (again === 'signedOut') throw e;
    if (again === 'cancelled') throw new Error(LOGIN_NEEDED);
  }
  try {
    return await work();
  } catch (e) {
    if (e instanceof SessionExpiredError) throw new Error(STILL_EXPIRED);
    throw e;
  }
}

/** 入り直しの結果。message はシートに出す文（やめた・Face ID を使っていないときは null）。offline はつながらなかった */
export type Relogin = { ok: true } | { ok: false; offline: boolean; message: string | null };

/** Face ID（Touch ID・指紋）で入り直せるなら、その名前（この人の鍵がなければ null） */
export async function reloginBiometry(username: string): Promise<Biometry | null> {
  return (await faceIdUser()) === username ? biometry() : null;
}

/**
 * Face ID で入り直す（この人の鍵でだけ）。unlock: シートのボタンを押した（Face ID が止まっていたら、パスコードで動くようにする）。
 * ログインが切れたときに黙って試すときは false（止まっていれば、その理由をシートに出す）
 */
export async function reloginWithBiometrics(username: string, unlock = false): Promise<Relogin> {
  const result = await loginWithFaceId(null, username, unlock);
  if (result.ok) return { ok: true };
  const quiet = result.reason === 'cancel' || result.reason === 'off'; // やめた・使っていない（言うことはない。パスワードで入れる）
  return { ok: false, offline: result.reason === 'offline', message: quiet ? null : (result.message ?? null) };
}

/**
 * パスワードで入り直す。サーバーのログインを保持するかは、ログイン画面で決めたまま（ユーザー名を保持している人は保持する。Face ID と同じ）。
 * Face ID の鍵は入れ替えない（Android は、入れ替えるときに指紋・顔の確かめを出してしまう。古い鍵は期限まで使え、
 * 期限が切れたら、Face ID で入るときにパスワードを求める）
 */
export async function reloginWithPassword(username: string, password: string): Promise<Relogin> {
  try {
    const remember = (await loadRememberedUsername()) !== null;
    await login(username, password, remember);
    return { ok: true };
  } catch (e) {
    if (e instanceof LoginError) return { ok: false, offline: false, message: e.message };
    return { ok: false, offline: true, message: '通信できませんでした。通信環境の良い場所で再度お試しください。' };
  }
}
