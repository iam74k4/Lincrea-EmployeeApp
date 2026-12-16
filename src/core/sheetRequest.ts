// 画面の上に 1 枚のシートを出して、閉じるまで待つ頼み（CoCoToru・L-Connec+ のサインインのシート。src/rooms/roomsSignIn.ts・
// src/vouchers/vouchersSignIn.ts）。読み込みが「サインインが要る」で止まったら request で頼み、シートが閉じたら答えが返る。
// 同時に頼まれたら（いくつかを一緒に読んでいたときなど）、1 枚のシートの答えを分け合う。
// シートを出す側は、subscribe と requested で出すかを知り（React の useSyncExternalStore）、閉じたら settle で答えを返す。
// 相手（CoCoToru など）も画面も知らない。サインインの相手を足すときは、これを 1 つ作るだけでよい。

export type SheetRequest<Outcome> = {
  /** 頼まれているかが変わったら知らせる（やめるときは、返した関数を呼ぶ） */
  subscribe: (listener: () => void) => () => void;
  /** シートを出してほしいか */
  requested: () => boolean;
  /** シートを出して、閉じるまで待つ（頼まれていれば、その答えを分け合う） */
  request: () => Promise<Outcome>;
  /** シートを出しているなら、閉じるまで待つ（出していなければ、すぐ返る） */
  settled: () => Promise<void>;
  /** シートが閉じた（待っていた読み込みに答えを返す）。頼まれていなければ何もしない */
  settle: (outcome: Outcome) => void;
};

export function createSheetRequest<Outcome>(): SheetRequest<Outcome> {
  let waiting: { promise: Promise<Outcome>; resolve: (outcome: Outcome) => void } | null = null;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    requested() {
      return waiting !== null;
    },
    request() {
      if (!waiting) {
        let resolve: (outcome: Outcome) => void = () => {};
        const promise = new Promise<Outcome>((r) => {
          resolve = r;
        });
        waiting = { promise, resolve };
        changed();
      }
      return waiting.promise;
    },
    async settled() {
      await waiting?.promise;
    },
    settle(outcome) {
      const done = waiting;
      if (!done) return;
      waiting = null;
      changed();
      done.resolve(outcome);
    },
  };
}
