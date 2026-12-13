// 金券（L-Connec+）の見本（サーバーには聞かない）。L-Connec+ につなぐ前の画面づくりと、審査用のデモに使う。
// 金券・履歴・申請は端末のメモリに持つ（わたす・申請・判定は、この見本だけを変える。アプリを閉じると元に戻る）。
// 名前・店はすべて作り物。日付は今日から数えて置く（開くたびに同じ並びになる）。
import { addDays, dateOf, monthEnd, shiftMonth } from '../core/calendar';
import { japanTime, todayString } from '../core/clock';
import type {
  ApplyDraft,
  ApplyStatus,
  ApprovalItem,
  ApprovalStep,
  Approver,
  Judgment,
  Receipt,
  TransferDraft,
  VoucherApply,
  VoucherHistory,
  VoucherLot,
  VoucherPerson,
  VoucherRank,
  VoucherTransfer,
  VoucherUnit,
} from '../models/vouchers';
import { asksOnline, distributionTotal, isOffDay, needsDateReason, needsSoloReason } from '../vouchers/voucherRules';
import { DEMO_PERSON } from './demoAccount';

export const DEMO_VOUCHER_ME: VoucherPerson = { id: 'me', name: DEMO_PERSON, dept: 'デモ部 見本課' };

/** 見本の社員と、そのかな（本物は、かなを EZCraft の社員の表から引く） */
const SAMPLE_PEOPLE: [id: string, name: string, kana: string, dept: string][] = [
  ['p01', '山田 太郎', 'ヤマダ タロウ', '営業部'],
  ['p02', '佐藤 花子', 'サトウ ハナコ', '総務部'],
  ['p03', '鈴木 一郎', 'スズキ イチロウ', '開発部'],
  ['p04', '高橋 健', 'タカハシ ケン', '開発部'],
  ['p05', '田中 美咲', 'タナカ ミサキ', '営業部'],
  ['p06', '中村 陽子', 'ナカムラ ヨウコ', '管理部'],
  ['p07', '伊藤 翔', 'イトウ ショウ', '開発部'],
  ['p08', '佐藤 健太', 'サトウ ケンタ', '開発部'],
  ['p09', '佐藤 美穂', 'サトウ ミホ', '営業部'],
  ['p10', '小林 直樹', 'コバヤシ ナオキ', '人事総務部'],
];
const PEOPLE: VoucherPerson[] = SAMPLE_PEOPLE.map(([id, name, , dept]) => ({ id, name, dept }));

/** 見本の社員のかな（社員番号 → かな） */
export const DEMO_READINGS: ReadonlyMap<string, string> = new Map(SAMPLE_PEOPLE.map(([id, , kana]) => [id, kana]));
/** 見本の組織（被配分者をまとめて選ぶとき）。自分は見本チーム・見本ブロック・デモ本部に属する */
export const DEMO_UNITS: readonly VoucherUnit[] = [
  { id: 'u-honbu', name: 'デモ本部', kind: '本部', memberIds: ['me', 'p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10'] },
  { id: 'u-block', name: '見本ブロック', kind: 'ブロック', memberIds: ['me', 'p01', 'p03', 'p04', 'p05', 'p07', 'p08', 'p09'] },
  { id: 'u-team', name: '見本チーム', kind: 'チーム', memberIds: ['me', 'p03', 'p04', 'p07', 'p08'] },
  { id: 'u-sales', name: '営業チーム', kind: 'チーム', memberIds: ['p01', 'p05', 'p09'] },
  { id: 'u-admin', name: '管理ブロック', kind: 'ブロック', memberIds: ['p02', 'p06', 'p10'] },
];

/** 見本の社員の等級（等級で振り分けるとき。p06 は等級なし） */
export const DEMO_RANKS: ReadonlyMap<string, VoucherRank> = new Map<string, VoucherRank>([
  ['me', { label: 'AW3', tier: 1, level: 3 }],
  ['p01', { label: 'SC2', tier: 3, level: 2 }],
  ['p02', { label: 'OD1', tier: 2, level: 1 }],
  ['p03', { label: 'SI4', tier: 4, level: 4 }],
  ['p04', { label: 'SP1', tier: 5, level: 1 }],
  ['p05', { label: 'AW1', tier: 1, level: 1 }],
  ['p07', { label: 'OD3', tier: 2, level: 3 }],
  ['p08', { label: 'AW2', tier: 1, level: 2 }],
  ['p09', { label: 'SC1', tier: 3, level: 1 }],
  ['p10', { label: 'SA2', tier: 6, level: 2 }],
]);
const byId = (id: string) => PEOPLE.find((p) => p.id === id)!;

