// Face ID（Touch ID）でログインする。
//
// パスワードは保存しない。最初にパスワードでログインしたとき Cognito がくれる「更新用の鍵」（リフレッシュトークン）を、
// iPhone のキーチェーンに Face ID 付きで入れておく（expo-secure-store の requireAuthentication）。
//   - 読むときだけ、iOS が Face ID を求める（顔が合わなければ、アプリは鍵を読めない）
//   - Face ID に顔を登録し直すと、iOS がこの鍵を使えなくする（読むと「ない」か、Face ID の画面を出さずにすぐ断られる。
//     readBiometricItem）。そのときはパスワードでログインし直す（ログインすると、いまの顔で鍵を入れ直す）
//   - 鍵の期限は会社の Cognito の設定で決まる（期限が切れたら、パスワードで1回ログインすると新しい鍵になる）
//   - 顔が何度も合わないと、iOS は Face ID を止める（パスコードを入れるまで）。止まっている間は、鍵を読もうとしても
//     Face ID の画面を出さずにすぐ断られる。押して使おうとしたときは、パスコードで動くようにしてから読む（biometryLocked）
// ログインし直す流れは、パスワードの代わりに鍵を使うだけで、あとは同じ（src/auth/login.ts の loginWithRefreshToken）。
//
// Expo Go には Face ID の許可の文（NSFaceIDUsageDescription）がないので、Expo Go では使わない（出さない）。
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

import { NetworkError } from '../server/http';
import { loginWithRefreshToken, RefreshExpiredError, type CognitoPool, type LoginResult, type Session } from './login';
import { loadRememberedUsername } from './rememberedUsername';

/** 鍵を入れる場所。Face ID なしの値とは分ける（同じ場所だと Face ID 付きがうまく動かない） */
const STORE = { keychainService: 'myapp.faceid' };
const TOKEN_KEY = 'refreshToken';
/** 誰の鍵か（ユーザー名は秘密ではないので、ふつうの保存先に） */
const USER_KEY = 'faceid.username';

/**
 * 画面に出す生体認証の名前（iPhone は Face ID か Touch ID。Android は顔認証か指紋認証。
 * Android で顔と指紋の両方があるときは「生体認証」: Android は登録の有無を種類ごとには教えず、
 * 鍵を入れる側は強いものだけを受け付けるので、どちらが使えるかを言い切れない）
 */
export type Biometry = 'Face ID' | 'Touch ID' | '顔認証' | '指紋認証' | '生体認証';

/**
 * この端末で使える生体認証の名前（使えない・登録していない・Expo Go なら null）。
 * 顔でも指紋でも、しくみは同じ（鍵は、登録してある顔か指紋でしか読めない）
 */
export async function biometry(): Promise<Biometry | null> {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
    // Android: 強い生体認証（指紋・3D の顔）が登録してあること。鍵を入れる expo-secure-store は、強いものでないと鍵を作れない。
    // 弱い顔認証（カメラの2D）だけの端末に、使えないスイッチを出さないため。
    // iPhone では確かめない（Face ID・Touch ID は強い生体認証だが、試行を重ねてロックされている間は、登録してあっても
    // getEnrolledLevelAsync の値が下がり、使えるのに隠れてしまう）
    if (Platform.OS === 'android' && (await LocalAuthentication.getEnrolledLevelAsync()) < LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) {
      return null;
    }
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const finger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    if (Platform.OS === 'ios') return face ? 'Face ID' : finger ? 'Touch ID' : null;
    // Android は、部品（ハードウェア）があるかを教えるだけで、どちらを登録しているかは教えない
    if (face && finger) return '生体認証';
    return face ? '顔認証' : finger ? '指紋認証' : null;
  } catch {
    return null;
  }
}

/**
 * 顔（指）が何度も合わず、OS が生体認証を止めているか（端末のパスコードを入れるまで使えない）。
 * 止まっている間は、生体認証付きの鍵・パスワードを読もうとしても、確かめの画面を出さずにすぐ断られる
 * （押しても何も起きないように見える）。
 * iPhone: 止まっている間も「登録あり」と答えるが（isEnrolledAsync）、使えるレベルは生体認証より下がる（getEnrolledLevelAsync）。
 * Android: 強い生体認証のレベルがなければ biometry が null を返すので、名前が出ている端末ではいつも false
 */
export async function biometryLocked(): Promise<boolean> {
  try {
    if (!(await LocalAuthentication.isEnrolledAsync())) return false;
    return (await LocalAuthentication.getEnrolledLevelAsync()) < LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG;
  } catch {
    return false;
  }
}

