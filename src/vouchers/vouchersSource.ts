// 金券（L-Connec+）を、どこから読み・どこへ書くか（L-Connec+ の API。デモは見本）。画面はここだけを使う。
//
// L-Connec+ のサインインは EZCraft のログインとは別（AWS Cognito から会社の Microsoft）。読み込みが「サインインが要る」で止まったら、
// サインインのシート（src/vouchers/vouchersSignIn.ts）を出して待ち、サインインできたら一度だけ読み直す。会議室予約と同じ形。
// 端末に残すサインイン（更新用のトークン）は、だれの（EZCraft のログインの人の）ものかと一緒に持ち、別の人が使うときは読まずに取り消す。
// サインインのあとは、入ったのが EZCraft にログインしている人か（勤怠の社員の表のメールアドレス）を確かめてから残す。
//
// 書き込み（金券をわたす・精算申請・判定）は、まだ L-Connec+ につないでいない。見本（審査用のデモ）だけが書け、
// ほかの人には画面が入口を出さない（canWriteVouchers）。
import { loadTimsMe } from '../attendance/timsSource';
import type { Session } from '../auth/login';
import { todayString } from '../core/clock';
import {
  DEMO_VOUCHER_ME,
  demoApply,
  demoApprovals,
  demoApprovers,
  demoGive,
  demoHistory,
  demoJudge,
  demoLots,
  demoNewReceipt,
  demoPendingCount,
  demoSearchPeople,
  demoSubmitApply,
  demoTransfer,
} from '../demo/demoVouchers';
import type {
  ApplyDraft,
  ApprovalItem,
  BankAccount,
  Judgment,
  Receipt,
  TransferDraft,
  VoucherApply,
  VoucherHistory,
  VoucherLot,
  VoucherPerson,
  VoucherTransfer,
} from '../models/vouchers';
import { clearCookies } from '../platform/cookies';
import { bindAccount, finishSignIn, isCallback, isSignInFrame, isSignInPage, keepSignIn, LConnectSignInRequiredError, signedInOwner, signOut, startSignIn, withEmailHint } from '../server/lconnect/client';
import { fetchApply, fetchApprovals, fetchHistory, fetchLots, fetchPendingCount, fetchTransfer, forgetMyself, myself } from '../server/lconnect/vouchers';
import { requestVouchersSignIn, settleVouchersSignIn, vouchersSignInSettled } from './vouchersSignIn';

type Options = { signal?: AbortSignal };

/** 見本を返していること（画面に「サンプルデータを表示しています」と出す）。審査用のデモだけ */
export function usesSampleVouchers(session: Session): boolean {
  return !!session.demo;
}

/** 金券をわたす・精算申請・判定ができるか。L-Connec+ への書き込みは、まだつないでいないので、見本（デモ）だけ */
export function canWriteVouchers(session: Session): boolean {
  return !!session.demo;
}

/** 書き込みがまだつながっていないときの文（入口は出さないので、ふつうは出ない） */
const NOT_CONNECTED = 'アプリからの金券の受け渡し・申請・判定には、まだ対応していません。L-Connec+ の Web 版をご利用ください。';

export type VoucherHome = { me: VoucherPerson; lots: VoucherLot[]; pending: number; history: VoucherHistory[] };

/** 最初の画面: 所有金券・判定待ちの件数・履歴 */
export async function loadVoucherHome(session: Session, options: Options = {}): Promise<VoucherHome> {
  if (session.demo) return { me: DEMO_VOUCHER_ME, lots: demoLots(), pending: demoPendingCount(), history: demoHistory() };
  return signedIn(session, async () => {
    const [me, lots, pending, history] = await Promise.all([myself(), fetchLots(options), fetchPendingCount(options), fetchHistory(0, options)]);
    return { me: me.person, lots, pending, history };
  });
}