/** 自分の申請の承認者（第１承認者は選び直せる。最終承認者は決まっている） */
const FIRST = byId('p03');
const FINAL = byId('p04');
const GENERAL_AFFAIRS = byId('p10');

type State = {
  lots: VoucherLot[];
  history: VoucherHistory[];
  applies: Map<string, VoucherApply>;
  transfers: Map<string, VoucherTransfer>;
  /** 自分が判定する申請（未判定）と、判定した申請 */
  pending: string[];
  decided: string[];
};

let state: State | null = null;
let nextId = 1;
const newId = (prefix: string) => `${prefix}-demo-${nextId++}`;

/** day から前へ、土日祝日でない日 */
function weekdayOnOrBefore(day: string): string {
  let d = day;
  while (isOffDay(d)) d = addDays(d, -1);
  return d;
}

/** day から前へ、土曜日 */
function saturdayBefore(day: string): string {
  let d = addDays(day, -1);
  while (dateOf(d).getDay() !== 6) d = addDays(d, -1);
  return d;
}

const receipt = (store: string, date: string, amount: number, note: string): Receipt => ({ kind: 'sample', id: newId('r'), store, date, amount, note });

/** 判定の段の結果（見本の書き方）→ L-Connec+ の判定の名前（まだ回ってこない段は空） */
type Result = 'approved' | 'waiting' | 'rejected' | 'none';
const JUDGMENT: Record<Result, string> = { approved: '承認', waiting: '未判定', rejected: '差し戻し', none: '' };

const step = (label: string, approver: VoucherPerson | null, result: Result, at: string | null = null, comment = ''): ApprovalStep => ({ label, approver, judgment: JUDGMENT[result], at, comment });

function apply(fields: Omit<VoucherApply, 'id' | 'applyNo' | 'paymentDate' | 'distributions' | 'useDateReason' | 'soloReason' | 'note' | 'online' | 'myTurn' | 'myStep' | 'myShare'> & Partial<VoucherApply>): VoucherApply {
  const id = fields.id ?? newId('a');
  return {
    applyNo: `K-12345-${String(10000000 + nextId * 7919).slice(-8)}`,
    paymentDate: null,
    distributions: [],
    useDateReason: '',
    soloReason: '',
    note: '',
    // リアル/オンラインは、一般の飲食・差入とレジャーだけ（Web 版と同じ）
    online: fields.category === '一般' && (fields.usage === '飲食・差入' || fields.usage === 'レジャー') ? false : null,
    myTurn: false,
    myStep: null,
    myShare: null,
    ...fields,
    id,
  };
}

