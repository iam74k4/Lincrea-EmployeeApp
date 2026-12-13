// 最近予約に使った件名（空き状況から予約するシートで、押すだけで件名に入れられるように出す）。
// 端末に覚えるのは、いまの人（EZCraft のユーザー名）の分だけ。別の人の件名は出さず、次に覚えるときに上書きする。
// 使う人がアプリからログアウトしたときは消す（src/rooms/roomsSource.ts の forgetRooms。端末を別の人が使うことがあるので）。
// 秘密ではないので AsyncStorage（src/rooms/roomsSource.ts の rooms.account と同じ）。
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'rooms.recentTitles';

/** 覚えておく件数（シートには、その先頭から出す） */
const KEEP = 5;

type Stored = { owner: string; titles: string[] };

/** 件名を先頭に足す（同じ件名は 1 つにまとめる。空白だけの件名は足さない）。新しい順に KEEP 件まで */
export function withTitle(titles: readonly string[], title: string): string[] {
  const t = title.trim();
  if (!t) return [...titles];
  return [t, ...titles.filter((x) => x !== t)].slice(0, KEEP);
}

/** owner（EZCraft のユーザー名）の、最近使った件名（新しい順）。覚えていない・別の人の分なら空 */
export async function recentTitles(owner: string): Promise<string[]> {
  try {
    const text = await AsyncStorage.getItem(KEY);
    const value: unknown = text ? JSON.parse(text) : null;
    if (!value || typeof value !== 'object') return [];
    const stored = value as Partial<Stored>;
    if (stored.owner !== owner || !Array.isArray(stored.titles)) return [];
    return stored.titles.filter((t): t is string => typeof t === 'string' && t.trim() !== '').slice(0, KEEP);
  } catch {
    return []; // 読めなければ、覚えていないことにする
  }
}

/** 予約に使った件名を覚える（覚えられなくても、予約は止めない） */
export async function rememberTitle(owner: string, title: string): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify({ owner, titles: withTitle(await recentTitles(owner), title) } satisfies Stored));
  } catch {
    // 覚えられなくてもよい
  }
}

/** 覚えた件名を消す（ログアウトしたとき） */
export async function forgetRecentTitles(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // 消せなくても、次の人には出さない（ユーザー名が違う）
  }
}
