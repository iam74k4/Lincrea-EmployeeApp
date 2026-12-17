// 会議室予約を、どこから読み・どこへ書くか（CoCoToru の API。デモは見本）。画面はここだけを使う。
//
// CoCoToru のサインインは EZCraft のログインとは別（SAML で Microsoft）。読み込みが「サインインが要る」で止まったら、
// サインインのシート（src/rooms/roomsSignIn.ts）を出して待ち、サインインできたら一度だけ読み直す（書き込みも同じ）。
//
// 端末の CoCoToru のサインインは、だれのものかを覚える（rooms.account）。使う人がアプリからログアウトしたときと、
// 別の人がアプリにログインする前は、端末のクッキーをすべて消してもらう（src/session/linkedAccounts.ts。前の人の CoCoToru・SSO・
// Microsoft のサインインを残さない。iOS の WebView は、アプリの通信のクッキーを写して始まるので、WebView の保存域を新しくするだけでは残る）。
// 消せなかったときは、CoCoToru からのログアウトが済んだと確かめられるまで、CoCoToru を読まない・書かない。
// サインインのあとは、入ったのがサインインに使ったメールアドレスの人かを確かめるまで読まない（確かめる前に閉じたら、次に読む前に確かめる）。
import AsyncStorage from '@react-native-async-storage/async-storage';

import { loadTimsMe } from '../employee/employeeSource';
import type { Session } from '../auth/login';
import { todayString } from '../core/clock';
import {
  answerDemoCheckin,
  cancelDemoReservation,
  createDemoReservation,
  DEMO_ROOM_RULES,
  DEMO_ROOMS,
  DEMO_SITES,
  demoCheckins,
  demoMyReservations,
  demoReservation,
  demoReservationsOn,
  demoRoomReservations,
  updateDemoReservation,
} from '../demo/demoRooms';
import type { CheckinAnswer, CheckinItem, Reservation, ReservationDraft, Room, RoomRules, RoomSite } from '../models/rooms';
import { SignInDeclinedError } from '../server/http';
import { fetchCheckins, sendCheckinAnswer } from '../server/cocotoru/checkin';
import { finishSignIn, isSignInFrame, isSignInPage, landedOnCoCoToru, logout, SignInRequiredError, startSignIn, WrongAccountError, type SignInStart } from '../server/cocotoru/client';
import {
  cancelRoomReservation,
  createRoomReservation,
  fetchMyReservations,
  fetchReservation,
  fetchRoomDay,
  fetchRoomsBase,
  fetchSiteDay,
  forgetRoomsBase,
  updateRoomReservation,
} from '../server/cocotoru/rooms';
import { forgetRecentTitles } from './recentTitles';
import { byTime, checkinProblem } from './roomRules';
import { requestRoomsSignIn, roomsSignInSettled, settleRoomsSignIn } from './roomsSignIn';
import { accountsSettled, type LinkedAccount } from '../session/linkedAccounts';

type Options = { signal?: AbortSignal };

/** 見本を返していること（画面に「サンプルデータです」と出す）。審査用のデモだけ */
export function usesSampleRooms(session: Session): boolean {
  return !!session.demo;
}

export type RoomsBase = { sites: RoomSite[]; rooms: Room[]; rules: RoomRules };

/** 拠点・会議室・予約の決まり（画面を開いたときに読む） */
export async function loadRoomsBase(session: Session, _options: Options = {}): Promise<RoomsBase> {
  if (session.demo) return { sites: DEMO_SITES, rooms: DEMO_ROOMS, rules: DEMO_ROOM_RULES };
  return signedIn(session, () => fetchRoomsBase());
}

/** 拠点の、その日の予約 */
export async function loadSiteDay(session: Session, siteId: string, date: string, options: Options = {}): Promise<Reservation[]> {
  const list = session.demo ? demoReservationsOn(siteId, date) : await signedIn(session, () => fetchSiteDay(siteId, date, options));
  return list.sort(byTime);
}

/** 会議室の、その日の予約 */
export async function loadRoomDay(session: Session, roomId: string, date: string, options: Options = {}): Promise<Reservation[]> {
  const list = session.demo ? demoRoomReservations(roomId, date) : await signedIn(session, () => fetchRoomDay(roomId, date, options));
  return list.sort(byTime);
}

/** 自分の予約（日付・時刻の順） */
export async function loadMyReservations(session: Session, options: Options = {}): Promise<Reservation[]> {
  const list = session.demo ? demoMyReservations() : await signedIn(session, () => fetchMyReservations(todayString(), options));
  return list.sort(byTime);
}

/** 予約 1 件（なければ null: 取り消された・ほかの人が消した） */
export async function loadReservation(session: Session, id: string, options: Options = {}): Promise<Reservation | null> {
  if (session.demo) return demoReservation(id);
  return signedIn(session, () => fetchReservation(id, options));
}

