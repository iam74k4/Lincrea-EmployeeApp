// 金券（L-Connec+）を、どこから読み・どこへ書くか（L-Connec+ の API。デモは見本）。画面はここだけを使う。
//
// L-Connec+ のサインインは EZCraft のログインとは別（AWS Cognito から会社の Microsoft）。読み込みが「サインインが要る」で止まったら、
// サインインのシート（src/vouchers/vouchersSignIn.ts）を出して待ち、サインインできたら一度だけ読み直す。会議室予約と同じ形。
// 端末に残すサインイン（更新用のトークン）は、だれの（EZCraft のログインの人の）ものかと一緒に持ち、別の人が使うときは読まずに取り消す。
// サインインのあとは、入ったのが EZCraft にログインしている人か（勤怠の社員の表のメールアドレス）を確かめてから残す。
//
// 書き込み（金券をわたす・精算申請・判定）も L-Connec+ に送る（Web 版と同じ口・同じ本文。src/server/lconnect/vouchers.ts）。
// 領収書の写真は、選んだときに L-Connec+ の置き場（S3）へ送り、申請には置いた名前を送る（Web 版と同じ）。
// 審査用のデモは、見本だけを変える（サーバーには何も送らない）。
// 社員を選ぶときのかなは、EZCraft（勤怠 TiMS）の社員の表から、社員番号で引く（L-Connec+ の社員の一覧には、かながない）。
// 被配分者をまとめて選ぶ組織（本部・ブロック・チーム）も、EZCraft（勤怠 TiMS）の組織の木と社員の所属から作る。
import { loadTimsMe, NotInTimsError } from '../employee/employeeSource';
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
  demoPhotoReceipt,
  DEMO_RANKS,
  DEMO_UNITS,
  DEMO_READINGS,
  demoPendingCount,
  demoPeople,
  demoSubmitApply,
  demoTransfer,
} from '../demo/demoVouchers';
import type {
  ApplyDraft,
  ApprovalItem,
  Approver,
  BankAccount,
  Judgment,
  Receipt,
  TransferDraft,
  VoucherApply,
  VoucherHistory,
  VoucherLot,
  VoucherPerson,
  VoucherRank,
  VoucherTransfer,
  VoucherUnit,
} from '../models/vouchers';
import { openFile, readBytes, saveIncomingBytes } from '../platform/files';
import type { PickedPhoto } from '../platform/photos';
import { fetchEmployeeRanks } from '../server/ezcraft/ranks';
import { fetchOrgUnits } from '../server/ezcraft/tims/orgUnits';
import { fetchEmployeeReadings } from '../server/ezcraft/tims/readings';
import { serverFetch, SignInDeclinedError } from '../server/http';
import { bindAccount, finishSignIn, isCallback, isSignInFrame, isSignInPage, keepSignIn, LConnectSignInRequiredError, signedInOwner, signOut, startSignIn, withEmailHint } from '../server/lconnect/client';
import { forgetAwsKeys, putReceipt, receiptUrl } from '../server/lconnect/receipts';
import {
  fetchApply,
  fetchApprovals,
  fetchHistory,
  fetchLots,
  fetchPendingCount,
  fetchRoute,
  fetchTransfer,
  forgetMyself,
  listMembers,
  myself,
  preloadMembers,
  sendApply,
  sendJudgment,
  sendTransfer,
} from '../server/lconnect/vouchers';
import { searchPeople, searchUnits, type UnitFound } from './peopleSearch';
import { asksOnline, judgmentProblem, needsDateReason, needsSoloReason, transferProblem } from './voucherRules';
import { requestVouchersSignIn, settleVouchersSignIn, vouchersSignInSettled } from './vouchersSignIn';
import type { LinkedAccount } from '../session/linkedAccounts';

type Options = { signal?: AbortSignal };

/** 見本を返していること（画面に「サンプルデータを表示しています」と出す）。審査用のデモだけ */
export function usesSampleVouchers(session: Session): boolean {
  return !!session.demo;
}

/** 金券をわたす・精算申請・判定ができるか（L-Connec+ にも、見本にも書ける） */
export function canWriteVouchers(_session: Session): boolean {
  return true;
}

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
  return signedIn(session, () => fetchApprovals(decided, 0, options));
}

/**
 * 履歴の続き（offset は続きの位置。useMoreItems の nextOffset。0 件が返ったら終わり）。
 * 審査用のデモは、はじめの 1 回で全部を出している
 */
