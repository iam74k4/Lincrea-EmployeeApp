// L-Connec+ の金券の API を読み書きし、src/models/vouchers.ts の形と行き来する。
// 口と項目の名前は、Web 版の JS と、所有者のサインインで読んだ返事の形から（2026-12-13）。
//   - /users/me: 自分（bs が社員番号）。/users: 社員の一覧（相手・被配分者・承認者を選ぶ）。/money-ticket/authorizer-route: 自分の承認の経路
//   - /money-ticket/balance: 有効期限ごとの所有金券。/money-ticket/approval/count?status=UNDECIDED: 判定待ちの件数
//   - /money-ticket/history: 履歴（offset で続き）。/money-ticket/apply/<id>: 申請 1 件。/money-ticket/transfer/<id>: 受け渡し 1 件
//   - /money-ticket/approval?status=UNDECIDED|APPROVAL: 判定する申請（未判定・判定済み）
//   - 書き込み（Web 版と同じ本文）: POST /money-ticket/transfer（わたす）・POST /money-ticket/apply（申請）・
//     PUT /money-ticket/apply/<id>/judgment（判定）
// 日時は L-Connec+ のまま（'YYYY-MM-DD HH:MM:SS'、日本時間）。分までにする。
// 社員の一覧（社員番号・名前・部署・部門コード・職位。2026-12-13 に確かめた。メールアドレスもかなも入っていない）は、メモリにだけ置き、
// ログに出さない。
import type {
  ApplyCategory,
  ApplyDraft,
  ApplyStatus,
  ApprovalItem,
  ApprovalStep,
  Approver,
  BankAccount,
  Distribution,
  HistoryKind,
  Judgment,
  PeopleRange,
  Receipt,
  TransferDraft,
  VoucherApply,
  VoucherHistory,
  VoucherLot,
  VoucherPerson,
  VoucherTransfer,
} from '../../models/vouchers';
import { getJson, LConnectShapeError, sendJson } from './client';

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

/**
 * 自分。deptCode は部門コード（申請の被配分者の pno）、position は職位のコード（承認者に選べる人の決まり）。
 * bankAccounts は選べる振込先口座（L-Connec+ の available_bank_account: "0" は給与口座だけ、"1" はその他口座も）
 */
export type LConnectMe = {
  person: VoucherPerson;
  email: string;
  deptCode: string;
  position: string;
  bankAccounts: BankAccount[];
  defaultBankAccount: BankAccount;
};

const BANK_OF: Record<string, BankAccount> = { '0': '給与口座', '1': 'その他口座' };
const BANK_CODE: Record<BankAccount, string> = { 給与口座: '0', その他口座: '1' };