// 書き込み（入力は画面で確かめ済みのこと。重なり・期間の外は、CoCoToru も断る）

/** 予約する（主催者は自分） */
export async function createReservation(session: Session, draft: ReservationDraft): Promise<void> {
  if (session.demo) createDemoReservation(draft);
  else await signedIn(session, () => createRoomReservation(draft), true);
}

/** 予約を変える */
export async function updateReservation(session: Session, id: string, draft: ReservationDraft): Promise<void> {
  if (session.demo) updateDemoReservation(id, draft);
  else await signedIn(session, () => updateRoomReservation(id, draft), true);
}

/** 予約を取り消す（CoCoToru では削除。予約は残らない） */
export async function cancelReservation(session: Session, id: string): Promise<void> {
  if (session.demo) cancelDemoReservation(id);
  else await signedIn(session, () => cancelRoomReservation(id), true);
}

// ---- チェックイン・利用確認（CoCoToru の「リマインド・チェックイン一覧」。src/server/cocotoru/checkin.ts） ----

/** いまチェックイン・利用確認ができる自分の予約（始まる順。いつ出るかは CoCoToru の管理者の設定で決まる） */
export async function loadCheckins(session: Session, options: Options = {}): Promise<CheckinItem[]> {
  if (session.demo) return demoCheckins();
  return signedIn(session, () => fetchCheckins(options));
}

/**
 * チェックイン・利用確認に答える（チェックイン・確定する・取消。取消は予約を取り消す）。
 * 送る直前に一覧を読み直し、まだ答えられるもので、答えがその種類に合うときだけ送る（受付時間を過ぎたもの・済んだものには送らない）
 */
export async function answerCheckin(session: Session, id: string, answer: CheckinAnswer): Promise<void> {
  const check = (list: readonly CheckinItem[]) => {
    const problem = checkinProblem(list, id, answer);
    if (problem) throw new Error(problem);
  };
  if (session.demo) {
    check(demoCheckins());
    answerDemoCheckin(id, answer);
    return;
  }
  await signedIn(
    session,
    async () => {
      check(await fetchCheckins());
      await sendCheckinAnswer(id, answer);
    },
    true,
  );
}

// ---- サインイン ----

/** 読み込みでサインインのシートを閉じたときの文（SignInDeclinedError で投げる。画面は、その種類の失敗に「サインイン」の押し手を出す） */
export const ROOMS_SIGN_IN_NEEDED = 'CoCoToru へのサインインが必要です。';

/**
 * 端末の CoCoToru のサインインが、だれのものか（だれの EZCraft のログインで、どの SSO のユーザー名か）。
 * userId は、次のサインインで送る見込み（サインインが済んだものだけ）。signedOut は、その人がアプリからログアウトしたが、
 * CoCoToru からのログアウトがまだ確かめられていないこと。pending は、サインインを始めたが、入ったのがその人か
 * （値は、サインインに使ったメールアドレス）をまだ確かめていないこと。秘密ではないので AsyncStorage（src/auth/rememberedUsername.ts と同じ）
 */
type RoomsAccount = { owner: string; userId: string; signedOut?: boolean; pending?: string };

const ACCOUNT_KEY = 'rooms.account';

async function loadAccount(): Promise<RoomsAccount | null> {
  try {
    const text = await AsyncStorage.getItem(ACCOUNT_KEY);
    const value: unknown = text ? JSON.parse(text) : null;
    if (value && typeof value === 'object' && typeof (value as RoomsAccount).owner === 'string' && typeof (value as RoomsAccount).userId === 'string') return value as RoomsAccount;
  } catch {
    // 読めなければ、覚えていないことにする
  }
  return null;
}

async function saveAccount(account: RoomsAccount | null): Promise<void> {
  try {
    if (account) await AsyncStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
    else await AsyncStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // 覚えられなくても、サインインは止めない
  }
}

/** この EZCraft のログインで確かめたか（アプリを開いているあいだ覚える） */
let checkedOwner: string | null = null;

let leaving: Promise<boolean> | null = null;

/** CoCoToru からログアウトし、済んだと確かめられたら覚えていたアカウントを消す。済んだか（同時に呼ばれたら 1 つにまとめる） */
function leaveRooms(): Promise<boolean> {
  leaving ??= (async () => {
    try {
      forgetRoomsBase();
      const done = await logout();
      if (done) await saveAccount(null);
      return done;
    } finally {
      leaving = null;
    }
  })();
  return leaving;
}

/** 前の人の CoCoToru のサインインを終えられなかった（ログアウトを確かめられなかった）。このあいだは読まない・書かない */
const NOT_SIGNED_OUT = '前回の CoCoToru のサインインを終了できませんでした。通信環境の良い場所で再度お試しください。';