export async function loadMoreHistory(session: Session, offset: number): Promise<VoucherHistory[]> {
  if (session.demo) return [];
  return signedIn(session, () => fetchHistory(offset));
}

/** 判定する申請の続き（loadMoreHistory と同じ） */
export async function loadMoreApprovals(session: Session, decided: boolean, offset: number): Promise<ApprovalItem[]> {
  if (session.demo) return [];
  return signedIn(session, () => fetchApprovals(decided, offset));
}

/**
 * 金券をわたす・申請の入力に要るもの: 自分・所有金券・承認者（L-Connec+ の承認の経路）・選べる振込先口座と、初めに選んでおく口座
 */
export type VoucherFormBase = { me: VoucherPerson; lots: VoucherLot[]; approvers: Approver[]; bankAccounts: BankAccount[]; bankAccount: BankAccount };

export async function loadVoucherFormBase(session: Session, options: Options = {}): Promise<VoucherFormBase> {
  if (session.demo) return { me: DEMO_VOUCHER_ME, lots: demoLots(), approvers: demoApprovers(), bankAccounts: ['給与口座'], bankAccount: '給与口座' };
  void readingsOf(session); // 社員を選ぶ前に、かなを読み始めておく
  return signedIn(session, async () => {
    // 社員の一覧もここで読んでおく（探すときは、社員を探すシートの中なので、サインインのシートを出せない）
    const [me, lots, approvers] = await Promise.all([myself(), fetchLots(options), fetchRoute(), preloadMembers()]);
    return { me: me.person, lots, approvers, bankAccounts: me.bankAccounts, bankAccount: me.defaultBankAccount };
  });
}

/** 社員を探す途中でサインインが要ることになったときの文（探すシートの上には、サインインのシートを出せない） */
const SEARCH_SIGN_IN_NEEDED = 'L-Connec+ へのサインインが必要です。入力画面を開き直してください。';

/**
 * 社員を名前・かな・社員番号・部署で探す（わたす相手・被配分者・承認者を選ぶ。決まりは src/vouchers/peopleSearch.ts）。
 * role が approver なら、Web 版と同じく、承認者に選べる職位の人だけ。自分と exclude（選んである人）は出さない。
 * 呼ぶのは社員を探すシートの中なので、サインインが要っても、サインインのシートは出さない（iPhone は、シートの上に別のシートを
 * 出せず、待ちが解けなくなる）。社員の一覧は、入力の画面を開くときに読んである（loadVoucherFormBase）
 */
export async function searchVoucherPeople(
  session: Session,
  text: string,
  options: { role?: 'anyone' | 'approver'; exclude?: readonly string[] } = {},
): Promise<VoucherPerson[]> {
  if (session.demo) return searchPeople(demoPeople(), text, { readings: DEMO_READINGS, me: DEMO_VOUCHER_ME, exclude: options.exclude });
  const [[people, mine], readings] = await Promise.all([
    signedIn(session, () => Promise.all([listMembers(options.role ?? 'anyone'), myself()]), { sheet: false }),
    readingsSoon(session),
  ]);
  return searchPeople(people, text, { readings, me: mine.person, exclude: options.exclude });
}

/** 社員のかな（社員番号 → かな）。ログインしている人ごとに一度だけ読む。読めなかったら、そのときを覚える */
type Readings = { user: string; asked: Promise<ReadonlyMap<string, string>>; failedAt: number | null };
let readings: Readings | null = null;

/** かなを読めなかったあと、読み直すまでの間（探すたびに EZCraft を読まない） */
const READINGS_RETRY_MS = 5 * 60_000;
/** 探すときに、かなを待つ長さ（間に合わなければ、かななしで探す。かなは、なくても探せる） */
const READINGS_WAIT_MS = 1_500;
const NO_READINGS: ReadonlyMap<string, string> = new Map();

/** かなを読む（読めなければ、かななしで探す。しばらくしてから読み直す） */
function readingsOf(session: Session): Promise<ReadonlyMap<string, string>> {
  const failed = readings?.failedAt ?? null;
  if (readings?.user !== session.username || (failed !== null && Date.now() - failed > READINGS_RETRY_MS)) {
    const entry: Readings = { user: session.username, asked: Promise.resolve(NO_READINGS), failedAt: null };
    entry.asked = fetchEmployeeReadings().catch((): ReadonlyMap<string, string> => {
      entry.failedAt = Date.now();
      return NO_READINGS;
    });
    readings = entry;
  }
  return readings.asked;
}

