// CoCoToru のサインインのシートを出す頼み。読み込みが「サインインが要る」で止まったら頼み、シートが閉じたら答えが返る。
// シートを出すのは src/screens/rooms/RoomsSignInSheet.tsx の RoomsSignInHost（ログイン後の画面の組に置く）。
// 同時に頼まれたら（拠点と予約を一緒に読んでいたときなど）、1 枚のシートの答えを分け合う。
// EZCraft の入り直し（src/session/SessionContext.tsx の reauthenticate と ReloginHost）と同じ形。
export type RoomsSignInOutcome = 'ok' | 'cancel';

let waiting: { promise: Promise<RoomsSignInOutcome>; resolve: (outcome: RoomsSignInOutcome) => void } | null = null;
const listeners = new Set<() => void>();

const changed = () => listeners.forEach((listener) => listener());

export function subscribeRoomsSignIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** シートを出してほしいか */
export function roomsSignInRequested(): boolean {
  return waiting !== null;
}

/** シートを出して、閉じるまで待つ（ok: サインインできた、cancel: 閉じた） */
export function requestRoomsSignIn(): Promise<RoomsSignInOutcome> {
  if (!waiting) {
    let resolve: (outcome: RoomsSignInOutcome) => void = () => {};
    const promise = new Promise<RoomsSignInOutcome>((r) => {
      resolve = r;
    });
    waiting = { promise, resolve };
    changed();
  }
  return waiting.promise;
}

/** シートを出しているなら、閉じるまで待つ（出していなければ、すぐ返る） */
export async function roomsSignInSettled(): Promise<void> {
  await waiting?.promise;
}

/** シートが閉じた（待っていた読み込みに答えを返す）。頼まれていなければ何もしない */
export function settleRoomsSignIn(outcome: RoomsSignInOutcome): void {
  const done = waiting;
  if (!done) return;
  waiting = null;
  changed();
  done.resolve(outcome);
}