/**
 * 止まっている生体認証を、端末のパスコードで動くようにする（使う人が押して使おうとしたときだけ。黙って試すときは出さない）。
 * パスコードは止まりを解くだけ。鍵・パスワードは、このあと顔（指）で確かめないと読めない（パスコードでは通さないまま）。できたら true
 */
export async function unlockBiometry(kind: Biometry): Promise<boolean> {
  try {
    // 止まっている間は、パスコードの画面がすぐに出る（disableDeviceFallback: false。顔の確かめは出ない）
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: `${kind} をもう一度使えるようにします`,
      cancelLabel: 'やめる',
      disableDeviceFallback: false,
    });
    if (!result.success) return false;
  } catch {
    return false;
  }
  // パスコードの画面が閉じきって、アプリが前に戻ってから読む（戻る前に読むと、Face ID の画面を出せずに断られる）
  await untilActive();
  return true;
}

/** アプリが前に出ているのを待つ（OS の確かめの画面が閉じきるまで。長くても 1 秒） */
function untilActive(): Promise<void> {
  if (AppState.currentState === 'active') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      subscription?.remove();
      clearTimeout(timer);
      resolve();
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') done();
    });
    const timer = setTimeout(done, 1000);
  });
}

/**
 * 確かめの画面を出さずに断られたとみなす早さ（ミリ秒）。画面が出れば、やめる・合わないで終わるまでに、ふつうは 1 秒近くかかる。
 * 画面を出さずに断るときは数十ミリ秒（iPhone Air・iOS 27.2 で 30 ミリ秒ほど）
 */
const NO_PROMPT_MS = 500;

/**
 * 生体認証付きの値を読んだ結果。
 * gone: 使えなくなっている（顔・指の登録が変わり、OS が「ない」と答えた） / cancel: やめた・合わなかった /
 * refused: 確かめの画面を出さずにすぐ断られた（理由は分からない。消さずに、理由を知らせる）
 */
export type BiometricRead = { ok: true; value: string } | { ok: false; reason: 'gone' | 'cancel' | 'refused' };

/**
 * 生体認証付きの値を読む（鍵・明細のパスワードで同じ。読むときに、OS が顔・指で確かめる）。
 * 確かめの画面を出さずにすぐ断られることがある: 顔の登録を変えた iPhone（それより前に入れた値は、「ない」ではなくエラー -25293 で
 * 断られる。iOS 27.2 の iPhone Air で、Face ID のボタンを押しても何も起きなかった。2026-12-16）、止まった Android、読み出しが重なったとき。
 * エラーからは見分けられない（例外の文しかない）ので、消さずに refused を返し、画面で理由を知らせる（今までは「やめた」と同じで黙っていた）。
 * 消してよいのは「ない」と答えたときだけ（gone）。使えなくなった値は、パスワードで入ったときに入れ直す（renewFaceIdToken・renewPayslipPassword）。
 * 何度も合わずに止まった iPhone も画面を出さずに断るが、それは読む前に biometryLocked で分けて、パスコードで戻すこと
 */
export async function readBiometricItem(key: string, options: SecureStore.SecureStoreOptions): Promise<BiometricRead> {
  // アプリが前に出ていないと、OS は画面を出せずに断る。それは「すぐ断られた」に数えない
  const active = AppState.currentState === 'active';
  const started = performance.now(); // 時計が直されても狂わない、単調に進む時間
  let value: string | null;
  try {
    value = await SecureStore.getItemAsync(key, { ...options, requireAuthentication: true });
  } catch {
    return { ok: false, reason: active && performance.now() - started < NO_PROMPT_MS ? 'refused' : 'cancel' };
  }
  return value ? { ok: true, value } : { ok: false, reason: 'gone' };
}

/** 止まっているときに出す文（パスコードの画面でやめたとき・黙って試したとき） */
function biometryLockedMessage(kind: Biometry): string {
  return `${kind} は、何度も認識できなかったため止まっています。パスコードを入れると、また使えます。`;
}

/** Face ID でログインできるようにしてある人（していなければ null） */
export async function faceIdUser(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(USER_KEY);
  } catch {
    return null;
  }
}

/**
 * Face ID でログインできるようにする（パスワードでログインできた直後に呼ぶ）。
 * 一度 Face ID で本人か確かめてから（初めてなら、iOS の許可の画面も出る）鍵を入れる。できたら true
 */