/** 探すときのかな（少しだけ待つ。EZCraft が遅い・止まっているときも、探す結果をすぐ出す） */
function readingsSoon(session: Session): Promise<ReadonlyMap<string, string>> {
  return soon(readingsOf(session), NO_READINGS);
}

/** asked を READINGS_WAIT_MS だけ待つ。間に合わなければ late */
function soon<T>(asked: Promise<T>, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(late), READINGS_WAIT_MS);
  });
  return Promise.race([asked, wait]).finally(() => clearTimeout(timer));
}

/** 組織の単位（本部・ブロック・チーム）。ログインしている人ごと・日ごとに一度だけ読む。読めなかったら、そのときを覚える */
let units: { user: string; day: string; asked: Promise<readonly VoucherUnit[]>; failedAt: number | null } | null = null;
const NO_UNITS: readonly VoucherUnit[] = [];

/** 組織の単位を読む（読めなければ、まとめて選ぶ行を出さない。しばらくしてから読み直す） */
function unitsOf(session: Session): Promise<readonly VoucherUnit[]> {
  const day = todayString();
  const failed = units?.failedAt ?? null;
  if (units?.user !== session.username || units.day !== day || (failed !== null && Date.now() - failed > READINGS_RETRY_MS)) {
    const entry: NonNullable<typeof units> = { user: session.username, day, asked: Promise.resolve(NO_UNITS), failedAt: null };
    entry.asked = fetchOrgUnits(day).catch((): readonly VoucherUnit[] => {
      entry.failedAt = Date.now();
      return NO_UNITS;
    });
    units = entry;
  }
  return units.asked;
}

/** 精算申請の入力を開いたときに、組織の単位を読み始めておく（被配分者を探すシートを開いたときに、すぐ出せるように） */
export function preloadVoucherUnits(session: Session): void {
  if (!session.demo) void unitsOf(session);
}

/**
 * 被配分者をまとめて選ぶ組織（本部・ブロック・チーム）を探す（決まりは src/vouchers/peopleSearch.ts の searchUnits）。
 * 組織は EZCraft（勤怠 TiMS）の組織の木と社員の所属から作り、選べるのは L-Connec+ の社員の一覧にいる人だけ。
 * 自分と exclude（選んである人）は入れない。組織を読めなければ、何も出さない（人を一人ずつ選ぶことはできる）
 */
export async function searchVoucherUnits(session: Session, text: string, options: { exclude?: readonly string[] } = {}): Promise<UnitFound[]> {
  if (session.demo) return searchUnits(DEMO_UNITS, demoPeople(), text, { readings: DEMO_READINGS, me: DEMO_VOUCHER_ME, exclude: options.exclude });
  const [[people, mine], found, readings] = await Promise.all([
    signedIn(session, () => Promise.all([listMembers('anyone'), myself()]), { sheet: false }),
    soon(unitsOf(session), NO_UNITS),
    readingsSoon(session),
  ]);
  return searchUnits(found, people, text, { readings, me: mine.person, exclude: options.exclude });
}

/** 読んだ等級（だれがログインしているときの、いつの日のものか。同じ人は読み直さない） */
let ranks: { user: string; day: string; byId: Map<string, VoucherRank | null> } | null = null;

/**
 * 等級（被配分者の配分金額を、等級で振り分ける）。読むのは渡した人（本人と選んだ被配分者）の、今日の等級だけ。
 * EZCraft の給与の等級の表から、社員番号で引く（L-Connec+ の社員番号は EZCraft と同じ）。等級のない人は null。デモは見本
 */
export async function loadVoucherRanks(session: Session, ids: readonly string[]): Promise<ReadonlyMap<string, VoucherRank | null>> {
  if (session.demo) return new Map(ids.map((id) => [id, DEMO_RANKS.get(id) ?? null]));
  const day = todayString();
  if (ranks?.user !== session.username || ranks.day !== day) ranks = { user: session.username, day, byId: new Map() };
  const known = ranks;
  const missing = [...new Set(ids)].filter((id) => id && !known.byId.has(id));
  if (missing.length > 0) {
    const found = await fetchEmployeeRanks(missing, day);
    for (const id of missing) known.byId.set(id, found.get(id) ?? null);
  }
  return new Map(ids.map((id) => [id, known.byId.get(id) ?? null]));
}

/** 金券をわたす（lots は入力の画面に出した並び。金額はこの並び） */
export async function giveVouchers(session: Session, draft: TransferDraft, lots: readonly VoucherLot[]): Promise<void> {
  // 画面が先に確かめて文を出すが、ここでもう一度確かめる（画面でない入口から呼ばれても、確かめを通らない受け渡しを送らない）
  const problem = transferProblem(draft, lots);
  if (problem) throw new Error(problem);
  if (session.demo) return demoGive(draft, lots);
  await signedIn(session, () => sendTransfer(draft, lots));
}

