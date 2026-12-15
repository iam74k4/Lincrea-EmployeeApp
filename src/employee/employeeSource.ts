// ログインした人は、だれか（勤怠 TiMS の社員の表。EZCraft）。勤怠・申請・承認のほか、会議室予約と金券も、会社のメールアドレスを
// ここから知る（サインインのシートに入れるメールアドレス、サインインした人が本人かの確かめ）。審査用のデモは見本の人。
import type { Session } from '../auth/login';
import { DEMO_TIMS_PERSON } from '../demo/demoAttendance';
import type { TimsPerson } from '../models/attendance';
import { TIMS_ATTENDANCE } from '../server/ezcraft/screens';
import { fetchTimsPerson } from '../server/ezcraft/tims/common';
import { CanceledError } from '../server/http';

/** 勤怠の社員の表に、ログインした人がいない */
export class NotInTimsError extends Error {
  constructor() {
    super('勤怠の社員の情報が見つかりませんでした。管理者に問い合わせてください。');
  }
}

/**
 * ログインした人を、ログインのあいだ日ごとに覚える（勤怠の画面は開くたび・戻るたびに読むので、2回目から待たない）。
 * セッションごとに持つので、ログアウトしてほかの人が入っても混ざらない
 */
const meCache = new WeakMap<Session, Map<string, Promise<TimsPerson | null>>>();

function cachedMe(session: Session, today: string): Promise<TimsPerson | null> {
  let byDay = meCache.get(session);
  if (!byDay) meCache.set(session, (byDay = new Map()));
  let me = byDay.get(today);
  if (!me) {
    // 画面を閉じても読み終える（ほかの画面も同じ結果を待つので、取り消さない）
    me = fetchTimsPerson(session.username, today, TIMS_ATTENDANCE);
    byDay.set(today, me);
    const days = byDay;
    me.then(
      (p) => (p ? undefined : days.delete(today)),
      () => days.delete(today),
    );
  }
  return me;
}

/** 画面を閉じたら待つのをやめる（読み取りは続ける） */
function untilAborted<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new CanceledError());
  return new Promise((resolve, reject) => {
    const stop = () => reject(new CanceledError());
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** ログインした人（勤怠の社員）。勤怠の社員の表にいなければ null */
export function findTimsMe(session: Session, today: string, options: { signal?: AbortSignal } = {}): Promise<TimsPerson | null> {
  if (session.demo) return Promise.resolve(DEMO_TIMS_PERSON);
  return untilAborted(cachedMe(session, today), options.signal);
}

/** ログインした人（勤怠の社員）。勤怠の社員の表にいなければ NotInTimsError */
export async function loadTimsMe(session: Session, today: string, options: { signal?: AbortSignal } = {}): Promise<TimsPerson> {
  const me = await findTimsMe(session, today, options);
  if (!me) throw new NotInTimsError();
  return me;
}