/**
 * 端末の CoCoToru のサインインが、いまの人のものか確かめる。前にこの端末でサインインした別の人のもの
 * （端末のクッキーを消せないまま、別の人がログインした）や、アプリからログアウトしたあとのものなら、CoCoToru からログアウトしてから読む。
 * サインインのシートを出しているあいだは、閉じるまで待つ。本人と確かめる前に終わったサインインは、ここで確かめる。
 * ログアウト・本人を確かめられなければ投げる（前の人・別の人のまま読んだり書いたりしない）
 */
async function ensureOwner(session: Session): Promise<void> {
  if (checkedOwner === session.username) return;
  await accountsSettled(); // アプリからのログアウトに続く、CoCoToru からのログアウトとクッキーの消去
  await roomsSignInSettled();
  if (checkedOwner === session.username) return; // シートで確かめた
  await leaveIfNotOwner(session);
  const account = await loadAccount();
  if (account?.pending !== undefined) await settlePending(session, account.pending, account.userId);
  checkedOwner = session.username;
}

/** 前の人の・ログアウト待ちの CoCoToru のサインインなら、ログアウトする（確かめられなければ投げる） */
async function leaveIfNotOwner(session: Session): Promise<void> {
  const account = await loadAccount();
  if (account && (account.owner !== session.username || account.signedOut)) {
    if (!(await leaveRooms())) throw new Error(NOT_SIGNED_OUT);
  }
}

/**
 * 本人と確かめる前に終わったサインイン（確かめる前にシートを閉じた・確かめられなかった）を確かめる。
 * 入ったのが pending（サインインに使ったメールアドレス）の人なら覚える。入っていなければ（Microsoft の画面で閉じた）印だけ消す。
 * 別の人なら、その人の CoCoToru からログアウトする（できなければ投げる）。つながらなければ投げる（確かめるまで読まない）
 */
async function settlePending(session: Session, pending: string, known: string): Promise<void> {
  try {
    await finishSignIn(pending, { recheck: false });
    await saveAccount({ owner: session.username, userId: pending });
  } catch (e) {
    if (e instanceof SignInRequiredError) await saveAccount({ owner: session.username, userId: known });
    else if (e instanceof WrongAccountError) {
      await saveAccount(e.signedOut ? null : { owner: session.username, userId: '', signedOut: true });
      if (!e.signedOut) throw new Error(NOT_SIGNED_OUT);
    } else throw e;
  }
}

/**
 * アプリにログインする前（src/session/linkedAccounts.ts の prepareAccounts。前のログアウトの始末は済んでいる）。
 * この端末で CoCoToru にサインインしたのが別の人（ログアウトせずにログインが切れた）か、その人のログアウトを確かめられなかったなら、
 * 端末のクッキーをすべて消してもらう（つながない）。消せなければ、アカウントは覚えたまま（読む前に ensureOwner がログアウトする）
 */
async function roomsBeforeLogin(username: string): Promise<boolean> {
  const account = await loadAccount();
  if (!account || (account.owner === username && !account.signedOut)) return false;
  forgetRoomsBase();
  checkedOwner = null;
  return true;
}

/** CoCoToru を読む。サインインが要れば、シートを出して待ち、サインインできたら一度だけ読み直す */
async function signedIn<T>(session: Session, work: () => Promise<T>, write = false): Promise<T> {
  await ensureOwner(session);
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof SignInRequiredError)) throw e;
    // シートを閉じた: 読み込みなら「サインインが要る」の失敗（画面は「サインイン」の押し手を出す）、書き込みなら、書いていないと知らせる
    if ((await requestRoomsSignIn()) !== 'ok') throw write ? new SignInRequiredError(NOT_SAVED) : new SignInDeclinedError(ROOMS_SIGN_IN_NEEDED);
    return work();
  }
}

/** 書き込みでサインインのシートを閉じたとき（書いていない。サインインが要るときは、CoCoToru が受け付ける前に断っている） */
const NOT_SAVED = 'CoCoToru にサインインしていないため、処理できませんでした。';

/**
 * サインインに使う SSO のユーザー名（会社のメールアドレス）の見込み: いまの人が前にサインインできたもの、なければ勤怠の社員の表のメールアドレス。
 * 分からなければ空（シートで入力してもらう）
 */
export async function suggestedRoomsUserId(session: Session): Promise<string> {
  const account = await loadAccount();
  if (account && account.owner === session.username && account.userId) return account.userId;
  try {
    return (await loadTimsMe(session, todayString())).email.trim();
  } catch {
    return ''; // 勤怠の社員の表にいない・読めない
  }
}