/** 申請 1 件（なければ null） */
export async function loadApply(session: Session, id: string, options: Options = {}): Promise<VoucherApply | null> {
  if (session.demo) return demoApply(id);
  return signedIn(session, async () => fetchApply(id, (await myself()).person.id, options));
}

/** 受け取り・受け渡し 1 件（なければ null）。direction は、開いた履歴の種別（L-Connec+ の返事だけでは、どちら向きか分からない） */
export async function loadTransfer(session: Session, id: string, direction: VoucherTransfer['direction'], options: Options = {}): Promise<VoucherTransfer | null> {
  if (session.demo) return demoTransfer(id);
  return signedIn(session, () => fetchTransfer(id, direction, options));
}

/** 自分が判定する申請（decided: 判定済み） */
export async function loadApprovals(session: Session, decided: boolean, options: Options = {}): Promise<ApprovalItem[]> {
  if (session.demo) return demoApprovals(decided);
  return signedIn(session, () => fetchApprovals(decided, options));
}

/** 金券をわたす・申請の入力に要るもの: 所有金券・自分・承認者・振込先口座 */
export type VoucherFormBase = { me: VoucherPerson; lots: VoucherLot[]; approvers: { first: VoucherPerson | null; final: VoucherPerson }; bankAccounts: BankAccount[] };

export async function loadVoucherFormBase(session: Session, _options: Options = {}): Promise<VoucherFormBase> {
  if (!session.demo) throw new Error(NOT_CONNECTED);
  return { me: DEMO_VOUCHER_ME, lots: demoLots(), approvers: demoApprovers(), bankAccounts: ['給与口座'] };
}

/** 社員を名前・部署で探す（わたす相手・被配分者・第１承認者を選ぶ） */
export async function searchVoucherPeople(session: Session, text: string, _signal?: AbortSignal): Promise<VoucherPerson[]> {
  return session.demo ? demoSearchPeople(text) : [];
}

/** 金券をわたす（lots は入力の画面に出した並び。金額はこの並び） */
export async function giveVouchers(session: Session, draft: TransferDraft, lots: readonly VoucherLot[]): Promise<void> {
  if (!session.demo) throw new Error(NOT_CONNECTED);
  demoGive(draft, lots);
}

/** 金券精算を申請する */
export async function submitApply(session: Session, draft: ApplyDraft): Promise<void> {
  if (!session.demo) throw new Error(NOT_CONNECTED);
  demoSubmitApply(draft);
}

/** 申請を判定する（承認・差し戻し） */
export async function judgeApply(session: Session, id: string, judgment: Judgment, comment: string): Promise<void> {
  if (!session.demo) throw new Error(NOT_CONNECTED);
  demoJudge(id, judgment, comment);
}

/** 領収書を足す（見本: 作り物の領収書。写真・ファイルの選択と S3 への送りは、書き込みをつなぐときに作る） */
export async function addReceipt(session: Session, date: string, amount: number): Promise<Receipt> {
  if (!session.demo) throw new Error(NOT_CONNECTED);
  return demoNewReceipt(date, amount);
}

// ---- サインイン ----

/** 読み込みでサインインのシートを閉じたときの文（画面は、この文の失敗に「サインイン」の押し手を出す） */
export const VOUCHERS_SIGN_IN_NEEDED = 'L-Connec+ へのサインインが必要です。';

/** サインインしたのが、EZCraft にログインしている人と別の人だった */
const WRONG_ACCOUNT = 'EZCraft にログインしている人と別のアカウントで、L-Connec+ にサインインしました。ご自身の Microsoft アカウントでサインインしてください。';

/** L-Connec+ を読む。サインインが要れば、シートを出して待ち、サインインできたら一度だけ読み直す */
async function signedIn<T>(session: Session, work: () => Promise<T>): Promise<T> {
  await vouchersSignInSettled();
  await bindAccount(session.username); // 端末に残っているのが別の人のものなら、取り消して消す
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof LConnectSignInRequiredError)) throw e;
    if ((await requestVouchersSignIn()) !== 'ok') throw new LConnectSignInRequiredError(VOUCHERS_SIGN_IN_NEEDED);
    return work();
  }
}

