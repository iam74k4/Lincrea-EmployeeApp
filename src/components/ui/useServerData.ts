// サーバーから読む画面の、読み込み・読み直し・失敗の出し方をそろえる。
//
// ログインが切れていたら、その場で入り直して一度だけ読み直す（Face ID か、画面の上に出すシートでパスワード。src/session/relogin.ts）。
// 書きかけの画面は残る。シートを閉じたら、失敗として「もう一度」を出す。つながらないときは「つながっていません」を出す（UnavailableView）。
// 書き込み（保存・申請）も withSession で包むと、ログインが切れていたときに入り直してからやり直す。
// 内部の口は、ログインが切れているとき最初の通信で断る（何も書かない）ので、やり直しても2回は書かない。
import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { todayString } from '../../core/clock';
import { CanceledError, describeError, NetworkError, SessionExpiredError, SignInDeclinedError } from '../../server/http';
import { withLogin } from '../../session/relogin';
import { useSession } from '../../session/SessionContext';

/** signIn: つないだ先（CoCoToru・L-Connec+）にサインインしていない（画面は「サインイン」の押し手を出す） */
export type LoadFailure = { kind: 'offline' | 'server' | 'signIn'; message: string };

/** 失敗を、画面に出す種類と文にする */
export function failureOf(e: unknown): LoadFailure {
  return { kind: e instanceof NetworkError ? 'offline' : e instanceof SignInDeclinedError ? 'signIn' : 'server', message: describeError(e) };
}

/**
 * ログインが切れていたら入り直して、もう一度だけ work をする（src/session/relogin.ts の withLogin）。
 * 続けられなければ投げる: NetworkError（つながらない）・SessionExpiredError（ログアウトした。呼んだ側は何も出さない）・
 * それ以外は、画面に出す文の Error（入り直さずに閉じた・入り直したのにまた切れていた）
 */
export function useWithSession() {
  const { reauthenticate } = useSession();
  return useCallback(<T>(work: () => Promise<T>): Promise<T> => withLogin(work, reauthenticate), [reauthenticate]);
}

type State<T> = { data: T | null; failure: LoadFailure | null; loading: boolean; refreshing: boolean };

/**
 * 画面が見えているか（勤怠・会議室の下のタブで、隠れているタブは false。src/screens/tims/TimsTabs.tsx）。
 * 隠れているあいだは読まず、次に見えたときに読む
 */
export const ScreenVisible = createContext(true);

/** 読んでからこれだけのあいだは、戻ってきても読み直さない（そのあいだに、この端末から何も書いていなければ） */
export const FRESH_MS = 60_000;

/** この端末から書いた回数（登録・申請・取消・予約 …。書けたか分からないものも数える） */
let writes = 0;

/** 書き込みを 1 回した（useWrite が呼ぶ）。このあと戻った画面は、読んでから間がなくても読み直す */
export function noteWrite(): void {
  writes += 1;
}

/**
 * 戻ってきた画面が読み直すか（reloadIfStale の決まり）。
 * last: 読めた結果の時刻と、読み始めたときの書き込みの回数（読めていない・失敗したあとは null）。
 * reading: いま読んでいる分の、読み始めたときの書き込みの回数（読んでいなければ null）。writes: いまの書き込みの回数
 */
export function needsReload(last: { at: number; writes: number } | null, reading: number | null, writes: number, now: number): boolean {
  // いま読んでいて、読み始めてから書いていない（重ねて読まない）
  if (reading === writes) return false;
  // 読めていない・失敗した / 読んだあとで書いた / 読んでから時間がたった（時計が戻ったときも読む）
  if (!last || last.writes !== writes) return true;
  const age = now - last.at;
  return age < 0 || age >= FRESH_MS;
}

/**
 * 画面を開いた日（日本の暦）。読み込みの deps には、描画のたびの todayString() でなく、これを使う:
 * 入力の途中で日付が変わっても（日本の 0 時。海外では昼間）、読み直して入力を消さない
 */
export function useOpenedDay(): string {
  return useState(() => todayString())[0];
}

/**
 * load を呼んで結果を持つ。deps が変わったら（月や絞り込みを変えたら）前の結果を消して読み直す（前の月の数字を、新しい月の見出しの下に出さない）。
 * 隠れているタブ（ScreenVisible が false）は、deps が変わっても前の結果を消すだけで、見えたときに読む。
 * reload は、前の結果を出したまま読み直す。reloadIfStale は、古くなったときだけ読み直す（画面に戻ったとき。下の useReloadOnFocus に渡す）。
 * refresh は下に引いたときの読み直し。
 * 読み直しが失敗したときは、前の結果を残したまま failure を出す（画面は前の結果の上に知らせを出す）
 */