/** 金券精算を申請する（領収書は、選んだときに置き場へ送ってある） */
export async function submitApply(session: Session, draft: ApplyDraft): Promise<void> {
  if (session.demo) return demoSubmitApply(draft);
  const needs = { dateReason: needsDateReason(draft), soloReason: needsSoloReason(draft), online: asksOnline(draft) };
  await signedIn(session, () => sendApply(draft, needs));
}

/** 申請を判定する（承認・差し戻し） */
export async function judgeApply(session: Session, id: string, judgment: Judgment, comment: string): Promise<void> {
  const problem = judgmentProblem(judgment, comment);
  if (problem) throw new Error(problem);
  if (session.demo) return demoJudge(id, judgment, comment);
  await signedIn(session, () => sendJudgment(id, judgment, comment));
}

/** 見本の領収書を足す（審査用のデモ: 作り物の領収書。写真は選ばない） */
export function addSampleReceipt(date: string, amount: number): Receipt {
  return demoNewReceipt(date, amount);
}

/**
 * 選んだ写真を領収書として L-Connec+ の置き場へ送る（送った名前を申請に入れる）。この端末の写真は、画面の見本に使う。
 * 審査用のデモは送らず、この端末の中だけの領収書にする
 */
export async function addReceiptPhoto(session: Session, photo: PickedPhoto): Promise<Receipt> {
  if (session.demo) return demoPhotoReceipt(photo.uri);
  const bytes = await readBytes(photo.uri);
  const id = await signedIn(session, () => putReceipt(bytes, photo.mime));
  return { kind: 'file', id, pdf: false, local: photo.uri };
}

/** 領収書の画像を見る URL（選んだばかりなら、この端末の写真。L-Connec+ の領収書は、15 分だけ使える URL） */
export async function receiptImageUri(session: Session, receipt: Extract<Receipt, { kind: 'file' }>): Promise<string> {
  if (receipt.local) return receipt.local;
  if (session.demo) throw new Error('この領収書は表示できません。'); // 見本の領収書は、この端末の写真か描いたもの
  return signedIn(session, () => receiptUrl(receipt.id));
}

/**
 * 領収書を、端末の標準のプレビューで見せる（画像は指で拡大でき、PDF もそこで読む）。一時的な場所に置いて開く。
 * 置くときの名前は決まった名前にする（L-Connec+ の置き場の名前は、サーバーの値なので、端末のファイル名には使わない）
 */
export async function openReceiptFile(session: Session, receipt: Extract<Receipt, { kind: 'file' }>): Promise<void> {
  const mime = receipt.pdf ? 'application/pdf' : /\.png$/i.test(receipt.id) ? 'image/png' : 'image/jpeg';
  let bytes: Uint8Array;
  if (receipt.local) {
    bytes = await readBytes(receipt.local);
  } else {
    const url = await receiptImageUri(session, receipt);
    const res = await serverFetch(url, { credentials: 'omit' }, 60_000);
    if (!res.ok) throw new Error('領収書を開けませんでした。しばらくしてから再度お試しください。');
    bytes = new Uint8Array(await res.arrayBuffer());
  }
  const file = await saveIncomingBytes(bytes, `領収書.${mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : 'jpg'}`);
  await openFile(file, '領収書', mime);
}

// ---- サインイン ----

/** サインインのシートを閉じたときの文（SignInDeclinedError で投げる。画面は、その種類の失敗に「サインイン」の押し手を出す） */
export const VOUCHERS_SIGN_IN_NEEDED = 'L-Connec+ へのサインインが必要です。';

/** サインインしたのが、EZCraft にログインしている人と別の人だった */
const WRONG_ACCOUNT = 'EZCraft にログインしている人と別のアカウントで、L-Connec+ にサインインしました。ご自身の Microsoft アカウントでサインインしてください。';

/**
 * L-Connec+ を読む。サインインが要れば、シートを出して待ち、サインインできたら一度だけ読み直す。
 * sheet が false なら、シートを出さずに「サインインが必要」で止める（ほかのシートの中から呼ぶとき）
 */