export async function enableFaceId(username: string, refreshToken: string, kind: Biometry): Promise<boolean> {
  const prompt = `次から ${kind} でログインします`;
  // 入れるときに端末が確かめる（Android）なら、その確かめだけにする（同じ確かめを2回続けて出さない）
  if (!saveAsksBiometrics()) {
    const check = await LocalAuthentication.authenticateAsync(biometricCheckOptions(prompt));
    if (!check.success) return false;
  }
  let saved = false;
  try {
    await saveToken(refreshToken, prompt);
    saved = true;
    await AsyncStorage.setItem(USER_KEY, username);
    return true;
  } catch (e) {
    if (__DEV__) console.log(`[faceid] NG 保存できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    // iPhone は前の鍵を消してから入れるので、どこで失敗しても使えなくする。
    // Android は、確かめの画面でやめると何も入れずに終わり、前の人の鍵がそのまま残っている（消すと、その人が使えなくなる）。
    // 鍵は入れたのに誰の鍵かを書けなかったときだけ、食い違わないように消す
    if (saved || !saveAsksBiometrics()) await disableFaceId();
    return false;
  }
}

/** Face ID でのログインをやめる（鍵を消す） */
export async function disableFaceId(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY, STORE);
  } catch {
    // 消せなくても、誰の鍵かの印を消せば使われない
  }
  try {
    await AsyncStorage.removeItem(USER_KEY);
  } catch {
    // 次に開いたとき、鍵がなければ印も消す（loginWithFaceId）
  }
}

/**
 * パスワードでログインし直したとき、Face ID を使っている同じ人なら、鍵だけ新しくする
 * （iPhone は Face ID を求めない。Android は入れるときに確かめの画面が出る。saveAsksBiometrics）
 */
export async function renewFaceIdToken(username: string, refreshToken: string): Promise<void> {
  if ((await faceIdUser()) !== username) return;
  try {
    await saveToken(refreshToken, RENEW_PROMPT);
  } catch {
    // iPhone は前の鍵を消してから入れるので、入れられなければ使えない。
    // Android は上書きなので、確かめの画面でやめても前の鍵が残っている（期限まで、そのまま使える）
    if (!saveAsksBiometrics()) await disableFaceId();
  }
}

export type FaceIdLogin =
  | { ok: true; session: Session }
  /**
   * off: Face ID を使っていない（・別の人の鍵） / cancel: やめた・顔が合わなかった /
   * locked: 何度も合わず OS が Face ID を止めている（鍵は使える。パスコードを入れると、また使える） /
   * refused: Face ID の画面を出さずにすぐ断られた（顔の登録を変えた iPhone など。鍵は消さない。パスワードで入ると入れ直す） /
   * reset: 顔の登録が変わって鍵が使えない / expired: 鍵の期限切れ / offline: つながらない・返事がない /
   * failed: それ以外の失敗（サーバーが断った・ログイン画面が読めないなど）
   */
  | { ok: false; reason: 'off' | 'cancel' | 'locked' | 'refused' | 'reset' | 'expired' | 'offline' | 'failed'; message?: string };

/**
 * Face ID で本人か確かめて、保存しておいた鍵でログインし直す。
 * unlock: 使う人が押して使おうとした（Face ID が止まっていたら、パスコードで動くようにしてから読む）。
 * 起動したとき・ログインが切れたときに黙って試すときは false（パスコードの画面を勝手に出さない。止まっていれば locked）
 */
export async function loginWithFaceId(
  knownPool: CognitoPool | null = null,
  expectedUser: string | null = null,
  unlock = false,
): Promise<FaceIdLogin> {
  const username = await faceIdUser();
  // expectedUser（画面に出ている人・前にログインしていた人）があれば、その人の鍵でだけ入る。
  // 別の人の鍵で入ると、画面の人とサーバーにログインした人が食い違う（ほかの人のデータを、その人として扱ってしまう）
  if (expectedUser !== null && username !== expectedUser) return { ok: false, reason: 'off' };
  const kind = username ? await biometry() : null;
  if (!username || !kind) return { ok: false, reason: 'off' };
  // 止まっていると、鍵を読もうとしても Face ID の画面を出さずにすぐ断られ、押しても何も起きなかった
  if ((await biometryLocked()) && !(unlock && (await unlockBiometry(kind)))) {
    return { ok: false, reason: 'locked', message: biometryLockedMessage(kind) };
  }

  const read = await readBiometricItem(TOKEN_KEY, { ...STORE, authenticationPrompt: 'ログインします' });
  // やめた・顔が合わなかった（合わずに、ここで止まったときも。次に押せば、パスコードを聞く）
  if (!read.ok && read.reason === 'cancel') return { ok: false, reason: 'cancel' };
  // 画面を出さずに断られた: 黙らずに理由を出す。鍵は消さない（パスワードでログインすると、いまの顔で入れ直す。renewFaceIdToken）
  if (!read.ok && read.reason === 'refused') {
    return {
      ok: false,
      reason: 'refused',
      message: `${kind} の確かめの画面が出ませんでした。${kind} の登録を変えたときは、ログイン画面でパスワードでログインし直すと、また使えます。`,
    };
  }
  if (!read.ok) {
    await disableFaceId();
    return { ok: false, reason: 'reset', message: `${kind} の登録が変わったので、パスワードでログインしてください。` };
  }
  const token = read.value;

  let result: LoginResult;
  try {
    const remember = (await loadRememberedUsername()) !== null;
    result = await loginWithRefreshToken(username, token, remember, knownPool);
  } catch (e) {
    if (e instanceof RefreshExpiredError) {
      await disableFaceId();
      return { ok: false, reason: 'expired', message: `${kind} でのログインの期限が切れました。パスワードでログインしてください。` };
    }
    if (__DEV__) console.log(`[faceid] NG ${e instanceof Error ? e.message : String(e)}`);
    // つながらなかった・返事がなかっただけ（ログインのまま、あとでもう一度）と、それ以外（サーバーが断った・ログイン画面が読めない
    // など。使えなくなった人を、つながらないことにしてログインのまま残さない）を分ける
    if (e instanceof NetworkError) {
      return { ok: false, reason: 'offline', message: '通信できませんでした。通信環境の良い場所で再度お試しください。' };
    }
    return { ok: false, reason: 'failed', message: 'ログインし直せませんでした。パスワードでログインしてください。' };
  }
  // 鍵が新しくなっていたら（Cognito の設定による）、新しいほうに入れ替える
  if (result.refreshToken && result.refreshToken !== token) {
    try {
      await saveToken(result.refreshToken, RENEW_PROMPT);
    } catch {
      // 入れ替えられなくても、古い鍵が期限まで使える
    }
  }
  return { ok: true, session: result.session };
}

/** 鍵を入れ替えるときの、確かめの画面の説明（入れるときに確かめる端末だけ。saveAsksBiometrics） */
const RENEW_PROMPT = 'ログインの鍵を新しくします';

/**
 * 生体認証付きの値を「入れる」ときにも、端末が生体認証を求めるか。
 * Android の expo-secure-store は、入れるたびに確かめの画面を出す（iPhone は読むときだけで、入れるときは求めない）
 */
export function saveAsksBiometrics(): boolean {
  return Platform.OS === 'android';
}

/**
 * 生体認証付きで入れる前に、本人か確かめるときの決まり（鍵・明細のパスワードで同じ）。prompt は、確かめの画面に出す説明。
 *   - 入れたものも生体認証でしか読めないので、ここもパスコードでは通さない（disableDeviceFallback）
 *   - 合わなかったときに iOS が出す「パスワードを入力」のボタンも出さない（fallbackLabel を空に）。
 *     Touch ID は指が1回合わないとこのボタンを出すが、パスコードでは通さないので、押しても何も起きずに終わってしまう
 */
export function biometricCheckOptions(prompt: string): LocalAuthentication.LocalAuthenticationOptions {
  return { promptMessage: prompt, cancelLabel: 'やめる', disableDeviceFallback: true, fallbackLabel: '' };
}

/** 生体認証付きで入れる値の決まり（鍵・明細のパスワードで同じ）。prompt は、入れるときに確かめる端末で出す説明 */
export function biometricStoreOptions(prompt: string): SecureStore.SecureStoreOptions {
  return {
    requireAuthentication: true,
    // この端末だけ（バックアップや機種変更で、ほかの端末に移らない）。
    // Face ID の登録を消す・パスコードを外すと、Face ID 付きの鍵は iOS が使えなくする
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    ...(saveAsksBiometrics() ? { authenticationPrompt: prompt } : {}),
  };
}

/**
 * 鍵を Face ID 付きで入れる。
 * iPhone: 上書きだと iOS が Face ID を求めるので、先に消してから新しく入れる。
 * Android: 入れるときに確かめの画面が出る。先に消すと、そこでやめたときに前の鍵までなくなるので、消さずに上書きする
 */
async function saveToken(token: string, prompt: string): Promise<void> {
  if (!saveAsksBiometrics()) await SecureStore.deleteItemAsync(TOKEN_KEY, STORE);
  await SecureStore.setItemAsync(TOKEN_KEY, token, { ...STORE, ...biometricStoreOptions(prompt) });
}
