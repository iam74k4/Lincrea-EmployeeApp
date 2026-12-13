import {
  DEMO_VOUCHER_ME,
  demoApply,
  demoApprovals,
  demoGive,
  demoHistory,
  demoJudge,
  demoLots,
  DEMO_READINGS,
  demoPendingCount,
  demoPeople,
  demoSubmitApply,
  resetDemoVouchers,
} from '../demo/demoVouchers';
import type { ApplyDraft, PeopleRange, TransferDraft, VoucherPerson } from '../models/vouchers';
import { searchPeople } from '../vouchers/peopleSearch';
import {
  amountOf,
  applyProblem,
  applyProblems,
  asksOnline,
  asksPeople,
  expiresSoon,
  isOffDay,
  judgmentProblem,
  needsDateReason,
  peopleLabel,
  recipientProblem,
  remainingAfter,
  signedYen,
  statusTone,
  transferProblem,
  transferTotal,
  yen,
} from '../vouchers/voucherRules';

// デモの見本は、デモのアカウント（端末に覚える）の名前を使う。端末の保存は試験用の置き換えにする（jest.mock は import より先に効く）
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const TODAY = '2026-12-14'; // 月曜日
const yamada: VoucherPerson = { id: 'p01', name: '山田 太郎', dept: '営業部' };
const sato: VoucherPerson = { id: 'p02', name: '佐藤 花子', dept: '総務部' };
const lots = [
  { expire: '2026-12-31', amount: 4500 },
  { expire: '2027-03-31', amount: 8000 },
];

function applyDraft(patch: Partial<ApplyDraft> = {}): ApplyDraft {
  return {
    category: '一般',
    amount: 5000,
    bankAccount: '給与口座',
    usage: '飲食・差入',
    summary: '見本の店',
    useDate: '2026-12-11', // 金曜日
    useDateReason: '',
    people: '1〜5',
    soloReason: '差入を一人で買ったため',
    online: false,
    note: '',
    receiptTotal: 5400,
    receipts: [{ kind: 'sample', id: 'r1', store: '見本の店', date: '2026-12-11', amount: 5400, note: '' }],
    distributions: [],
    approvers: [{ role: 'final', person: yamada, route: '最終承認' }],
    ...patch,
  };
}

describe('金券の決まり', () => {
  it('金額は 3 桁ごとにカンマ。受け取り・インポートは +、ほかは −', () => {
    expect(yen(12500)).toBe('12,500');
    expect(yen(0)).toBe('0');
    expect(signedYen('receive', 3000)).toBe('+3,000');
    expect(signedYen('import', 20000)).toBe('+20,000');
    expect(signedYen('give', 2000)).toBe('−2,000');
    expect(signedYen('apply', 5000)).toBe('−5,000');
  });

  it('入力の金額: カンマ・全角の数字・円も読む。数でなければ null', () => {
    expect(amountOf('3,000')).toBe(3000);
    expect(amountOf('３０００円')).toBe(3000);
    expect(amountOf('')).toBeNull();
    expect(amountOf('3a')).toBeNull();
  });

  it('状態のしるしの色', () => {
    expect(statusTone('決済完了')).toBe('ok');
    expect(statusTone('差し戻し')).toBe('stop');
    expect(statusTone('取消し')).toBe('plain');
    expect(statusTone('第１承認待ち')).toBe('wait');
  });

  it('有効期限まで 31 日以内なら期限間近。過ぎた金券は期限間近にしない', () => {
    expect(expiresSoon({ expire: '2026-12-31', amount: 1 }, TODAY)).toBe(true);
    expect(expiresSoon({ expire: '2027-03-31', amount: 1 }, TODAY)).toBe(false);
    expect(expiresSoon({ expire: '2026-12-13', amount: 1 }, TODAY)).toBe(false);
  });

  it('土日・祝日（振替休日も）は理由が要る日', () => {
    expect(isOffDay('2026-12-12')).toBe(true); // 土曜日
    expect(isOffDay('2026-12-13')).toBe(true); // 日曜日
    expect(isOffDay('2026-11-23')).toBe(true); // 勤労感謝の日（月曜日）
    expect(isOffDay('2026-12-14')).toBe(false);
  });
});

