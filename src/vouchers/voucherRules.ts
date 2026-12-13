// 金券（L-Connec+）の決まり: 種別の名前と増減・状態の色・金額の書式・入力の確かめ。
// 入力の確かめの文は、L-Connec+ の Web 版と同じもの（Web 版の JS から写した）。Web 版で確かめていない決まりは、そう書く。
import { isNationalHoliday } from '../attendance/attendanceSchedule';
import { addDays, dateOf, slash } from '../core/calendar';
import type { ApplyCategory, ApplyDraft, ApplyStatus, Approver, HistoryKind, PeopleRange, TransferDraft, VoucherLot, VoucherPerson, VoucherRank } from '../models/vouchers';

/** 利用区分（Web 版の選択肢。申請種別ごと） */
export const USAGES_OF: Record<ApplyCategory, readonly string[]> = {
  一般: ['飲食・差入', '物品購入', 'ゴルフ', 'レジャー'],
  社内交際費: ['凛カップ景品', 'LMO', '祀'],
};

/** 人数の選択肢（Web 版と同じ） */
export const PEOPLE_RANGES: readonly Exclude<PeopleRange, ''>[] = ['1〜5', '6〜10', '11〜'];

/** 人数の見せ方（L-Connec+ の値「11〜」は「11人以上」）。聞いていない（空）は「—」 */
export function peopleLabel(people: PeopleRange): string {
  if (!people) return '—';
  return people === '11〜' ? '11人以上' : `${people}人`;
}

/** 履歴の種別の名前（L-Connec+ の名前のまま） */
export const KIND_LABEL: Record<HistoryKind, string> = {
  receive: '受け取り',
  give: '受け渡し',
  apply: '金券精算申請',
  import: 'インポート',
  incentive: 'インセンティブ',
};

/** 金券が増えた履歴か（受け取り・インポート）。ほかは減った */
export function isIncrease(kind: HistoryKind): boolean {
  return kind === 'receive' || kind === 'import';
}

/** 3 桁ごとにカンマ（12500 → 12,500） */
export function yen(n: number): string {
  const digits = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return n < 0 ? `−${digits}` : digits;
}

/** 増減つき（+3,000 / −5,000）。マイナスは字の幅のそろう「−」 */
export function signedYen(kind: HistoryKind, amount: number): string {
  return `${isIncrease(kind) ? '+' : '−'}${yen(amount)}`;
}

/** 判定のしるしの色（L-Connec+ の判定の名前）: 承認は緑、差し戻し・修正依頼は赤、未判定は待ち、スキップ・取消しは灰 */
export function judgmentTone(judgment: string): 'ok' | 'wait' | 'stop' | 'plain' {
  if (judgment === '承認') return 'ok';
  if (judgment === '差し戻し' || judgment === '修正依頼') return 'stop';
  if (judgment === '未判定') return 'wait';
  return 'plain';
}

/** 状態のしるしの色: 済んだものは緑、差し戻し・修正依頼（申請した人が直す）は赤、取消しは灰、ほかは待ち */
export function statusTone(status: ApplyStatus): 'ok' | 'wait' | 'stop' | 'plain' {
  if (status === '決済完了' || status === '総務承認済み') return 'ok';
  if (status === '差し戻し' || status === '修正依頼') return 'stop';
  if (status === '取消し') return 'plain';
  return 'wait';
}

/** 所有金券の合計 */
export function totalOf(lots: readonly VoucherLot[]): number {
  return lots.reduce((sum, lot) => sum + lot.amount, 0);
}

/** 有効期限まで 31 日以内（期限間近の札を出す） */
export function expiresSoon(lot: VoucherLot, today: string): boolean {
  return lot.expire >= today && lot.expire <= addDays(today, 31);
}

/** 土日祝日か（使用日が土日祝日なら、理由を書く） */
export function isOffDay(day: string): boolean {
  const d = dateOf(day);
  return d.getDay() === 0 || d.getDay() === 6 || isNationalHoliday(d);
}

