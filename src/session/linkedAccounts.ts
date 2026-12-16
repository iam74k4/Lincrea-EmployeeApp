// アプリのログイン（EZCraft）に合わせて、ほかのサービスのサインイン（会議室予約の CoCoToru、金券の L-Connec+）を始末する口。
// 端末は人の手から手へ渡ることがある。前の人のサインインを、次の人に残さない。
//
// 端末のクッキー（サインインの WebView と expo/fetch が分け合う。EZCraft のログインも、SSO・Microsoft のサインインの記録も）を
// すべて消すのは、ここだけ。各サービスのサインアウトが済んだあとに 1 回だけ消し、消せたら各サービスに知らせる。
// つなぐサービスは app/_layout.tsx が決める（linkAccounts）。session/ は、どの機能があるかを知らない。
import { clearCookies } from '../platform/cookies';

/** アプリのログイン・ログアウトに合わせて、サービスがすること */
export type LinkedAccount = {
  /**
   * アプリにログインする前（端末を別の人が使うかもしれない）。端末に残るサインインが username の人のものでなければ、
   * 取り消せるものは取り消し、端末のクッキーも消してほしければ true
   */
  beforeLogin(username: string): Promise<boolean>;
  /**
   * アプリからログアウトした。覚えていたもの・出していたシートは、呼ばれたらすぐに（最初の await より前に）片付ける。
   * byUser（使う人がログアウトした）なら、サービスからもサインアウトする（済むまで待つ）。ログインが切れて戻るときは、サインインを残す
   */
  signOut(byUser: boolean): Promise<void>;
  /** 端末のクッキーを消せた（このサービスのサインインも、端末から消えた） */
  cookiesCleared(): Promise<void>;
};

let accounts: readonly LinkedAccount[] = [];
/** いまの始末（ログアウトに続くサインアウトとクッキーの消去）。済むまで、次の人は読まない・ログインしない */
let settling: Promise<void> = Promise.resolve();

/** つなぐサービス（アプリを起動したときに一度。app/_layout.tsx） */
export function linkAccounts(list: readonly LinkedAccount[]): void {
  accounts = list;
}

/** ログアウトに続く始末が済むまで待つ（サービスを読む前に。前の人のまま読まない） */
export function accountsSettled(): Promise<void> {
  return settling;
}

/** 端末のクッキーをすべて消し、消せたら各サービスに知らせる */
async function clearAndTell(): Promise<void> {
  const cleared = await clearCookies().catch(() => false);
  if (cleared) await Promise.all(accounts.map((a) => a.cookiesCleared().catch(() => undefined)));
}

/**
 * アプリからログアウトした（src/session/SessionContext.tsx の signOut）。各サービスの片付けはすぐに済ませる。
 * byUser なら、各サービスのサインアウトのあとで、端末のクッキーをすべて消す（EZCraft のログインも）
 */
export function signOutAccounts(byUser: boolean): void {
  const steps = accounts.map((a) => a.signOut(byUser).catch(() => undefined));
  const previous = settling;
  settling = (async () => {
    await Promise.all([previous, ...steps]);
    if (byUser) await clearAndTell();
  })();
}

/**
 * アプリにログインする前（src/session/SessionContext.tsx の prepareLogin。審査用のデモも）。前のログアウトの始末を待ち、
 * 前にこの端末を使った別の人のサインインが残っていれば、取り消して、端末のクッキーごと消す（新しい人のログインより前なので、すべて消してよい）
 */
export async function prepareAccounts(username: string): Promise<void> {
  await settling;
  const asked = await Promise.all(accounts.map((a) => a.beforeLogin(username).catch(() => false)));
  if (asked.some(Boolean)) await clearAndTell();
}