/**
 * サインインを始める（SSO のユーザー名を送る）。Microsoft の画面で確かめるなら、その URL を返す。
 * 前の人の・ログアウト待ちのサインインが残っていれば、先にログアウトする（できなければ投げる）。
 * 送る前に、端末の CoCoToru のサインインがいまの人のもので、本人の確認がまだ（pending）だと覚える（SSO・CoCoToru のクッキーを受け取り始めるので）。
 * 確かめるまで読まない。メールアドレスは、本人と確かめてから覚える（違うメールアドレスを、次の見込みにしない）
 */
export async function startRoomsSignIn(session: Session, userId: string): Promise<SignInStart> {
  if (session.demo) throw new Error(DEMO_NO_SIGN_IN);
  await accountsSettled();
  await leaveIfNotOwner(session);
  const account = await loadAccount();
  const known = account && account.owner === session.username ? account.userId : '';
  checkedOwner = null;
  await saveAccount({ owner: session.username, userId: known, pending: userId.trim() });
  return startSignIn(userId);
}

/** 審査用のデモでは、サインインのシートは出ない（読み書きはすべて見本）。万一呼ばれても、CoCoToru には何も送らない */
const DEMO_NO_SIGN_IN = '審査用のデモでは、CoCoToru にサインインしません。';

/** サインインの WebView が CoCoToru の画面に着いたか（着いたら、Microsoft でのサインインが済んだ） */
export function reachedRooms(url: string): boolean {
  return landedOnCoCoToru(url);
}

/** サインインの WebView が開いてよい画面か（CoCoToru・SSO・Microsoft のサインインの画面。ほかは、端末のブラウザーで開く） */
export function allowedInRoomsSignIn(url: string): boolean {
  return isSignInPage(url);
}

/** サインインの画面が中に埋め込む枠（iframe）を読んでよいか（Microsoft のサインインの仕組みのものだけ。ほかは読まない） */
export function allowedFrameInRoomsSignIn(url: string): boolean {
  return isSignInFrame(url);
}

/**
 * サインインを終えたあとに呼ぶ（アプリの通信で CoCoToru に入れるか、入ったのが userId の人かを確かめる）。
 * 確かめられたら、userId を次の見込みとして覚える。別の人だったら、その人の CoCoToru からログアウトして投げる
 * （ログアウトを確かめられなければ、次に読む前にもう一度ログアウトする）
 */
export async function confirmRoomsSignIn(session: Session, userId: string): Promise<void> {
  if (session.demo) throw new Error(DEMO_NO_SIGN_IN);
  forgetRoomsBase();
  try {
    await finishSignIn(userId);
  } catch (e) {
    if (e instanceof WrongAccountError) {
      if (e.signedOut) await saveAccount(null);
      else await saveAccount({ owner: session.username, userId: '', signedOut: true });
      checkedOwner = null;
      throw e;
    }
    if (e instanceof SignInRequiredError) throw new Error('サインインを確認できませんでした。再度お試しください。');
    throw e;
  }
  await saveAccount({ owner: session.username, userId: userId.trim() });
  checkedOwner = session.username;
}

/**
 * EZCraft からログアウトしたとき（src/session/linkedAccounts.ts の signOutAccounts）: 覚えていた拠点・会議室を忘れ、出していたシートを閉じる。
 * 使う人がログアウトしたときは、最近使った件名を消し、CoCoToru からもログアウトする（SSO の印も消え、次は Microsoft でサインインし直す）。
 * そのあと session/ が端末のクッキーをすべて消す（EZCraft のログインのクッキーも。前の人の Microsoft のサインインを端末に残さない）。
 * 先に「ログアウト待ち」と覚えてから送るので、ログアウトもクッキーを消すこともできなければ、次にだれかが読む前にもう一度ログアウトする
 */
export async function forgetRooms(options: { byUser: boolean }): Promise<void> {
  forgetRoomsBase();
  settleRoomsSignIn('cancel');
  checkedOwner = null;
  if (!options.byUser) return;
  void forgetRecentTitles(); // 最近使った件名も、端末に残さない
  const account = await loadAccount();
  if (account) {
    await saveAccount({ ...account, signedOut: true });
    await leaveRooms(); // CoCoToru・Microsoft からログアウトする（済めば、覚えていたアカウントを消す）
  }
}

/** アプリのログイン・ログアウトに合わせた、CoCoToru のサインインの始末（つなぐのは app/_layout.tsx） */
export const roomsAccount: LinkedAccount = {
  beforeLogin: roomsBeforeLogin,
  signOut: (byUser) => forgetRooms({ byUser }),
  // ログアウトを確かめられなくても、端末のクッキーを消せれば、この端末から前の人として入ることはできない
  cookiesCleared: () => saveAccount(null),
};
