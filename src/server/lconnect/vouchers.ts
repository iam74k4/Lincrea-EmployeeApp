// L-Connec+ の金券の API を読み、src/models/vouchers.ts の形にする（読むだけ。書き込みは、まだつないでいない）。
// 口と項目の名前は、Web 版の JS と、所有者のサインインで読んだ返事の形から（2026-12-13）。
//   - /users/me: 自分（bs が社員番号）。/money-ticket/balance: 有効期限ごとの所有金券。/money-ticket/approval/count?status=UNDECIDED: 判定待ちの件数
//   - /money-ticket/history: 履歴（offset で続き）。/money-ticket/apply/<id>: 申請 1 件。/money-ticket/transfer/<id>: 受け渡し 1 件
//   - /money-ticket/approval?status=UNDECIDED|APPROVAL: 判定する申請（未判定・判定済み）
// 日時は L-Connec+ のまま（'YYYY-MM-DD HH:MM:SS'、日本時間）。分までにする。
import type { ApplyStatus, ApprovalItem, ApprovalStep, Distribution, HistoryKind, PeopleRange, VoucherApply, VoucherHistory, VoucherLot, VoucherPerson, VoucherTransfer } from '../../models/vouchers';
import { getJson, LConnectShapeError } from './client';

type Options = { signal?: AbortSignal };

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/,/g, '')) : NaN;
  return Number.isFinite(n) ? n : 0;
};
/** 'YYYY-MM-DD HH:MM:SS' → 'YYYY-MM-DD HH:MM'（ISO の T も受ける） */
const minuteOf = (v: unknown): string => str(v).replace('T', ' ').slice(0, 16);
const dayOnly = (v: unknown): string => {
  const s = str(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
};
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

// ---- 自分 ----

export type LConnectMe = { person: VoucherPerson; email: string };

export function meOf(raw: unknown): LConnectMe {
  const d = raw as Record<string, unknown> | null;
  const id = str(d?.bs);
  if (!id) throw new LConnectShapeError();
  return { person: { id, name: str(d?.name), dept: str(d?.dept) }, email: str(d?.email) };
}

let me: Promise<LConnectMe> | null = null;

/**
 * 自分（サインインしているあいだ覚える）。画面どうしで 1 つの問い合わせを分け合うので、呼んだ画面の中断（signal）は渡さない
 */
export function myself(): Promise<LConnectMe> {
  if (!me) {
    const asked = getJson<unknown>('/users/me').then(meOf);
    me = asked;
    asked.catch(() => {
      if (me === asked) me = null;
    });
  }
  return me;
}

/** 覚えていた自分を忘れる（サインインし直した・ログアウトした） */
export function forgetMyself(): void {
  me = null;
}

// ---- 所有金券・件数・履歴 ----

/** 有効期限ごとの所有金券（期限の近い順。0 円の束は出さない） */
export function lotsOf(raw: unknown): VoucherLot[] {
  return list(raw)
    .map((r) => ({ expire: dayOnly(r.expire), amount: num(r.amounts) }))
    .filter((lot) => lot.expire && lot.amount > 0)
    .sort((a, b) => a.expire.localeCompare(b.expire));
}

export async function fetchLots(options: Options = {}): Promise<VoucherLot[]> {
  return lotsOf(await getJson<unknown>('/money-ticket/balance', {}, options));
}

/** 自分が判定する申請の件数（未判定） */
export async function fetchPendingCount(options: Options = {}): Promise<number> {
  const d = await getJson<{ count?: unknown }>('/money-ticket/approval/count', { status: 'UNDECIDED' }, options);
  return num(d?.count);
}

/** 履歴の種別（L-Connec+ の type の名前）。知らない種別は null（出さない） */
const KIND_OF: Record<string, HistoryKind> = {
  受け取り: 'receive',
  受け渡し: 'give',
  金券精算申請: 'apply',
  インポート: 'import',
  インセンティブ: 'incentive',
};

export function historyOf(raw: unknown): VoucherHistory[] {
  return list(raw).flatMap((r) => {
    const kind = KIND_OF[str(r.type)];
    const id = str(r.id);
    if (!kind) return [];
    return [
      {
        id: `${kind}:${id}:${str(r.created_at)}`,
        kind,
        amount: Math.abs(num(r.amounts)),
        contents: str(r.contents),
        at: minuteOf(r.created_at),
        status: kind === 'apply' || kind === 'incentive' ? (str(r.status) as ApplyStatus) || null : null,
        detailId: kind === 'import' || !id ? null : id,
      },
    ];
  });
}

/** 履歴（新しい順。offset から先の 1 回ぶん） */
export async function fetchHistory(offset: number, options: Options = {}): Promise<VoucherHistory[]> {
  return historyOf(await getJson<unknown>('/money-ticket/history', offset > 0 ? { offset } : {}, options));
}

// ---- 申請 ----

const DISTRIBUTOR = '配分者';
const PEOPLE: readonly string[] = ['1〜5', '6〜10', '11〜'];

/**
 * 申請 1 件。meId は自分の社員番号（自分の申請か・自分が判定する番か）。
 * 自分が判定する番かは、Web 版と同じく、判定者のうちの自分（最初の 2 つまで）に「未判定」があるか
 */
export function applyOf(raw: unknown, meId: string): VoucherApply {
  const d = raw as Record<string, unknown> | null;
  const id = str(d?.apply_id);
  if (!d || !id) throw new LConnectShapeError();
  const judges = list(d.authorizer);
  const person = (r: Record<string, unknown>): VoucherPerson => ({ id: str(r.authorizer_bs), name: str(r.name), dept: str(r.dept) });
  const distributions: Distribution[] = judges.filter((r) => str(r.approval_type) === DISTRIBUTOR).map((r) => ({ person: person(r), amount: num(r.amounts), judgment: str(r.judgment) }));
  const steps: ApprovalStep[] = judges
    .filter((r) => str(r.approval_type) !== DISTRIBUTOR)
    .map((r) => ({ label: str(r.approval_type), approver: str(r.name) ? person(r) : null, judgment: str(r.judgment), at: minuteOf(r.judgmented_at) || null, comment: str(r.comment) }));
  const mine = judges.filter((r) => str(r.authorizer_bs) === meId);
  const people = str(d.people_number);
  const online = str(d.online);
  return {
    id,
    applyNo: str(d.display_apply_id),
    status: str(d.apply_status),
    applicant: { id: str(d.applicant_bs), name: str(d.applicant_name), dept: str(d.applicant_dept) },
    mine: !!meId && str(d.applicant_bs) === meId,
    myTurn: mine.slice(0, 2).some((r) => str(r.judgment) === '未判定'),
    createdAt: minuteOf(d.created_at),
    category: str(d.apply_category),
    usage: str(d.apply_usage_classification),
    summary: str(d.apply_usage_classification_detail),
    useDate: dayOnly(d.use_date),
    useDateReason: str(d.use_date_reason),
    people: (PEOPLE.includes(people) ? people : '') as PeopleRange,
    soloReason: str(d.distributor_number_reason),
    online: online === 'オンライン' ? true : online === 'リアル' ? false : null,
    note: str(d.comment),
    amount: num(d.amounts),
    receiptTotal: num(d.receipt_total_amounts),
    receipts: [],
    receiptFiles: str(d.receipt_images)
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean),
    paymentDate: dayOnly(d.payment_at) || null,
    distributions,
    steps,
  };
}