async function signedIn<T>(session: Session, work: () => Promise<T>, { sheet = true }: { sheet?: boolean } = {}): Promise<T> {
  await vouchersSignInSettled();
  await bindAccount(session.username); // 端末に残っているのが別の人のものなら、取り消して消す
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof LConnectSignInRequiredError)) throw e;
    if (!sheet) throw new LConnectSignInRequiredError(SEARCH_SIGN_IN_NEEDED);
    if ((await requestVouchersSignIn()) !== 'ok') throw new SignInDeclinedError(VOUCHERS_SIGN_IN_NEEDED);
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

/** 本人かを確かめられなかった（勤怠の社員の表を読めなかった）。サインインは残さない */
const CHECK_FAILED = 'ご本人の確認ができませんでした。通信環境の良い場所で、もう一度サインインしてください。';

/**
 * EZCraft にログインしている人の会社のメールアドレス（勤怠の社員の表）。勤怠にいない・メールアドレスがなければ空。
 * 読めなかった（通信・ログインが切れた など）ときは投げる（「分からない」と「読めなかった」を分ける）
 */
async function timsEmail(session: Session): Promise<string> {
  try {
    return (await loadTimsMe(session, todayString())).email.trim().toLowerCase();
  } catch (e) {
    if (e instanceof NotInTimsError) return '';
    throw e;
  }
}

/** サインインの画面に渡す会社のメールアドレス（分からない・読めなければ空。Microsoft の画面で入れてもらう） */
export async function expectedEmail(session: Session): Promise<string> {
  return timsEmail(session).catch(() => '');
}

/**
 * サインインを終える（WebView が戻り先に着いた URL を渡す）: コードをトークンに替え、入ったのが EZCraft にログインしている人かを
 * L-Connec+ の自分のメールアドレスで確かめてから、端末に残す。別の人なら、取り消して投げる。
 * どちらかのメールアドレスがない（勤怠にいない・空）なら比べない（このシートで本人が Microsoft にサインインしたものとして使う）。
 * 勤怠の社員の表を読めなかったときは、比べずに残すことはせず、取り消して投げる
 */
export async function finishVouchersSignIn(session: Session, url: string): Promise<void> {
  // 審査用のデモでは、サインインのシートは出ない（読み書きはすべて見本）。万一呼ばれても、L-Connec+ には何も送らない
  if (session.demo) throw new Error('審査用のデモでは、L-Connec+ にサインインしません。');
  await bindAccount(session.username);
  await finishSignIn(session.username, url);
  forgetMyself();
  forgetAwsKeys();
  try {
    const [found, expected] = await Promise.all([
      myself(),
      timsEmail(session).catch(() => {
        throw new Error(CHECK_FAILED);
      }),
    ]);
    if (expected && found.email && found.email.toLowerCase() !== expected) throw new Error(WRONG_ACCOUNT);
  } catch (e) {
    forgetMyself();
    await signOut();
    throw e;
  }
  await keepSignIn();
}

/**
 * EZCraft からログアウトしたとき（src/session/linkedAccounts.ts の signOutAccounts）: 覚えていた自分と社員のかな・等級・組織を忘れ、
 * 出していたシートを閉じる。使う人がログアウトしたときは、L-Connec+ からもサインアウトする（更新用のトークンを取り消して消す。
 * Cognito と Microsoft の画面のクッキーは、そのあと session/ が端末のクッキーごと消す）。ログインが切れて戻るときは残す（同じ人が入り直したら使う）
 */
export async function forgetVouchers(options: { byUser: boolean }): Promise<void> {
  settleVouchersSignIn('cancel');
  readings = null;
  ranks = null;
  units = null;
  forgetMyself();
  forgetAwsKeys();
  if (options.byUser) await signOut();
}

/**
 * アプリにログインする前（src/session/linkedAccounts.ts の prepareAccounts）。この端末の L-Connec+ のサインインが別の人のもの
 * （ログアウトせずにログインが切れた）なら、取り消して消し、端末のクッキー（Cognito と Microsoft のサインインの記録）もすべて消してもらう
 */
async function vouchersBeforeLogin(username: string): Promise<boolean> {
  const owner = await signedInOwner();
  if (owner === null || owner === username) return false;
  forgetMyself();
  forgetAwsKeys();
  await signOut();
  return true;
}

/** アプリのログイン・ログアウトに合わせた、L-Connec+ のサインインの始末（つなぐのは app/_layout.tsx） */
export const vouchersAccount: LinkedAccount = {
  beforeLogin: vouchersBeforeLogin,
  signOut: (byUser) => forgetVouchers({ byUser }),
  // 更新用のトークンは signOut で消してある（端末のクッキーには残らない）
  cookiesCleared: async () => {},
};