export function meOf(raw: unknown): LConnectMe {
  const d = raw as Record<string, unknown> | null;
  const id = str(d?.bs);
  if (!id) throw new LConnectShapeError();
  const available = str(d?.available_bank_account);
  const bankAccounts: BankAccount[] = available === '1' ? ['給与口座', 'その他口座'] : ['給与口座'];
  const chosen = BANK_OF[str(d?.default_bank_account)];
  return {
    person: { id, name: str(d?.name), dept: str(d?.dept) },
    email: str(d?.email),
    deptCode: str(d?.dept_code),
    position: str(d?.position),
    bankAccounts,
    defaultBankAccount: chosen && bankAccounts.includes(chosen) ? chosen : bankAccounts[0],
  };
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

/** 覚えていた自分と社員の一覧を忘れる（サインインし直した・ログアウトした） */
export function forgetMyself(): void {
  me = null;
  directory = null;
}

// ---- 社員の一覧 ----

/**
 * 社員の一覧の 1 人（この中だけで使う。画面には VoucherPerson だけ渡す）。email は一覧に入っていない（空）。
 * Web 版は一覧の email をそのまま本文に入れるので、入っていれば同じく送る
 */
type Member = { person: VoucherPerson; email: string; deptCode: string; position: string };

export function membersOf(raw: unknown): Member[] {
  return list(raw).flatMap((r) => {
    const id = str(r.bs);
    if (!id) return [];
    return [{ person: { id, name: str(r.name), dept: str(r.dept) }, email: str(r.email), deptCode: str(r.dept_code), position: str(r.position) }];
  });
}

let directory: Promise<Member[]> | null = null;

/** 社員の一覧（サインインしているあいだ覚える。Web 版も、サインインのときに一度だけ読む） */
function members(): Promise<Member[]> {
  if (!directory) {
    const asked = getJson<unknown>('/users').then(membersOf);
    directory = asked;
    asked.catch(() => {
      if (directory === asked) directory = null;
    });
  }
  return directory;
}

/** 社員の一覧を読んでおく（入力の画面を開くとき。社員を探すシートの中で、サインインが要ることにならないように） */
export async function preloadMembers(): Promise<void> {
  await members();
}

/**
 * 承認者に選べる職位の下限（Web 版と同じ: 自分の職位が 1011 以下か分からなければ 1010、それより上なら 1020。
 * 職位のコードは同じ桁の数字の字なので、字の大小で比べる）
 */
export function approverFloorOf(myPosition: string): string {
  return !myPosition || myPosition <= '1011' ? '1010' : '1020';
}

/**
 * 選べる社員（一覧の並びのまま。探す・並べるのは src/vouchers/peopleSearch.ts）。role が approver なら、承認者に選べる職位の人だけ
 */
export async function listMembers(role: 'anyone' | 'approver'): Promise<VoucherPerson[]> {
  const [all, mine] = await Promise.all([members(), role === 'approver' ? myself() : null]);
  const floor = mine ? approverFloorOf(mine.position) : '';
  return all.filter((m) => !floor || m.position >= floor).map((m) => m.person);
}

/** 社員のメールアドレス（一覧に入っていなければ undefined）と部門コード（本文に入れる。一覧にいなければ空） */
async function memberOf(id: string): Promise<{ email: string | undefined; deptCode: string }> {
  const found = (await members()).find((m) => m.person.id === id);
  return { email: found?.email || undefined, deptCode: found?.deptCode ?? '' };
}

// ---- 所有金券・件数・履歴 ----

/** 読んだ有効期限の、L-Connec+ の書き方のまま（わたすときは、Web 版と同じく、この字のまま送る） */
const expireAsRead = new Map<string, string>();

/** 有効期限ごとの所有金券（期限の近い順。0 円の束は出さない） */
export function lotsOf(raw: unknown): VoucherLot[] {
  return list(raw)
    .map((r) => {
      const expire = dayOnly(r.expire);
      if (expire) expireAsRead.set(expire, str(r.expire));
      return { expire, amount: num(r.amounts) };
    })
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

/**
 * 履歴の行。offset は、この 1 回ぶんを読み始めた位置。出さない行（知らない種別）も数えて、行ごとに「次の位置」（next）を持たせる
 * （続きを、出している件数ではなく、L-Connec+ の一覧での位置から読むため。出さない行があっても、同じ所を読み直し続けない）
 */
export function historyOf(raw: unknown, offset = 0): VoucherHistory[] {
  return list(raw).flatMap((r, i) => {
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
        next: offset + i + 1,
      },
    ];
  });
}

/** 1 回の「続きを読む」で、出せる行が 1 つもない回を読み飛ばす回数の上限（読み続けて止まらないことがないように） */
const SKIP_EMPTY_PAGES = 5;

/**
 * offset から先の 1 回ぶんを読んで、出せる行にする。L-Connec+ が行を返したのに出せる行が 1 つもなければ（どれも知らない種別など）、
 * その先を続けて読む: 0 件を返すと、画面は「もう続きはない」と受け取って、その先の行が出なくなるため
 */
export async function readPage<T>(offset: number, read: (offset: number) => Promise<unknown>, rows: (raw: unknown, offset: number) => T[]): Promise<T[]> {
  let at = offset;
  for (let i = 0; i <= SKIP_EMPTY_PAGES; i++) {
    const raw = await read(at);
    const found = rows(raw, at);
    const count = list(raw).length;
    if (found.length > 0 || count === 0) return found;
    at += count;
  }
  return [];
}

/** 履歴（新しい順。offset から先の 1 回ぶん） */
export async function fetchHistory(offset: number, options: Options = {}): Promise<VoucherHistory[]> {
  return readPage(offset, (at) => getJson<unknown>('/money-ticket/history', at > 0 ? { offset: at } : {}, options), historyOf);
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
  // 自分が判定する番か: Web 版と同じく、判定者のうちの自分（最初の 2 つまで）に「未判定」があるか
  const pending = mine.slice(0, 2).find((r) => str(r.judgment) === '未判定');
  const isMine = !!meId && str(d.applicant_bs) === meId;
  const share = isMine ? undefined : mine.find((r) => str(r.approval_type) === DISTRIBUTOR);
  const people = str(d.people_number);
  const online = str(d.online);
  return {
    id,
    applyNo: str(d.display_apply_id),
    status: str(d.apply_status),
    applicant: { id: str(d.applicant_bs), name: str(d.applicant_name), dept: str(d.applicant_dept) },
    mine: isMine,
    myTurn: !!pending,
    myStep: pending ? str(pending.approval_type) || null : null,
    myShare: share ? num(share.amounts) : null,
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
    receipts: receiptsOf(d.receipt_images),
    paymentDate: dayOnly(d.payment_at) || null,
    distributions,
    steps,
  };
}