export async function fetchApply(id: string, meId: string, options: Options = {}): Promise<VoucherApply | null> {
  const d = await getJson<unknown>(`/money-ticket/apply/${encodeURIComponent(id)}`, {}, options);
  return d ? applyOf(d, meId) : null;
}

// ---- 受け渡し ----

/** 受け渡し 1 件。direction は、自分が受け取ったか・わたしたか（L-Connec+ の返事には社員番号がないので、開いた履歴の種別から） */
export function transferOf(raw: unknown, direction: VoucherTransfer['direction']): VoucherTransfer {
  const d = raw as Record<string, unknown> | null;
  const id = str(d?.transfer_id);
  if (!d || !id) throw new LConnectShapeError();
  return {
    id,
    direction,
    amount: Math.abs(num(d.amounts)),
    from: { id: '', name: str(d.from_name), dept: str(d.from_dept) },
    to: { id: '', name: str(d.to_name), dept: str(d.to_dept) },
    expire: dayOnly(d.expire),
    at: minuteOf(d.created_at),
    message: str(d.purpose),
  };
}

export async function fetchTransfer(id: string, direction: VoucherTransfer['direction'], options: Options = {}): Promise<VoucherTransfer | null> {
  const d = await getJson<unknown>(`/money-ticket/transfer/${encodeURIComponent(id)}`, {}, options);
  return d ? transferOf(d, direction) : null;
}

// ---- 判定する申請 ----

export function approvalsOf(raw: unknown): ApprovalItem[] {
  return list(raw).flatMap((r) => {
    const id = str(r.apply_id);
    if (!id) return [];
    return [
      {
        id,
        applyNo: str(r.display_apply_id),
        applicant: { id: '', name: str(r.name), dept: str(r.applicant_department_name) },
        createdAt: minuteOf(r.created_at),
        category: str(r.apply_category),
        usage: str(r.apply_usage_classification),
        amount: num(r.amounts),
        status: str(r.apply_status),
      },
    ];
  });
}

/** 判定する申請（decided: 判定済み。新しい順の最初の 1 回ぶん） */
export async function fetchApprovals(decided: boolean, options: Options = {}): Promise<ApprovalItem[]> {
  return approvalsOf(await getJson<unknown>('/money-ticket/approval', { offset: 0, status: decided ? 'APPROVAL' : 'UNDECIDED' }, options));
}
