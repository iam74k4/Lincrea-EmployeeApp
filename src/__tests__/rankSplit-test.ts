// 被配分者の配分金額を等級で振り分ける決まり（src/vouchers/voucherRules.ts の rankWeight・splitByWeights）と、
// 等級を EZCraft の等級の表から読むところ（src/server/ezcraft/ranks.ts）。社員番号は作り物。
import { DEMO_RANKS, DEMO_VOUCHER_ME, demoPeople } from '../demo/demoVouchers';
import type { VoucherRank } from '../models/vouchers';
import { fetchEmployeeRanks } from '../server/ezcraft/ranks';
import { getData } from '../server/ezcraft/session/client';
import { rankWeight, splitByWeights } from '../vouchers/voucherRules';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({
  ...jest.requireActual('../server/ezcraft/session/client'),
  getData: jest.fn(),
}));
const mockedGetData = getData as jest.MockedFunction<typeof getData>;

const rank = (label: string, tier: number | null, level: number): VoucherRank => ({ label, tier, level });

describe('等級の割合', () => {
  it('段が 1 つ上がると 0.5、段の中の号が 1 つ上がると 0.1 増える（10 倍した数）', () => {
    expect(rankWeight(rank('AW1', 1, 1))).toBe(10);
    expect(rankWeight(rank('AW4', 1, 4))).toBe(13);
    expect(rankWeight(rank('OD1', 2, 1))).toBe(15);
    expect(rankWeight(rank('SC3', 3, 3))).toBe(22);
    expect(rankWeight(rank('IA5', 7, 5))).toBe(44);
  });

  it('段の中でいちばん上の号でも、次の段の 1 号を越えない（号は 5 までで止める）', () => {
    expect(rankWeight(rank('SI5', 4, 5))).toBeLessThan(rankWeight(rank('SP1', 5, 1)));
    expect(rankWeight(rank('SI9', 4, 9))).toBe(rankWeight(rank('SI5', 4, 5)));
  });

  it('号のない等級は 1 号と同じ。段の分からない等級・等級のない人は AW1 と同じ', () => {
    expect(rankWeight(rank('OD', 2, 0))).toBe(rankWeight(rank('OD1', 2, 1)));
    expect(rankWeight(rank('SCR16', null, 16))).toBe(10);
    expect(rankWeight(null)).toBe(10);
    expect(rankWeight(undefined)).toBe(10);
  });
});