function build(today: string): State {
  const at = (n: number, time: string) => `${addDays(today, n)} ${time}`;
  const month = today.slice(0, 7);
  // 期限の近い金券（今月末）と、先の金券（3 か月後の月末）
  const lots: VoucherLot[] = [
    { expire: monthEnd(month), amount: 4500 },
    { expire: monthEnd(shiftMonth(month, 3)), amount: 8000 },
  ];

  const a1Use = weekdayOnOrBefore(addDays(today, -4));
  const a1 = apply({
    status: '最終承認待ち',
    applicant: DEMO_VOUCHER_ME,
    mine: true,
    createdAt: at(-3, '18:20'),
    category: '一般',
    usage: '飲食・差入',
    summary: '見本の店（チームの懇親会）',
    useDate: a1Use,
    people: '6〜10',
    amount: 5000,
    receiptTotal: 5400,
    receipts: [receipt('見本の店', a1Use, 3300, 'お飲食代として'), receipt('見本の菓子店', a1Use, 2100, 'お菓子代として')],
    steps: [step('第１承認', FIRST, 'approved', at(-2, '09:12')), step('最終承認', FINAL, 'waiting'), step('総務承認', null, 'none')],
  });
  const a2Use = weekdayOnOrBefore(addDays(today, -30));
  const a2 = apply({
    status: '決済完了',
    applicant: DEMO_VOUCHER_ME,
    mine: true,
    createdAt: at(-27, '12:41'),
    category: '一般',
    usage: '物品購入',
    summary: '見本文具店（チームの備品）',
    useDate: a2Use,
    people: '',
    amount: 8000,
    receiptTotal: 8250,
    receipts: [receipt('見本文具店', a2Use, 8250, '文具代として')],
    paymentDate: addDays(today, -10),
    steps: [
      step('第１承認', FIRST, 'approved', at(-26, '10:03')),
      step('最終承認', FINAL, 'approved', at(-25, '17:30')),
      step('総務承認', GENERAL_AFFAIRS, 'approved', at(-20, '11:15')),
    ],
  });

  // 自分が判定する申請（第１承認者として）
  const others = (n: number, who: string, fields: Partial<VoucherApply> & Pick<VoucherApply, 'usage' | 'amount' | 'receiptTotal' | 'summary' | 'people' | 'status'>, use = weekdayOnOrBefore(addDays(today, n - 1))) =>
    apply({
      applicant: byId(who),
      mine: false,
      createdAt: at(n, '18:05'),
      category: '一般',
      useDate: use,
      receipts: [receipt(fields.summary.replace(/（.*$/, ''), use, fields.receiptTotal, fields.usage === '物品購入' ? '品代として' : 'お飲食代として')],
      steps: [step('第１承認', DEMO_VOUCHER_ME, 'waiting'), step('最終承認', FINAL, 'none'), step('総務承認', null, 'none')],
      ...fields,
    });
  const party = saturdayBefore(addDays(today, -5));
  const pendingApplies = [
    others(-1, 'p01', { status: '第１承認待ち', usage: '飲食・差入', summary: '見本の店（歓迎会）', people: '6〜10', amount: 5000, receiptTotal: 5400 }),
    others(-2, 'p02', { status: '第１承認待ち', usage: '物品購入', summary: '見本文具店（会議室の備品）', people: '', amount: 12800, receiptTotal: 13200 }),
    others(
      -6,
      'p04',
      {
        status: '第１承認待ち',
        usage: '飲食・差入',
        summary: '見本の店（プロジェクトの打ち上げ）',
        people: '11〜',
        amount: 30000,
        receiptTotal: 36000,
        useDateReason: 'プロジェクトの完了後、全員がそろう日が土曜日だったため',
        distributions: [{ person: byId('p07'), amount: 10000 }],
      },
      party,
    ),
  ];
  const judged = (a: VoucherApply, status: ApplyStatus, result: Result, n: number, comment = ''): VoucherApply => ({
    ...a,
    status,
    steps: [step('第１承認', DEMO_VOUCHER_ME, result, at(n, '09:30'), comment), ...a.steps.slice(1).map((s) => (status === '決済完了' ? { ...s, judgment: JUDGMENT.approved, at: at(n + 3, '15:00') } : s))],
    paymentDate: status === '決済完了' ? addDays(today, n + 10) : null,
  });
  const decidedApplies = [
    judged(others(-13, 'p05', { status: '第１承認待ち', usage: 'ゴルフ', summary: '見本ゴルフ場（取引先とのコンペ）', people: '1〜5', amount: 10000, receiptTotal: 18000 }), '総務承認待ち', 'approved', -12),
    judged(others(-19, 'p06', { status: '第１承認待ち', usage: '飲食・差入', summary: '見本の店（送別会）', people: '6〜10', amount: 8000, receiptTotal: 24000 }), '決済完了', 'approved', -18),
    judged(
      others(-23, 'p07', { status: '第１承認待ち', usage: 'レジャー', summary: '見本の遊園地（チームの行事）', people: '6〜10', amount: 6000, receiptTotal: 6000 }),
      '差し戻し',
      'rejected',
      -22,
      '領収書の日付が読めません。撮り直して再申請してください。',
    ),
  ];

  const t1: VoucherTransfer = {
    id: newId('t'),
    direction: 'receive',
    amount: 3000,
    from: byId('p01'),
    to: DEMO_VOUCHER_ME,
    expire: lots[1].expire,
    at: at(-5, '10:42'),
    message: '先日の勉強会の講師、ありがとうございました。',
  };
  const t2: VoucherTransfer = {
    id: newId('t'),
    direction: 'give',
    amount: 2000,
    from: DEMO_VOUCHER_ME,
    to: byId('p02'),
    expire: lots[0].expire,
    at: at(-12, '15:03'),
    message: 'いつも資料づくりを手伝ってくれてありがとう。',
  };

  const history: VoucherHistory[] = [
    { id: newId('h'), kind: 'apply', amount: a1.amount, contents: a1.usage, at: a1.createdAt, status: a1.status, detailId: a1.id },
    { id: newId('h'), kind: 'receive', amount: t1.amount, contents: `${t1.from.name}から金券受け取り`, at: t1.at, status: null, detailId: t1.id },
    { id: newId('h'), kind: 'give', amount: t2.amount, contents: `${t2.to.name}へ金券受け渡し`, at: t2.at, status: null, detailId: t2.id },
    { id: newId('h'), kind: 'apply', amount: a2.amount, contents: a2.usage, at: a2.createdAt, status: a2.status, detailId: a2.id },
    { id: newId('h'), kind: 'import', amount: 20000, contents: '金券インポート', at: at(-70, '09:00'), status: null, detailId: null },
    { id: newId('h'), kind: 'import', amount: 4500, contents: '金券インポート', at: at(-160, '09:00'), status: null, detailId: null },
  ];

  const all = [a1, a2, ...pendingApplies, ...decidedApplies];
  return {
    lots,
    history,
    applies: new Map(all.map((a) => [a.id, a])),
    transfers: new Map([t1, t2].map((t) => [t.id, t])),
    pending: pendingApplies.map((a) => a.id),
    decided: decidedApplies.map((a) => a.id),
  };
}