/** サインインのシートで開く URL（Cognito の画面。そこから会社の Microsoft へ送られる） */
export function startVouchersSignIn(): Promise<string> {
  return startSignIn();
}

/** サインインの WebView が、戻り先（サインインが済んだ・断られた）に移ろうとしているか（開かずに止め、finishVouchersSignIn に渡す） */
export function reachedVouchersCallback(url: string): boolean {
  return isCallback(url);
}

/** サインインの WebView が開いてよい画面か（Cognito と Microsoft のサインインの画面。ほかは、端末のブラウザーで開く） */
export function allowedInVouchersSignIn(url: string): boolean {
  return isSignInPage(url);
}

/** サインインの画面が中に埋め込む枠（iframe）を読んでよいか（Microsoft のサインインの仕組みのものだけ） */
export function allowedFrameInVouchersSignIn(url: string): boolean {
  return isSignInFrame(url);
}

/**
 * Microsoft のサインインの入口（Cognito から送られる、SAML の要求を載せた GET）に移ろうとしている URL に、会社のメールアドレスを
 * 付けたもの（入口でない・付けられなければ、そのまま）。シートは、違えば移るのをやめて、こちらを開く（会議室予約と同じく、
 * 入れるのはパスワードだけにする）
 */
export function vouchersSignInWithHint(url: string, email: string): string {
  return withEmailHint(url, email);
}

/** EZCraft にログインしている人の会社のメールアドレス（勤怠の社員の表。分からなければ空）。サインインの画面に渡し、サインインした人と比べる */
export async function expectedEmail(session: Session): Promise<string> {
  try {
    return (await loadTimsMe(session, todayString())).email.trim().toLowerCase();
  } catch {
    return '';
  }
}

/**
 * サインインを終える（WebView が戻り先に着いた URL を渡す）: コードをトークンに替え、入ったのが EZCraft にログインしている人かを
 * L-Connec+ の自分のメールアドレスで確かめてから、端末に残す。別の人なら、取り消して投げる。
 * どちらかのメールアドレスが分からなければ比べない（このシートで本人が Microsoft にサインインしたものとして使う）
 */
export async function finishVouchersSignIn(session: Session, url: string): Promise<void> {
  await bindAccount(session.username);
  await finishSignIn(session.username, url);
  forgetMyself();
  try {
    const [found, expected] = await Promise.all([myself(), expectedEmail(session)]);
    if (expected && found.email && found.email.toLowerCase() !== expected) throw new Error(WRONG_ACCOUNT);
  } catch (e) {
    forgetMyself();
    await signOut();
    throw e;
  }
  await keepSignIn();
}

/**
 * EZCraft からログアウトしたとき（src/session/SessionContext.tsx の signOut）: 覚えていた自分を忘れ、出していたシートを閉じる。
 * 使う人がログアウトしたときは、L-Connec+ からもサインアウトする（更新用のトークンを取り消して消す。Cognito と Microsoft の画面の
 * クッキーは、会議室予約のログアウトと一緒に、端末のクッキーごと消える）。ログインが切れて戻るときは残す（同じ人が入り直したら使う）
 */
export function forgetVouchers(options: { byUser: boolean }): void {
  settleVouchersSignIn('cancel');
  forgetMyself();
  if (options.byUser) void signOut();
}

/**
 * アプリにログインする前に呼ぶ（src/session/SessionContext.tsx の prepareLogin）。この端末の L-Connec+ のサインインが別の人のもの
 * （ログアウトせずにログインが切れた）なら、取り消して消し、端末のクッキー（Cognito と Microsoft のサインインの記録）もすべて消す
 */
export async function vouchersBeforeLogin(username: string): Promise<void> {
  const owner = await signedInOwner();
  if (owner === null || owner === username) return;
  forgetMyself();
  await signOut();
  await clearCookies();
}