describe('割合で分ける', () => {
  it('本人と被配分者の割合で分け、被配分者の分は 1,000 円未満を切り捨てる。端数は本人が持つ', () => {
    // 本人 AW3（12）・被配分者 OD2（16）・SP3（32）・AW2（11）→ 合計 71。10000 × 16 / 71 = 2253.5…、× 32 / 71 = 4507.0…、× 11 / 71 = 1549.2…
    const amounts = splitByWeights(10000, 12, [16, 32, 11]);
    expect(amounts).toEqual([2000, 4000, 1000]);
    expect(10000 - amounts.reduce((a, b) => a + b, 0)).toBe(3000); // 本人の分（10000 × 12 / 71 = 1690.1… と、切り捨てた分）
  });

  it('割り切れるときは、そのまま（小数の誤差で 1,000 円下がらない）', () => {
    expect(splitByWeights(9000, 10, [10, 10])).toEqual([3000, 3000]);
    expect(splitByWeights(3000, 11, [11, 11])).toEqual([1000, 1000]);
    expect(splitByWeights(77000, 13, [44, 15])).toEqual([47000, 16000]); // 77000 × 44 / 72 = 47055.5…、77000 × 15 / 72 = 16041.6…
  });

  it('0 円になる人には、本人の分から 1,000 円を回す（割合の大きい人から）。回せなければ 0 円のまま', () => {
    expect(splitByWeights(1500, 10, [10])).toEqual([1000]);
    expect(splitByWeights(2500, 10, [10])).toEqual([1000]);
    expect(splitByWeights(500, 10, [10])).toEqual([0]);
    // 20 人と本人で 20,000 円: 割合の額は 1 人 952 円 → 切り捨てると全員 0 円。全員に 1,000 円を回し、本人は 0 円
    expect(splitByWeights(20000, 12, Array(20).fill(12))).toEqual(Array(20).fill(1000));
    // 2 人に回すだけの分がないときは、割合の大きい人から
    expect(splitByWeights(1800, 10, [10, 15])).toEqual([0, 1000]);
  });

  it('本人の分が所有金券を超えるときは、割合の額に比べて少ない人へ 1,000 円ずつ回す', () => {
    // 9 人と本人で 15,000 円（割合の額は 1 人 1,500 円）: 切り捨てると本人 6,000 円
    expect(splitByWeights(15000, 12, Array(9).fill(12))).toEqual(Array(9).fill(1000));
    const amounts = splitByWeights(15000, 12, Array(9).fill(12), 2000);
    expect(amounts).toEqual([2000, 2000, 2000, 2000, 1000, 1000, 1000, 1000, 1000]);
    expect(15000 - amounts.reduce((a, b) => a + b, 0)).toBe(2000);
    // 割合の額に比べて少ない人から: OD2（16）4,507 円 → 4,000 円、AW2（11）1,549 円 → 1,000 円。足りないのは AW2 の 549 円が大きい
    expect(splitByWeights(10000, 12, [16, 32, 11], 2500)).toEqual([2000, 4000, 2000]);
    expect(splitByWeights(10000, 12, [16, 32, 11], 0)).toEqual([3000, 5000, 2000]);
    // 本人の分が 1,000 円未満になったら、それ以上は回さない（所有金券が足りないことは、申請の確かめで知らせる）
    const rest = splitByWeights(10500, 12, [16, 32, 11], 0);
    expect(rest).toEqual([3000, 5000, 2000]);
    expect(10500 - rest.reduce((a, b) => a + b, 0)).toBe(500);
  });

  it('配分合計額は、金券使用額を越えない', () => {
    for (const amount of [1, 7, 999, 12345, 100000]) {
      const amounts = splitByWeights(amount, 13, [44, 10, 22, 15]);
      expect(amounts.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(amount);
      expect(amounts.every((a) => Number.isInteger(a) && a >= 0 && a % 1000 === 0)).toBe(true);
    }
  });
});

describe('等級を読む（EZCraft の等級の表）', () => {
  beforeEach(() => mockedGetData.mockReset());

  it('渡した社員番号の、その日の等級だけを読む。名前は明細と同じ書き方（号が 0 なら名前だけ）、段は TM_RANK の段から', async () => {
    mockedGetData.mockResolvedValue({
      rows: [
        { emp_cd: '100001', rank_cd: 1011, c_rank_cd: 1010, rank_name: 'AW', rank_lv: 3 },
        { emp_cd: '100002', rank_cd: 1031, c_rank_cd: 1030, rank_name: 'SC', rank_lv: '2' },
        { emp_cd: '100003', rank_cd: 1022, c_rank_cd: 1020, rank_name: 'GUT', rank_lv: 0 },
        { emp_cd: '100004', rank_cd: 2011, c_rank_cd: 2010, rank_name: 'SCR', rank_lv: 13 },
        { emp_cd: '100005', rank_cd: 0, c_rank_cd: 0, rank_name: '', rank_lv: 0 },
      ],
      truncated: false,
    });
    const ranks = await fetchEmployeeRanks(['100001', '100002', '100003', '100004', '100005'], '2026-12-14');
    expect([...ranks]).toEqual([
      ['100001', { label: 'AW3', tier: 1, level: 3 }],
      ['100002', { label: 'SC2', tier: 3, level: 2 }],
      ['100003', { label: 'GUT', tier: 2, level: 0 }],
      ['100004', { label: 'SCR13', tier: null, level: 13 }],
    ]);
    const [query, options] = mockedGetData.mock.calls[0];
    expect(query.text).toContain("rr.emp_cd in ('100001', '100002', '100003', '100004', '100005')");
    expect(query.text).toContain("rr.from_date <= '2026/12/14' and rr.to_date >= '2026/12/14'");
    expect(options.screen).toEqual({ app: 'L_Payslip', form: 'LP_main' });
  });

  it('だれも渡さなければ読まない', async () => {
    expect((await fetchEmployeeRanks([], '2026-12-14')).size).toBe(0);
    expect(mockedGetData).not.toHaveBeenCalled();
  });
});

describe('デモの等級', () => {
  it('見本の等級は、見本の社員と自分のもの。等級のない人もいる', () => {
    const ids = new Set([DEMO_VOUCHER_ME.id, ...demoPeople().map((p) => p.id)]);
    expect([...DEMO_RANKS.keys()].every((id) => ids.has(id))).toBe(true);
    expect(DEMO_RANKS.has(DEMO_VOUCHER_ME.id)).toBe(true);
    expect(demoPeople().some((p) => !DEMO_RANKS.has(p.id))).toBe(true);
  });
});