function current(): State {
  state ??= build(todayString());
  return state;
}

/** 見本を最初の形に戻す（試験で使う） */
export function resetDemoVouchers(today: string = todayString()) {
  nextId = 1;
  state = build(today);
}

const now = () => {
  const t = japanTime();
  return `${t.date} ${t.time.slice(0, 5)}`;
};

/** 所有金券（有効期限の早い順。使い切った束は出さない） */
export function demoLots(): VoucherLot[] {
  return current()
    .lots.filter((l) => l.amount > 0)
    .map((l) => ({ ...l }))
    .sort((a, b) => a.expire.localeCompare(b.expire));
}

/** 履歴（新しい順） */
export function demoHistory(): VoucherHistory[] {
  return current()
    .history.map((h) => ({ ...h, status: h.kind === 'apply' && h.detailId ? (current().applies.get(h.detailId)?.status ?? h.status) : h.status }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export function demoApply(id: string): VoucherApply | null {
  const s = current();
  const a = s.applies.get(id);
  if (!a) return null;
  const copy = JSON.parse(JSON.stringify(a)) as VoucherApply;
  const myTurn = s.pending.includes(id);
  // 見本の「自分」が判定する段（承認者の段か、被配分者としての配分の確かめ）と、自分への配分金額
  const step = copy.steps.find((x) => x.approver?.id === DEMO_VOUCHER_ME.id && x.judgment === '未判定');
  const share = copy.mine ? undefined : copy.distributions.find((x) => x.person.id === DEMO_VOUCHER_ME.id);
  return { ...copy, myTurn, myStep: myTurn ? (step?.label ?? (share ? '配分者' : null)) : null, myShare: share ? share.amount : null };
}

export function demoTransfer(id: string): VoucherTransfer | null {
  const t = current().transfers.get(id);
  return t ? { ...t } : null;
}

const itemOf = (a: VoucherApply): ApprovalItem => ({
  id: a.id,
  applyNo: a.applyNo,
  applicant: a.applicant,
  createdAt: a.createdAt,
  category: a.category,
  usage: a.usage,
  amount: a.amount,
  status: a.status,
});

/** 承認する申請（decided: 判定済み。新しい順） */
export function demoApprovals(decided: boolean): ApprovalItem[] {
  const s = current();
  return (decided ? s.decided : s.pending)
    .map((id) => s.applies.get(id)!)
    .map(itemOf)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function demoPendingCount(): number {
  return current().pending.length;
}

/** 選べる見本の社員（自分は入っていない） */
export function demoPeople(): readonly VoucherPerson[] {
  return PEOPLE;
}

/** 申請の入力に入れておく承認者（L-Connec+ の承認の経路の見本。第１承認者は選び直せる） */
export function demoApprovers(): Approver[] {
  return [
    { role: 'first', person: FIRST, route: '第１承認' },
    { role: 'final', person: FINAL, route: '最終承認' },
  ];
}

/** 金券をわたす（相手ごと・有効期限ごとに 1 件。lots は画面に出した並び） */
export function demoGive(draft: TransferDraft, lots: readonly VoucherLot[]) {
  const s = current();
  const at = now();
  // 先に全部の束が足りるかを確かめる（途中の相手で足りなくなって、前の相手の分だけ引いたままにしない）
  lots.forEach((shown, i) => {
    const want = draft.recipients.reduce((sum, r) => sum + Math.max(r.amounts[i] ?? 0, 0), 0);
    const lot = s.lots.find((l) => l.expire === shown.expire);
    if (want > 0 && (!lot || lot.amount < want)) throw new Error(`有効期限 ${shown.expire} の金券が足りません。`);
  });
  for (const r of draft.recipients) {
    r.amounts.forEach((amount, i) => {
      if (amount <= 0) return;
      const lot = s.lots.find((l) => l.expire === lots[i].expire)!;
      lot.amount -= amount;
      const t: VoucherTransfer = { id: newId('t'), direction: 'give', amount, from: DEMO_VOUCHER_ME, to: r.person, expire: lot.expire, at, message: draft.message.trim() };
      s.transfers.set(t.id, t);
      s.history.push({ id: newId('h'), kind: 'give', amount, contents: `${r.person.name}へ金券受け渡し`, at, status: null, detailId: t.id });
    });
  }
}

/** 金券精算申請（自分の金券から使う分は、有効期限の早い束から引く） */
export function demoSubmitApply(draft: ApplyDraft) {
  const s = current();
  let own = Math.max((draft.amount ?? 0) - distributionTotal(draft), 0);
  // 先に足りるかを確かめる（足りないのに束から引いたままにしない）
  if (own > s.lots.reduce((sum, lot) => sum + lot.amount, 0)) throw new Error('所有金券が足りません。');
  for (const lot of [...s.lots].sort((a, b) => a.expire.localeCompare(b.expire))) {
    const used = Math.min(lot.amount, own);
    lot.amount -= used;
    own -= used;
  }
  const a = apply({
    status: draft.distributions.length > 0 ? '配分者確認待ち' : '第１承認待ち',
    applicant: DEMO_VOUCHER_ME,
    mine: true,
    createdAt: now(),
    category: draft.category,
    usage: draft.usage,
    summary: draft.summary.trim(),
    useDate: draft.useDate,
    useDateReason: needsDateReason(draft) ? draft.useDateReason.trim() : '',
    people: draft.people,
    soloReason: needsSoloReason(draft) ? draft.soloReason.trim() : '',
    online: asksOnline(draft) ? draft.online : null,
    note: draft.note.trim(),
    amount: draft.amount ?? 0,
    receiptTotal: draft.receiptTotal ?? 0,
    receipts: draft.receipts,
    distributions: draft.distributions,
    steps: [...draft.approvers.map((ap, i) => step(ap.route, ap.person, i === 0 ? 'waiting' : 'none')), step('総務承認', null, 'none')],
  });
  s.applies.set(a.id, a);
  s.history.push({ id: newId('h'), kind: 'apply', amount: a.amount, contents: a.usage, at: a.createdAt, status: a.status, detailId: a.id });
}

/** 判定する（承認なら次の段へ、差し戻しなら申請者へ戻る） */
export function demoJudge(id: string, judgment: Judgment, comment: string) {
  const s = current();
  const a = s.applies.get(id);
  if (!a || !s.pending.includes(id)) throw new Error('この申請は、すでに判定されています。');
  const at = now();
  a.status = judgment === 'approve' ? '最終承認待ち' : '差し戻し';
  a.steps = a.steps.map((st, i) =>
    i === 0 ? { ...st, judgment: JUDGMENT[judgment === 'approve' ? 'approved' : 'rejected'], at, comment: comment.trim() } : i === 1 && judgment === 'approve' ? { ...st, judgment: JUDGMENT.waiting } : st,
  );
  s.pending = s.pending.filter((x) => x !== id);
  s.decided = [id, ...s.decided];
}

/** 選んだ写真を、この端末の中だけの領収書にする（審査用のデモ。L-Connec+ の置き場へは送らない） */
export function demoPhotoReceipt(uri: string): Receipt {
  return { kind: 'file', id: newId('photo'), pdf: false, local: uri };
}

/** 見本の領収書を 1 枚つくる（審査用のデモで、申請の入力の「追加」を押したとき。写真は選ばない） */
export function demoNewReceipt(date: string, amount: number): Receipt {
  return receipt('見本の店', date, amount, 'お品代として');
}