describe('金券をわたす前の確かめ', () => {
  const draft = (recipients: TransferDraft['recipients'], message = ''): TransferDraft => ({ recipients, message });

  it('自分と、もう選んだ人は、相手に足さない（Web 版と同じ文）', () => {
    const d = draft([{ person: yamada, amounts: [0, 0] }]);
    expect(recipientProblem(DEMO_VOUCHER_ME, DEMO_VOUCHER_ME, d)).toBe('自身を指定することはできません。');
    expect(recipientProblem(yamada, DEMO_VOUCHER_ME, d)).toBe('同じユーザが含まれています。');
    expect(recipientProblem(sato, DEMO_VOUCHER_ME, d)).toBeNull();
  });

  it('相手がいない・金額のない相手がいる・有効期限ごとに足りないときは、わたさない', () => {
    expect(transferProblem(draft([]), lots)).toBe('わたす相手を選択してください。');
    expect(transferProblem(draft([{ person: yamada, amounts: [0, 0] }]), lots)).toBe('山田 太郎さんにわたす金額を入力してください。');
    // 合計は所有金券より少なくても、期限ごとに足りなければわたさない
    const short = draft([
      { person: yamada, amounts: [3000, 0] },
      { person: sato, amounts: [2000, 0] },
    ]);
    expect(remainingAfter(lots, short)).toEqual([-500, 8000]);
    expect(transferProblem(short, lots)).toBe('有効期限 2026/12/31 の金券が足りません。');
    const ok = draft([
      { person: yamada, amounts: [3000, 1000] },
      { person: sato, amounts: [1500, 0] },
    ]);
    expect(transferTotal(ok)).toBe(5500);
    expect(transferProblem(ok, lots)).toBeNull();
    expect(transferProblem(draft(ok.recipients, 'あ'.repeat(201)), lots)).toBe('メッセージは 200 文字以下で入力してください。');
  });
});