/** 領収書の置き場の名前（カンマ区切り）→ 領収書。拡張子が pdf のものは PDF */
export function receiptsOf(v: unknown): Receipt[] {
  return str(v)
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((id) => ({ kind: 'file', id, pdf: /\.pdf$/i.test(id), local: null }));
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

export function approvalsOf(raw: unknown, offset = 0): ApprovalItem[] {
  return list(raw).flatMap((r, i) => {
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
        next: offset + i + 1,
      },
    ];
  });
}

/** 判定する申請（decided: 判定済み。新しい順。offset から先の 1 回ぶん。Web 版と同じく、offset はいま出している件数） */
export async function fetchApprovals(decided: boolean, offset = 0, options: Options = {}): Promise<ApprovalItem[]> {
  const status = decided ? 'APPROVAL' : 'UNDECIDED';
  return readPage(offset, (at) => getJson<unknown>('/money-ticket/approval', { offset: at, status }, options), approvalsOf);
}

// ---- 書き込み ----

/** 金券をわたす（Web 版と同じく、相手ごと・有効期限ごとに 1 件。金額が 0 の組は送らない。purpose はメッセージ） */
export function transferBodyOf(draft: TransferDraft, lots: readonly VoucherLot[]): { bs: string; amounts: number; expire: string; purpose: string }[] {
  return draft.recipients.flatMap((r) =>
    r.amounts.flatMap((amount, i) => (amount > 0 && lots[i] ? [{ bs: r.person.id, amounts: amount, expire: expireAsRead.get(lots[i].expire) ?? lots[i].expire, purpose: draft.message }] : [])),
  );
}

export async function sendTransfer(draft: TransferDraft, lots: readonly VoucherLot[]): Promise<void> {
  const body = transferBodyOf(draft, lots);
  if (body.length === 0) throw new Error('わたす金額を入力してください。');
  await sendJson('POST', '/money-ticket/transfer', body);
}

/** 申請を判定する（Web 版と同じ。差し戻しはコメントが要る） */
export async function sendJudgment(id: string, judgment: Judgment, comment: string): Promise<void> {
  await sendJson('PUT', `/money-ticket/apply/${encodeURIComponent(id)}/judgment`, { judgment: judgment === 'approve' ? 'APPROVAL' : 'REJECTION', comment });
}

/** 承認者の種類のコード（Web 版の approvalType）と、経路の名前がないときの見出し */
const APPROVER_CODE: Record<Approver['role'], string> = { first: '2', final: '3' };
export const APPROVER_LABEL: Record<Approver['role'], string> = { first: '第１承認', final: '最終承認' };

/** 自分の承認の経路（Web 版と同じく、1 行目が第１承認者、ほかは最終承認者） */
export function routeOf(raw: unknown): Approver[] {
  return list(raw).flatMap((r) => {
    const id = str(r.authorizer_bs);
    if (!id) return [];
    const role: Approver['role'] = num(r.rowNo) === 1 ? 'first' : 'final';
    return [{ role, person: { id, name: str(r.name), dept: str(r.dept) }, route: str(r.route) || APPROVER_LABEL[role] }];
  });
}

export async function fetchRoute(): Promise<Approver[]> {
  return routeOf(await getJson<unknown>('/money-ticket/authorizer-route'));
}

const CATEGORY_CODE: Record<ApplyCategory, string> = { 一般: '1', 社内交際費: '2' };
const USAGE_CODE: Record<string, string> = { '飲食・差入': '11', 物品購入: '12', ゴルフ: '13', レジャー: '14', 凛カップ景品: '21', LMO: '22', 祀: '23' };
const PEOPLE_CODE: Record<Exclude<PeopleRange, ''>, string> = { '1〜5': '1', '6〜10': '2', '11〜': '3' };