/** 入力の金額（数字だけ拾う。空・数でなければ null） */
export function amountOf(text: string): number | null {
  const digits = text.replace(/[,，\s円]/g, '').replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/** わたす金額の合計 */
export function transferTotal(draft: TransferDraft): number {
  return draft.recipients.reduce((sum, r) => sum + r.amounts.reduce((a, n) => a + n, 0), 0);
}

/** 有効期限ごとの、わたしたあとの残り（lots と同じ並び。負なら足りない） */
export function remainingAfter(lots: readonly VoucherLot[], draft: TransferDraft): number[] {
  return lots.map((lot, i) => lot.amount - draft.recipients.reduce((sum, r) => sum + (r.amounts[i] ?? 0), 0));
}

/** 相手に足してよいか（自分・同じ人は足さない。Web 版と同じ文） */
export function recipientProblem(person: VoucherPerson, me: VoucherPerson, draft: TransferDraft): string | null {
  if (person.id === me.id) return '自身を指定することはできません。';
  if (draft.recipients.some((r) => r.person.id === person.id)) return '同じユーザが含まれています。';
  return null;
}

/** わたす前の確かめ（問題がなければ null） */
export function transferProblem(draft: TransferDraft, lots: readonly VoucherLot[]): string | null {
  if (draft.recipients.length === 0) return 'わたす相手を選択してください。';
  const silent = draft.recipients.find((r) => r.amounts.every((n) => n === 0));
  if (silent) return `${silent.person.name}さんにわたす金額を入力してください。`;
  const short = remainingAfter(lots, draft).findIndex((left) => left < 0);
  if (short >= 0) return `有効期限 ${slash(lots[short].expire)} の金券が足りません。`;
  if (draft.message.length > 200) return 'メッセージは 200 文字以下で入力してください。';
  return null;
}

/** 配分合計額 */
export function distributionTotal(draft: Pick<ApplyDraft, 'distributions'>): number {
  return draft.distributions.reduce((sum, d) => sum + d.amount, 0);
}

/**
 * 等級で振り分けるときの割合（10 倍した整数。小数の足し算の誤差を出さないため）。アプリだけの決まり（Web 版にはない）。
 * 段（AW 1・OD 2・…・IA 7）が 1 つ上がるごとに 0.5、段の中の号（1〜5。数が大きいほど上）が 1 つ上がるごとに 0.1 増やす:
 * AW1 1.0・AW4 1.3・OD1 1.5・SC3 2.2・IA5 4.4。号は 5 までなので、段の中でいちばん上の号でも、次の段の 1 号を越えない。
 * 段の分からない人（SCR・等級のない人・等級を読めなかった人）は 1.0
 */
export function rankWeight(rank: VoucherRank | null | undefined): number {
  if (!rank || rank.tier === null) return 10;
  const level = Math.min(Math.max(rank.level, 1), 5);
  return 10 + (rank.tier - 1) * 5 + (level - 1);
}

/** 等級で振り分けた配分金額の単位（1,000 円未満は切り捨てる。所有者の決め、2026-12-14） */
export const SPLIT_UNIT = 1000;

/**
 * 金券使用額を、本人と被配分者の割合で分けた、被配分者それぞれの配分金額（SPLIT_UNIT 未満は切り捨て）。
 * 本人の分は「金券使用額 − 配分合計額」なので、切り捨てた端数は本人が持つ。ただし、そのままでは申請できない振り分けは直す:
 * - 0 円になる被配分者には、本人の分から SPLIT_UNIT を回す（割合の大きい人から。0 円の配分は L-Connec+ が受け付けない）
 * - 本人の分が ownMax（本人の所有金券）を超えるときは、本人の分から SPLIT_UNIT ずつ、割合の額に比べて少ない人へ回す
 * 金券使用額が少なく、全員に SPLIT_UNIT を回せないときは、0 円の人が残る
 */
export function splitByWeights(amount: number, ownWeight: number, weights: readonly number[], ownMax = Infinity): number[] {
  const total = ownWeight + weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return weights.map(() => 0);
  // 割り算は 1 回にする（割り切れるときに、小数の誤差で 1 単位下がらないように）
  const out = weights.map((w) => Math.floor((amount * w) / (total * SPLIT_UNIT)) * SPLIT_UNIT);
  let own = amount - out.reduce((sum, a) => sum + a, 0);
  const heavyFirst = weights.map((_, i) => i).sort((a, b) => weights[b] - weights[a] || a - b);
  for (const i of heavyFirst) {
    if (out[i] > 0 || own < SPLIT_UNIT) continue;
    out[i] = SPLIT_UNIT;
    own -= SPLIT_UNIT;
  }
  while (own > ownMax && own >= SPLIT_UNIT && out.length > 0) {
    // 割合の額（端数まで）に比べて、いちばん少ない人（同じなら前の人）
    let at = 0;
    for (let i = 1; i < out.length; i++) {
      if (amount * weights[i] - out[i] * total > amount * weights[at] - out[at] * total) at = i;
    }
    out[at] += SPLIT_UNIT;
    own -= SPLIT_UNIT;
  }
  return out;
}

/** 人数を聞くか（Web 版: 一般の、物品購入でないとき） */
export function asksPeople(draft: Pick<ApplyDraft, 'category' | 'usage'>): boolean {
  return draft.category === '一般' && draft.usage !== '物品購入';
}

/** リアル/オンラインを聞くか（Web 版: 一般の飲食・差入とレジャー、社内交際費のすべて） */
export function asksOnline(draft: Pick<ApplyDraft, 'category' | 'usage'>): boolean {
  return draft.category === '社内交際費' || draft.usage === '飲食・差入' || draft.usage === 'レジャー';
}

/** 使用日の理由が要るか（Web 版: 一般の飲食・差入で、使用日が土日祝日） */
export function needsDateReason(draft: Pick<ApplyDraft, 'category' | 'usage' | 'useDate'>): boolean {
  return draft.category === '一般' && draft.usage === '飲食・差入' && draft.useDate !== '' && isOffDay(draft.useDate);
}

/** 被配分者数の理由が要るか（Web 版: 一般の飲食・差入とレジャーで、本人のほかに被配分者がいない「１人精算」） */
export function needsSoloReason(draft: Pick<ApplyDraft, 'category' | 'usage' | 'distributions'>): boolean {
  return draft.category === '一般' && (draft.usage === '飲食・差入' || draft.usage === 'レジャー') && draft.distributions.length === 0;
}

/** 領収書の枚数の上限（Web 版と同じ） */
export const MAX_RECEIPTS = 20;

/**
 * 申請の前の確かめ: 問題の文を、Web 版の確かめの順にすべて（なければ空）。文は Web 版と同じ（Web 版の JS から写した）。
 * 利用区分・使用日・人数を選んでいないときと、自分の金券から使う額（金券使用額 − 配分合計額）が所有金券を超えるときは、
 * Web 版では画面の作りで起きない・L-Connec+ が断るもので、アプリが先に確かめる。
 * 金額どうしを比べる確かめは、比べる金額が入っているときだけ
 */
export function applyProblems(draft: ApplyDraft, balance: number): string[] {
  const out: string[] = [];
  const check = (failed: boolean, text: string) => {
    if (failed) out.push(text);
  };
  const amount = draft.amount;
  const receiptTotal = draft.receiptTotal;
  check(amount === null, '金券使用額は数値を入力してください。');
  check(amount === 0, '金券使用額は０より大きい値を入力してください。');
  check(!draft.usage, '利用区分を選択してください。');
  check(!draft.useDate, '使用日を選択してください。');
  check(asksPeople(draft) && !draft.people, '人数を選択してください。');
  check(!draft.summary.trim(), '摘要は、必須です。');
  check(needsDateReason(draft) && !draft.useDateReason.trim(), '使用日が土日祝日の場合、必須です。');
  check(draft.useDateReason.length > 100, '理由(使用日)は 100 文字以下で入力してください。');
  check(needsSoloReason(draft) && !draft.soloReason.trim(), '1人申請時の場合、必須です。');
  check(draft.soloReason.length > 100, '理由(被配分者数)は 100 文字以下で入力してください。');
  check(draft.note.length > 500, '備考欄は 500 文字以下で入力してください。');
  check(receiptTotal === null, '領収書合計金額は数値を入力してください。');
  check(receiptTotal === 0, '領収書合計金額は０より大きい値を入力してください。');
  check(draft.receipts.length > MAX_RECEIPTS, '領収書は最大２０枚まで添付できます。');
  check(draft.approvers.length === 0, '承認者情報を入力してください。');
  check(draft.distributions.some((d) => d.amount === 0), '配分金額は０より大きい値を入力してください。');
  if (amount) {
    check(!!receiptTotal && receiptTotal < amount, '金券使用額は、領収書の合計金額以下にしてください。');
    const own = amount - distributionTotal(draft);
    check(own < 0, '配分合計額は、金券使用額以下にしてください。');
    check(own > balance, '所有金券が足りません。');
  }
  return out;
}

/** 申請の前の確かめの、はじめの 1 つ（問題がなければ null） */
export function applyProblem(draft: ApplyDraft, balance: number): string | null {
  return applyProblems(draft, balance)[0] ?? null;
}

/** 第１承認者を足せる人数（Web 版と同じ） */
export const MAX_FIRST_APPROVERS = 3;

/** 承認者に選んでよいか（自分・もう入っている人は選ばない） */
export function approverProblem(person: VoucherPerson, me: VoucherPerson, approvers: readonly Approver[]): string | null {
  if (person.id === me.id) return '自身を指定することはできません。';
  if (approvers.some((a) => a.person.id === person.id)) return '同じユーザが含まれています。';
  return null;
}

/** 判定の前の確かめ（差し戻しはコメントが要る。200 文字まで。Web 版と同じ文） */
export function judgmentProblem(judgment: 'approve' | 'reject', comment: string): string | null {
  if (judgment === 'reject' && !comment.trim()) return '判定コメントを入力してください。';
  if (comment.length > 200) return '判定コメントは 200 文字以下で入力してください。';
  return null;
}

/** 日時（'YYYY-MM-DD HH:MM'）の日付のところ */
export function dayOf(at: string): string {
  return at.slice(0, 10);
}

/** 日時の時刻のところ（'HH:MM'） */
export function timeOf(at: string): string {
  return at.slice(11, 16);
}
