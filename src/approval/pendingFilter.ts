// 承認待ちの絞り込み（氏名・申請の種別・承認状況）。読んだ一覧から選択肢を作り、手元で絞る（サーバーに聞かない部分）。
import type { PendingFilter, PendingItem } from '../models/attendance';

/** 絞り込みの種別。kinds は、その種別に入る申請区分（「有休」なら「有休」「有休（時間単位）」） */
export type PendingKind = { label: string; kinds: readonly string[] };

/** 絞り込みに選んだ人 */
export type PendingPerson = { empNo: string; name: string };

/** 選択肢（value が空なら「すべて」。detail は件数） */
export type PendingChoice = { value: string; label: string; detail?: string };

/**
 * 承認状況の選択肢。「承認待ち」は自分の番の物だけ（まとめて承認できる）。「すべて」には、自分の番でない申請中の物
 * （ほかの承認者を待っている物）も入る
 */
export const PENDING_STATES = [
  { value: 'waiting', label: '承認待ち' },
  { value: '承認済', label: '承認済' },
  { value: '却下', label: '却下' },
  { value: 'all', label: 'すべて' },
] as const;

export type PendingState = (typeof PENDING_STATES)[number]['value'];

/** 種別に入る申請区分。種別にまとまらない申請区分（マスタにない古い物など）は、その字のまま 1 つの種別にする */
export function kindsOfLabel(groups: readonly PendingKind[], label: string): readonly string[] {
  if (!label) return [];
  return groups.find((g) => g.label === label)?.kinds ?? [label];
}

export function matchesPending(it: PendingItem, filter: PendingFilter): boolean {
  return (!filter.empNo || it.empNo === filter.empNo) && (filter.kinds.length === 0 || filter.kinds.includes(it.kind)) && (!filter.status || it.status === filter.status);
}

/**
 * 氏名と種別の選択肢。一覧にある物だけを出し、件数は、もう片方の条件を入れて数える（選んだあとの件数と同じになる）。
 * 選んでいる物は、読み直して一覧から消えても残す（何で絞っているかが分からなくならないように）。
 * partial（件数の上限で切られた一覧）なら、件数は本当の数でないので出さず、種別は全部出す（入っていない古い申請も選べるように）。
 * 氏名は社員番号の順（申請にはかなが入っていない）、種別は新規申請の並び・勤務表・その他の順
 */
export function pendingChoices(
  items: readonly PendingItem[],
  groups: readonly PendingKind[],
  person: PendingPerson | null,
  kind: string,
  partial: boolean,
): { people: PendingChoice[]; kinds: PendingChoice[] } {
  const labelOf = new Map(groups.flatMap((g) => g.kinds.map((k) => [k, g.label] as const)));
  const names = new Map(person ? [[person.empNo, person.name]] : []);
  const labels = new Set([...(partial ? groups.map((g) => g.label) : []), ...(kind ? [kind] : [])]);
  const byPerson = new Map<string, number>();
  const byKind = new Map<string, number>();
  const add = (m: Map<string, number>, key: string) => m.set(key, (m.get(key) ?? 0) + 1);
  for (const it of items) {
    const label = labelOf.get(it.kind) ?? it.kind;
    if (!names.has(it.empNo)) names.set(it.empNo, it.empName);
    labels.add(label);
    // '' は「すべて」の件数
    if (!kind || label === kind) for (const key of ['', it.empNo]) add(byPerson, key);
    if (!person || it.empNo === person.empNo) for (const key of ['', label]) add(byKind, key);
  }
  const choice = (value: string, label: string, counts: Map<string, number>): PendingChoice => (partial ? { value, label } : { value, label, detail: `${counts.get(value) ?? 0}件` });
  const order = groups.map((g) => g.label);
  const place = (label: string) => (order.includes(label) ? order.indexOf(label) : order.length);
  return {
    people: [choice('', 'すべて', byPerson), ...[...names].sort(([a], [b]) => (a < b ? -1 : 1)).map(([empNo, name]) => choice(empNo, name, byPerson))],
    kinds: [choice('', 'すべて', byKind), ...[...labels].sort((a, b) => place(a) - place(b)).map((label) => choice(label, label, byKind))],
  };
}
