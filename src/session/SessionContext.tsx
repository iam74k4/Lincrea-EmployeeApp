// 「いまログインしているか」を、アプリ全体で1か所に持つ。
// 画面はここを見て表示を切り替える（どの画面を出すかは src/app/_layout.tsx の守り役が決める）。
//
// 起動したときは、サーバーのログインがまだ有効か確かめて、有効ならログイン画面を飛ばす（電波がないときは、前の人のまま始める）。
// 切れていても、Face ID でログインできるようにしてあれば、Face ID で入り直す（src/auth/faceId.ts）。
// 確かめている間は restoring が true（その間は画面を出さずに待つ）。
//
// 使っているあいだにログインが切れたときも、その場で入り直して続けられる（reauthenticate）。Face ID で入り直せなければ、
// 画面の上にシートを出して、パスワードで入り直してもらう（書きかけの画面は、そのまま残る。src/session/relogin.ts）。
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { DEMO_SESSION, isDemoSession, rememberDemo, wasDemo } from '../demo/demoAccount';
import { forgetCachedApps } from '../myApps/myAppsCache';
import { attendanceRemindersFor, forgetAttendanceReminders } from '../attendance/attendanceReminder';
import { forgetServerLogin, type Session } from '../auth/login';
import { forgetCognitoTokens, loadCognitoStorage } from '../auth/cognitoStorage';
import { loginWithFaceId, type Biometry } from '../auth/faceId';
import { forgetPayslipPassword } from '../auth/payslipPassword';
import { clearSavedSession, restoreSession, saveSession } from '../auth/savedSession';
import { lockPayslips } from '../payslip/payslipSource';
import { discardOld } from '../platform/files';
import { prepareAccounts, signOutAccounts } from './linkedAccounts';
import { reloginBiometry, reloginWithBiometrics, type Reauth } from './relogin';

export type { Reauth } from './relogin';

/**
 * ログイン画面で、サーバーにログインする前に呼ぶ（審査用のデモも）。前にこの端末を使った別の人の、ほかのサービス
 * （会議室予約の CoCoToru・Microsoft、金券の L-Connec+）のサインインが残っていれば、端末のクッキーごと消す（新しい人のログインより前に。
 * src/session/linkedAccounts.ts）
 */
export async function prepareLogin(username: string): Promise<void> {
  await prepareAccounts(username);
}

/**
 * 入り直しのシート（src/components/ReloginSheet.tsx）に出すもの。
 * message は、Face ID で入り直せなかった理由（やめた・使っていないときは null）。biometry は、シートから Face ID で入り直せるなら、その名前
 */
export type ReloginRequest = { message: string | null; biometry: Biometry | null };
/** シートの終わり方: ok 入り直せた / cancel 入り直さずに閉じた / signOut ログアウトする */
export type ReloginOutcome = 'ok' | 'cancel' | 'signOut';