describe('精算申請の前の確かめ', () => {
  it('問題がなければ null', () => {
    expect(applyProblem(applyDraft(), 12500)).toBeNull();
    expect(applyProblems(applyDraft(), 12500)).toEqual([]);
    // 問題は、Web 版の確かめの順にすべて返す（画面はまとめて知らせる）
    expect(applyProblems(applyDraft({ amount: null, usage: '', summary: ' ', receiptTotal: 0 }), 12500)).toEqual([
      '金券使用額は数値を入力してください。',
      '利用区分を選択してください。',
      '摘要は、必須です。',
      '領収書合計金額は０より大きい値を入力してください。',
    ]);
  });

  it('金券使用額は、0 より大きく、領収書の合計金額以下（Web 版と同じ文）', () => {
    expect(applyProblem(applyDraft({ amount: null }), 12500)).toBe('金券使用額は数値を入力してください。');
    expect(applyProblem(applyDraft({ amount: 0 }), 12500)).toBe('金券使用額は０より大きい値を入力してください。');
    expect(applyProblem(applyDraft({ amount: 6000 }), 12500)).toBe('金券使用額は、領収書の合計金額以下にしてください。');
  });

  it('摘要は必須。理由は Web 版と同じく、一般の飲食・差入の土日祝日と、飲食・差入・レジャーの１人精算だけ要る', () => {
    expect(applyProblem(applyDraft({ summary: ' ' }), 12500)).toBe('摘要は、必須です。');
    expect(applyProblem(applyDraft({ useDate: '2026-12-12' }), 12500)).toBe('使用日が土日祝日の場合、必須です。');
    expect(applyProblem(applyDraft({ useDate: '2026-12-12', useDateReason: '行事のため' }), 12500)).toBeNull();
    expect(applyProblem(applyDraft({ useDate: '2026-12-12', usage: 'ゴルフ' }), 12500)).toBeNull();
    expect(applyProblem(applyDraft({ useDateReason: 'あ'.repeat(101) }), 12500)).toBe('理由(使用日)は 100 文字以下で入力してください。');
    expect(applyProblem(applyDraft({ soloReason: '' }), 12500)).toBe('1人申請時の場合、必須です。');
    expect(applyProblem(applyDraft({ soloReason: '', usage: 'レジャー' }), 12500)).toBe('1人申請時の場合、必須です。');
    expect(applyProblem(applyDraft({ soloReason: '', usage: '物品購入', people: '' }), 12500)).toBeNull();
    expect(applyProblem(applyDraft({ soloReason: '', distributions: [{ person: sato, amount: 1000 }] }), 12500)).toBeNull();
  });

  it('人数は、一般の物品購入のほかで選ぶ。聞く項目は申請種別と利用区分で決まる', () => {
    expect(applyProblem(applyDraft({ people: '' }), 12500)).toBe('人数を選択してください。');
    expect(asksPeople({ category: '一般', usage: '物品購入' })).toBe(false);
    expect(['1〜5', '11〜', ''].map((p) => peopleLabel(p as PeopleRange))).toEqual(['1〜5人', '11人以上', '—']);
    expect(asksPeople({ category: '社内交際費', usage: '凛カップ景品' })).toBe(false);
    expect(asksOnline({ category: '一般', usage: 'レジャー' })).toBe(true);
    expect(asksOnline({ category: '一般', usage: 'ゴルフ' })).toBe(false);
    // 社内交際費は、どの利用区分でも聞く（Web 版と同じ）
    expect(asksOnline({ category: '社内交際費', usage: '祀' })).toBe(true);
    expect(needsDateReason({ category: '社内交際費', usage: '飲食・差入', useDate: '2026-12-12' })).toBe(false);
  });

  it('自分の金券から使う額（金券使用額 − 配分合計額）が、所有金券を超えない', () => {
    expect(applyProblem(applyDraft(), 4000)).toBe('所有金券が足りません。');
    expect(applyProblem(applyDraft({ distributions: [{ person: sato, amount: 1000 }] }), 4000)).toBeNull();
    expect(applyProblem(applyDraft({ distributions: [{ person: sato, amount: 6000 }] }), 4000)).toBe('配分合計額は、金券使用額以下にしてください。');
    expect(applyProblem(applyDraft({ distributions: [{ person: sato, amount: 0 }] }), 12500)).toBe('配分金額は０より大きい値を入力してください。');
  });

  it('領収書合計金額・領収書の枚数・備考欄の長さ（Web 版と同じ文）', () => {
    expect(applyProblem(applyDraft({ receiptTotal: 0 }), 12500)).toBe('領収書合計金額は０より大きい値を入力してください。');
    const r = applyDraft().receipts[0];
    expect(applyProblem(applyDraft({ receipts: Array.from({ length: 21 }, (_, i) => ({ ...r, id: `r${i}` })) }), 12500)).toBe('領収書は最大２０枚まで添付できます。');
    expect(applyProblem(applyDraft({ note: 'あ'.repeat(501) }), 12500)).toBe('備考欄は 500 文字以下で入力してください。');
    expect(applyProblem(applyDraft({ receipts: [] }), 12500)).toBeNull();
    expect(applyProblem(applyDraft({ approvers: [] }), 12500)).toBe('承認者情報を入力してください。');
  });
});

describe('判定の前の確かめ', () => {
  it('差し戻しはコメントが要る。コメントは 200 文字まで（Web 版と同じ）', () => {
    expect(judgmentProblem('reject', ' ')).toBe('判定コメントを入力してください。');
    expect(judgmentProblem('approve', '')).toBeNull();
    expect(judgmentProblem('reject', '日付が読めません')).toBeNull();
    expect(judgmentProblem('approve', 'あ'.repeat(201))).toBe('判定コメントは 200 文字以下で入力してください。');
  });
});