/**
 * 本文の人（部門コードは社員の一覧から）。email は、本人は /users/me のもの（無ければ空）、ほかの人は社員の一覧のもの。
 * 社員の一覧にも承認の経路にもメールアドレスは入っていないので、Web 版の本文は、本人のほかは email の項目ごと無い
 * （undefined を JSON にすると消える）。undefined なら、アプリも項目を入れない
 */
export type Who = { person: VoucherPerson; email: string | undefined; deptCode: string };

/** 本文に入れる人: 本人・被配分者（draft.distributions と同じ並び）・承認者のメールアドレス（draft.approvers と同じ並び） */
export type ApplyPeople = { me: Who; others: readonly Who[]; approverEmails: readonly (string | undefined)[] };

/** email が分からなければ、項目ごと入れない（Web 版と同じ） */
const emailOf = (email: string | undefined) => (email === undefined ? {} : { email });

/** 画面で聞いた・要った項目（src/vouchers/voucherRules.ts の決まり） */
export type ApplyNeeds = { dateReason: boolean; soloReason: boolean; online: boolean };

/**
 * 申請の本文（Web 版の「申請」と同じ形・同じ値）。
 * - 被配分者は本人が先頭（本人の分は 金券使用額 − 配分合計額。0 円なら入れない）。pno は部門コード（社内交際費は "90"）
 * - 人数は、一般の物品購入なら空、社内交際費は "1"（Web 版は欄を隠して "1" を送る）
 * - リアル/オンラインは、聞かないときは Web 版の初めの値の "1"（リアル）
 * - 理由は、要るときだけ（ほかは空）
 */
export function applyBodyOf(draft: ApplyDraft, people: ApplyPeople, needs: ApplyNeeds) {
  const { me, others, approverEmails } = people;
  const category = CATEGORY_CODE[draft.category];
  const usage = USAGE_CODE[draft.usage];
  if (!category || !usage || draft.amount === null || draft.receiptTotal === null) throw new Error('入力内容を確かめてください。');
  const entertainment = draft.category === '社内交際費';
  const own = draft.amount - draft.distributions.reduce((sum, d) => sum + d.amount, 0);
  const row = (w: Who, amounts: number) => ({
    authorizer_bs: w.person.id,
    name: w.person.name,
    dept: w.person.dept,
    ...emailOf(w.email),
    amounts,
    pno: entertainment ? '90' : w.deptCode,
    pnoReadOnly: entertainment,
    amountsReadOnly: false,
    textType: 'text',
  });
  const peopleNumber = draft.category === '社内交際費' ? '1' : draft.usage === '物品購入' ? '' : draft.people ? PEOPLE_CODE[draft.people] : '';
  return {
    approvalStatus: '',
    displayApplyId: '',
    applyId: '',
    applyCategory: category,
    useAmounts: draft.amount,
    applyUsageClassification: usage,
    applyUsageClassificationDetail: draft.summary.trim(),
    peopleNumber,
    online: needs.online && draft.online ? '2' : '1',
    useDate: draft.useDate,
    useDateReason: needs.dateReason ? draft.useDateReason.trim() : '',
    comment: draft.note,
    receiptTotalAmounts: draft.receiptTotal,
    receiptImages: draft.receipts.filter((r) => r.kind === 'file').map((r) => r.id),
    distributorNumberReason: needs.soloReason ? draft.soloReason.trim() : '',
    distributor: [...(own > 0 ? [row(me, own)] : []), ...draft.distributions.map((d, i) => row(others[i], d.amount))],
    superior: draft.approvers.map((a, i) => ({
      approvalType: APPROVER_CODE[a.role],
      route: a.route,
      authorizer_bs: a.person.id,
      name: a.person.name,
      dept: a.person.dept,
      ...emailOf(approverEmails[i]),
    })),
    bankAccount: BANK_CODE[draft.bankAccount],
  };
}

/** 金券精算を申請する */
export async function sendApply(draft: ApplyDraft, needs: ApplyNeeds): Promise<void> {
  const mine = await myself();
  const others = await Promise.all(draft.distributions.map(async (d) => ({ person: d.person, ...(await memberOf(d.person.id)) })));
  const approverEmails = await Promise.all(draft.approvers.map(async (a) => (await memberOf(a.person.id)).email));
  const body = applyBodyOf(draft, { me: { person: mine.person, email: mine.email, deptCode: mine.deptCode }, others, approverEmails }, needs);
  await sendJson('POST', '/money-ticket/apply', body);
}