export function useServerData<T>(load: (signal: AbortSignal) => Promise<T>, deps: readonly unknown[]) {
  const withSession = useWithSession();
  const [state, setState] = useState<State<T>>({ data: null, failure: null, loading: true, refreshing: false });
  const loadRef = useRef(load);
  const visible = useContext(ScreenVisible);
  const visibleRef = useRef(visible);
  // いちばん新しい load と、見えているかを覚える（描画の中では書かない）。下の読み込みの effect より先に走るので、読むのはいつも新しい値
  useLayoutEffect(() => {
    loadRef.current = load;
    visibleRef.current = visible;
  });
  const current = useRef<AbortController | null>(null);
  // 読めた結果がいつのものか（at）と、読み始めたときの書き込みの回数。読めていない・失敗したあとは null
  const loaded = useRef<{ at: number; writes: number } | null>(null);
  // いま読んでいる分の、読み始めたときの書き込みの回数（読んでいなければ null）
  const reading = useRef<number | null>(null);
  // 隠れているあいだに deps が変わった（見えたときに読む）
  const deferred = useRef(false);

  const run = useCallback(
    async (mode: 'switch' | 'load' | 'refresh') => {
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      const startedAt = writes;
      reading.current = startedAt;
      deferred.current = false;
      if (mode === 'switch') loaded.current = null;
      setState((s) => (mode === 'switch' ? { data: null, failure: null, loading: true, refreshing: false } : { ...s, loading: mode === 'load' && s.data === null, refreshing: mode === 'refresh' }));
      try {
        const data = await withSession(() => loadRef.current(controller.signal));
        if (controller.signal.aborted) return;
        loaded.current = { at: Date.now(), writes: startedAt };
        setState({ data, failure: null, loading: false, refreshing: false });
      } catch (e) {
        if (controller.signal.aborted || e instanceof CanceledError) return;
        if (e instanceof SessionExpiredError) return; // ログアウトした（ログイン画面へ戻る）
        loaded.current = null;
        setState((s) => ({ ...s, failure: failureOf(e), loading: false, refreshing: false }));
      } finally {
        // あとから始めた読み込みに替わっていれば、そちらの印を消さない
        if (current.current === controller) reading.current = null;
      }
    },
    [withSession],
  );

  useEffect(() => {
    if (!visibleRef.current) {
      // 隠れているタブ: 前の結果は消すが、読むのは見えたとき（開かないタブのために読まない）
      current.current?.abort();
      reading.current = null;
      loaded.current = null;
      deferred.current = true;
      setState({ data: null, failure: null, loading: true, refreshing: false });
      return;
    }
    run('switch');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps は呼ぶ側が決める
  }, deps);
  useEffect(() => {
    if (visible && deferred.current) run('switch');
  }, [visible, run]);
  // 画面を閉じたら、読んでいる途中の通信を止める
  useEffect(() => () => current.current?.abort(), []);

  return {
    ...state,
    reload: useCallback(() => run('load'), [run]),
    /**
     * 古くなっていれば読み直す: 読んでから、この端末で何か書いた・FRESH_MS たった・前の読み込みが失敗した、のどれか。
     * そうでなければ何もしない（詳細を見て戻るたびに、変わっていないものを読み直さない）
     */
    reloadIfStale: useCallback(() => {
      if (needsReload(loaded.current, reading.current, writes, Date.now())) void run('load');
    }, [run]),
    refresh: useCallback(() => run('refresh'), [run]),
    /** 書き込みのあとなど、読み直して結果を差し替える（読み込み中は出さない） */
    setData: useCallback((data: T) => setState((s) => ({ ...s, data })), []),
  };
}

/**
 * 戻ってきたら reload を呼ぶ（最初に開いたときは呼ばない）。隠れているタブでは呼ばず、見えたときに呼ぶ。
 * ふつうは useServerData の reloadIfStale を渡す（登録・申請のあとと、時間がたったときだけ読み直す）
 */
export function useReloadOnFocus(reload: () => void) {
  const visible = useContext(ScreenVisible);
  const visibleRef = useRef(visible);
  const first = useRef(true);
  const wasHidden = useRef(!visible);
  // 隠れていたタブが見えたら読み直す（ほかのタブで登録した分や、隠れているあいだに戻ってきた分）
  useEffect(() => {
    visibleRef.current = visible;
    if (!visible) {
      wasHidden.current = true;
      return;
    }
    if (wasHidden.current) {
      wasHidden.current = false;
      reload();
    }
  }, [visible, reload]);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      // 隠れているタブは、見えたときに読み直す（ほかの画面から戻るたびに、開いたことのあるタブが全部読み直さないように）
      if (visibleRef.current) reload();
    }, [reload]),
  );
}
