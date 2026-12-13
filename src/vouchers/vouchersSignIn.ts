// L-Connec+（金券）のサインインのシートを出す頼み。読み込みが「サインインが要る」で止まったら頼み、シートが閉じたら答えが返る。
// シートを出すのは src/screens/vouchers/VouchersSignInSheet.tsx の VouchersSignInHost（ログイン後の画面の組に置く）。
// 同時に頼まれたら（所有金券と承認の件数を一緒に読んでいたときなど）、1 枚のシートの答えを分け合う。
// 会議室予約（src/rooms/roomsSignIn.ts）と同じ形。
export type VouchersSignInOutcome = 'ok' | 'cancel';

let waiting: { promise: Promise<VouchersSignInOutcome>; resolve: (outcome: VouchersSignInOutcome) => void } | null = null;
const listeners = new Set<() => void>();

const changed = () => listeners.forEach((listener) => listener());

export function subscribeVouchersSignIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** シートを出してほしいか */
export function vouchersSignInRequested(): boolean {
  return waiting !== null;
}

/** シートを出して、閉じるまで待つ（ok: サインインできた、cancel: 閉じた） */
export function requestVouchersSignIn(): Promise<VouchersSignInOutcome> {
  if (!waiting) {
    let resolve: (outcome: VouchersSignInOutcome) => void = () => {};
    const promise = new Promise<VouchersSignInOutcome>((r) => {
      resolve = r;
    });
    waiting = { promise, resolve };
    changed();
  }
  return waiting.promise;
}

/** シートを出しているなら、閉じるまで待つ（出していなければ、すぐ返る） */
export async function vouchersSignInSettled(): Promise<void> {
  await waiting?.promise;
}

/** シートが閉じた（待っていた読み込みに答えを返す）。頼まれていなければ何もしない */
export function settleVouchersSignIn(outcome: VouchersSignInOutcome): void {
  const done = waiting;
  if (!done) return;
  waiting = null;
  changed();
  done.resolve(outcome);
}