describe('金券の見本（デモ）: 書き込みは見本だけを変える', () => {
  beforeEach(() => resetDemoVouchers(TODAY));

  it('所有金券は有効期限の早い順。履歴は新しい順', () => {
    const own = demoLots();
    expect(own.map((l) => l.expire)).toEqual(['2026-12-31', '2027-03-31']);
    const at = demoHistory().map((h) => h.at);
    expect([...at].sort().reverse()).toEqual(at);
  });

  it('見本の申請・受け渡しは、どれも土日祝日でない日に使った', () => {
    for (const h of demoHistory()) {
      if (h.kind !== 'apply' || !h.detailId) continue;
      const a = demoApply(h.detailId)!;
      expect(isOffDay(a.useDate)).toBe(false);
    }
  });

  it('わたすと、その期限の金券が減り、受け渡しが履歴に入る', () => {
    const before = demoLots();
    demoGive({ recipients: [{ person: yamada, amounts: [1000, 500] }], message: 'ありがとう' }, before);
    expect(demoLots().map((l) => l.amount)).toEqual([before[0].amount - 1000, before[1].amount - 500]);
    const given = demoHistory().filter((h) => h.kind === 'give' && h.contents === '山田 太郎へ金券受け渡し');
    expect(given.map((h) => h.amount).sort()).toEqual([1000, 500]);
  });

  it('足りなければわたさない。途中の相手で足りなくても、前の相手の分を引いたままにしない', () => {
    const before = demoLots();
    expect(() => demoGive({ recipients: [{ person: yamada, amounts: [before[0].amount + 1, 0] }], message: '' }, before)).toThrow();
    const two = { recipients: [{ person: yamada, amounts: [before[0].amount, 0] }, { person: sato, amounts: [1, 0] }], message: '' };
    expect(() => demoGive(two, before)).toThrow('金券が足りません');
    expect(demoLots()).toEqual(before);
    expect(demoHistory().filter((h) => h.kind === 'give' && h.contents === '山田 太郎へ金券受け渡し')).toHaveLength(0);
  });

  it('所有金券が足りない申請は、金券を引かずに断る', () => {
    const before = demoLots();
    const total = before.reduce((sum, l) => sum + l.amount, 0);
    expect(() => demoSubmitApply(applyDraft({ amount: total + 1, receiptTotal: total + 1 }))).toThrow('所有金券が足りません');
    expect(demoLots()).toEqual(before);
  });

  it('申請すると、自分の金券から使う分を、有効期限の早い金券から引く', () => {
    const before = demoLots();
    demoSubmitApply(applyDraft({ amount: 6000, receiptTotal: 6000, distributions: [{ person: sato, amount: 1000 }] }));
    // 自分の分は 5,000 円: 期限の早い 4,500 円を使い切り、残り 500 円を次の金券から
    expect(demoLots()).toEqual([{ expire: before[1].expire, amount: before[1].amount - 500 }]);
    const mine = demoHistory()[0];
    expect(mine).toMatchObject({ kind: 'apply', amount: 6000, status: '配分者確認待ち' });
    expect(demoApply(mine.detailId!)).toMatchObject({ mine: true, myTurn: false, summary: '見本の店' });
  });

  it('判定すると、未判定から判定済みへ移る。二度は判定しない', () => {
    const [first] = demoApprovals(false);
    const count = demoPendingCount();
    expect(demoApply(first.id)).toMatchObject({ myTurn: true, myStep: '第１承認' });
    demoJudge(first.id, 'reject', '領収書が読めません');
    expect(demoPendingCount()).toBe(count - 1);
    expect(demoApprovals(true)[0]).toMatchObject({ id: first.id, status: '差し戻し' });
    expect(demoApply(first.id)).toMatchObject({ myTurn: false, status: '差し戻し' });
    expect(demoApply(first.id)!.steps[0]).toMatchObject({ judgment: '差し戻し', comment: '領収書が読めません' });
    expect(() => demoJudge(first.id, 'approve', '')).toThrow();
  });

  it('見本の社員は、かなで探せる（探し方は本物と同じ）', () => {
    const find = (text: string) => searchPeople(demoPeople(), text, { readings: DEMO_READINGS, me: DEMO_VOUCHER_ME }).map((p) => p.name);
    expect(find('さとう')).toEqual(['佐藤 健太', '佐藤 花子', '佐藤 美穂']);
    expect(find('佐藤 開発')).toEqual(['佐藤 健太']);
    expect(demoPeople().every((p) => DEMO_READINGS.has(p.id))).toBe(true);
  });
});