type SessionContextValue = {
  session: Session | null;
  restoring: boolean;
  signIn: (session: Session) => void;
  /**
   * ログイン画面に戻る。byUser は、使う人がログアウトのボタンを押したとき（覚えさせた明細のパスワードも消す）。
   * ログインが切れて戻るときは消さない（Face ID で入り直せなかっただけで、明細のパスワードまで覚え直させない）。
   * leaveAccounts は、ほかのサービス（会議室予約・金券）からも出る（byUser なら、いつも出る）
   */
  signOut: (options?: { byUser?: boolean; leaveAccounts?: boolean }) => void;
  /**
   * ログインが切れたときに、いまの人で入り直す。まず Face ID で。入り直せなければ、シートを出して、決まるまで待つ。
   * いくつもの画面が同時に気づいても、Face ID もシートも1回だけ出す
   */
  reauthenticate: () => Promise<Reauth>;
  /** 入り直しのシートに出すもの（入り直しを待っていなければ null） */
  relogin: ReloginRequest | null;
  /** 入り直しのシートが閉じ終えたら呼ぶ（閉じ終える前に、待っていた画面が確かめ〔Alert〕を出すと、iPhone が捨てる。src/platform/modal.ts） */
  finishRelogin: (outcome: ReloginOutcome) => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [relogin, setRelogin] = useState<ReloginRequest | null>(null);
  // 入り直しのシートの答えを待っている約束（シートを出していなければ null）
  const reloginDone = useRef<((result: Reauth) => void) | null>(null);

  // いまの人（reauthenticate が、その人の鍵でだけ入り直すため）
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // 受け取った住民税の通知書などのファイルを、残しすぎない（起動したとき・アプリが裏に回ったときに、古いものを消す。src/platform/files.ts）
  useEffect(() => {
    discardOld();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') discardOld();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      // 審査用のデモのままだった: サーバーには確かめずに、デモで始める（src/demo/demoAccount.ts）
      if (await wasDemo()) {
        if (!active) return;
        setSession((current) => current ?? DEMO_SESSION);
        setRestoring(false);
        return;
      }
      // 前の版が端末に残したトークンを消す（src/auth/cognitoStorage.ts）。サーバーへの確かめと同時に進める（起動を待たせない）
      const [, result] = await Promise.all([loadCognitoStorage(), restoreSession()]);
      // 端末に残っている勤怠の通知は、前にログインしていた人のもの（ログアウトで消すので）。
      // そのあと別の人がログインしたら、signIn で消す（ログインが切れて入り直せなかったときは、ログアウトを通らない）
      const savedUser = (result.status === 'valid' ? result.session : result.saved)?.username;
      if (savedUser) attendanceRemindersFor(savedUser);
      // 電波がない: 前にログインしていた人なら、その人の画面（マイアプリ）を出しておく。一覧は「つながっていません」と
      // 「もう一度読み込む」を出し、つながって読み直したときに、ログインが切れていればログイン画面に戻す
      let restored: Session | null = result.status === 'valid' ? result.session : result.status === 'offline' ? result.saved : null;
      // サーバーのログインが切れていたら、Face ID で入り直す（使っていなければ、何も出さずにログイン画面へ）。
      // 前にログインしていた人がいれば、その人の鍵でだけ（ほかの人の鍵で入ると、前の人の通知などと食い違う）
      if (!restored && result.status === 'expired' && active) {
        // 確かめたときに着いたログイン画面から、Cognito の設定を読めていれば、それを使う（ログイン画面を読み直さない）
        const faceId = await loginWithFaceId(result.pool, result.saved?.username ?? null);
        if (faceId.ok) {
          restored = faceId.session;
          attendanceRemindersFor(faceId.session.username);
          saveSession(faceId.session);
        }
      }
      if (!active) return;
      setSession((current) => current ?? restored); // 確かめている間にログインしていたら、そちらを優先
      setRestoring(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback((next: Session) => {
    attendanceRemindersFor(next.username); // 前の人の勤怠の通知が残っていたら消す
    setSession(next);
    // 審査用のデモは、ユーザー名を控えない（次の起動でサーバーに確かめに行かないように。デモの印だけを覚える）
    if (isDemoSession(next)) rememberDemo(true);
    else {
      rememberDemo(false);
      saveSession(next);
    }
  }, []);

  /** byUser: 使う人がログアウトした。leaveAccounts: ほかのサービス（会議室予約・金券）からも出る（byUser なら、いつも出る） */
  const signOut = useCallback((options?: { byUser?: boolean; leaveAccounts?: boolean }) => {
    forgetCognitoTokens(); // メモリに置いていたトークンも消す
    forgetServerLogin(); // なりすまし防止の合言葉も
    lockPayslips(); // 閲覧パスワードで開いた明細も、閉じる
    discardOld(true); // 受け取った住民税の通知書などのファイルも残さない
    forgetAttendanceReminders(); // 勤怠登録の通知の予約と、覚えていた勤務表の状態も消す
    forgetCachedApps(); // マイアプリの一覧の控えも
    // 使う人がログアウトしたときは、明細のパスワード（イントラのパスワード）も消す。ログアウトが、覚えさせたパスワードを消す方法になる。
    // ログインが切れて戻るときは消さない。ログインの Face ID の鍵は、どちらでも残す（次から Face ID でログインできるように。docs/device-testing.md）
    // 審査用のデモからのログアウトでは消さない（デモは明細のパスワードを覚えない。消すと、この端末で前にログインしていた人のものが消える）
    if (options?.byUser && !isDemoSession(sessionRef.current)) forgetPayslipPassword();
    // ほかのサービス（会議室予約の CoCoToru、金券の L-Connec+）も同じ: 覚えていたものはいつも忘れ、使う人がログアウトしたときだけ、
    // サービスからもサインアウトする。済んだら、端末のクッキーもすべて消す（EZCraft のログインのクッキーも。
    // 次にログインする人は、prepareLogin で済むのを待つ。src/session/linkedAccounts.ts）。デモはサービスにつないでいない
    signOutAccounts(!!(options?.byUser || options?.leaveAccounts) && !isDemoSession(sessionRef.current));
    rememberDemo(false); // 審査用のデモの印も消す
    setSession(null);
    clearSavedSession();
    // 入り直しのシートを出していたら、閉じて、待っていた画面に「ログアウトした」と返す
    const done = reloginDone.current;
    reloginDone.current = null;
    setRelogin(null);
    done?.('signedOut');
  }, []);

  const reauthenticating = useRef<Promise<Reauth> | null>(null);
  const reauthenticate = useCallback(() => {
    const current = sessionRef.current;
    // 審査用のデモは、ログインが切れない（サーバーにつないでいない）
    if (isDemoSession(current)) return Promise.resolve<Reauth>('ok');
    if (!current) return Promise.resolve<Reauth>('signedOut');
    if (!reauthenticating.current) {
      reauthenticating.current = (async (): Promise<Reauth> => {
        // まず Face ID で。いまの人の鍵でだけ入り直す（別の人の鍵で入ると、画面の人とサーバーにログインした人が食い違う）
        const first = await reloginWithBiometrics(current.username);
        if (first.ok) return 'ok';
        // つながらなかっただけなら、ログインのまま（電波のよい所でもう一度。ログアウトさせない）
        if (first.offline) return 'offline';
        // Face ID を使っていない・やめた・鍵が使えない: 画面の上にシートを出して、パスワードで入り直してもらう（決まるまで待つ）
        const biometry = await reloginBiometry(current.username);
        return new Promise<Reauth>((resolve) => {
          reloginDone.current = resolve;
          setRelogin({ message: first.message, biometry });
        });
      })().finally(() => {
        reauthenticating.current = null;
      });
    }
    return reauthenticating.current;
  }, []);

  const finishRelogin = useCallback(
    (outcome: ReloginOutcome) => {
      const done = reloginDone.current;
      if (!done) return; // もう答えた（ログアウトしたなど）
      reloginDone.current = null;
      setRelogin(null);
      // シートのログアウトは、ログインが切れて戻るのと同じ扱い（覚えさせた明細のパスワードは消さない）。
      // ただし会議室予約・金券からは出る（次にこの端末を使う人に、ほかのサービスのサインインを残さない）
      if (outcome === 'signOut') signOut({ leaveAccounts: true });
      done(outcome === 'ok' ? 'ok' : outcome === 'cancel' ? 'cancelled' : 'signedOut');
    },
    [signOut],
  );

  // 中身が変わらない限り同じ値を渡す（使う側の再描画や useEffect の空回りを防ぐ）
  const value = useMemo(
    () => ({ session, restoring, signIn, signOut, reauthenticate, relogin, finishRelogin }),
    [session, restoring, signIn, signOut, reauthenticate, relogin, finishRelogin],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionContextValue {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession は SessionProvider の中で使ってください');
  return value;
}

/**
 * ログインしたあとの画面（app/(app)/ の下。ログインしているあいだだけ出る: app/_layout.tsx の Stack.Protected）で使う、いまのログイン。
 * ログアウトした直後、画面が外れるまでの描画では、最後のログインを返す（null で落ちないように。同じ物を返すので、読み込みもやり直さない）
 */
export function useSignedInSession(): Session {
  const { session } = useSession();
  const [last, setLast] = useState(session);
  if (session && session !== last) setLast(session);
  const current = session ?? last;
  if (!current) throw new Error('useSignedInSession は、ログインしたあとの画面で使ってください');
  return current;
}
