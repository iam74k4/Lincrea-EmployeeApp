// 一覧の続きを、下まで送ったときに読む（金券の履歴・承認の一覧）。
import { useCallback, useRef, useState } from 'react';

/**
 * 続きを読む位置。行が「次の位置」（next。サーバーの一覧での位置）を持っていれば、そのいちばん先。持っていなければ、Web 版と同じく、
 * いま出している件数。件数だけで数えると、アプリが出さない行（知らない種別など）のぶん手前から読み直すことになり、同じ行しか返らずに
 * 先へ進まなくなる
 */
export function nextOffset(items: readonly { next?: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.next ?? 0), 0) || items.length;
}

/**
 * 一覧の続き（履歴・承認）。下まで送ったら loadNext を呼ぶ。続きの位置（nextOffset）を offset にして読み、
 * 同じ id は重ねず、0 件が返ったら終わり。first（はじめの 1 回ぶん）が読み直されたら、続きも捨てる。
 * 続きを読めなかったときは、知らせずに、次に下まで送ったときに読み直す
 */
export function useMoreItems<T extends { id: string; next?: number }>(first: readonly T[] | null, loadMore: (offset: number) => Promise<T[]>) {
  const [more, setMore] = useState<{ of: readonly T[] | null; items: T[]; done: boolean }>({ of: null, items: [], done: false });
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const current = more.of === first ? more : { of: first, items: [], done: false };
  const seen = new Set<string>();
  const items: T[] = [];
  for (const item of first ? [...first, ...current.items] : []) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  const offset = nextOffset(items);
  const done = current.done;
  const loadNext = useCallback(async () => {
    if (!first || busy.current || done) return;
    busy.current = true;
    setLoading(true);
    try {
      const got = await loadMore(offset);
      setMore((m) => {
        const base = m.of === first ? m : { of: first, items: [], done: false };
        return { of: first, items: [...base.items, ...got], done: got.length === 0 };
      });
    } catch {
      // 次に下まで送ったときに読み直す
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [first, loadMore, offset, done]);
  return { items, loadNext, loadingMore: loading };
}
