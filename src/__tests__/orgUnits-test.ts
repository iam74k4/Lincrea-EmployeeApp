// 被配分者を組織（本部・ブロック・チーム）ごとにまとめて選ぶ: 組織の木と社員の所属から組織を作るところ（src/server/ezcraft/tims/orgUnits.ts）と、
// 組織を探す決まり（src/vouchers/peopleSearch.ts の searchUnits）。組織名・名前・社員番号は作り物。
import { DEMO_UNITS, DEMO_VOUCHER_ME, demoPeople } from '../demo/demoVouchers';
import type { VoucherPerson, VoucherUnit } from '../models/vouchers';
import { getData } from '../server/ezcraft/session/client';
import { fetchOrgUnits } from '../server/ezcraft/tims/orgUnits';
import { searchUnits, UNITS_SHOWN } from '../vouchers/peopleSearch';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({
  ...jest.requireActual('../server/ezcraft/session/client'),
  getData: jest.fn(),
}));
const mockedGetData = getData as jest.MockedFunction<typeof getData>;

// 切り替えの後（after = 1）の木: 会社 → 部門 → 本部 → ブロック 2 つ → チーム → チームの下
const dept = (id: string, parent: string, lvl: number, name: string, side = 1) => ({ dept_id: id, parent_id: parent, lvl, dept_nm: name, before_after: side });
const TREE = [
  dept('1', '', 1, '見本会社'),
  dept('2', '1', 2, '見本部門'),
  dept('3', '2', 3, '見本本部'),
  dept('4', '3', 4, '見本　第1ブロック'),
  dept('5', '4', 5, '見本Aチーム'),
  dept('6', '5', 6, '見本Aチームの下'),
  dept('7', '3', 4, '見本　第2ブロック'),
  dept('8', '7', 5, '見本Bチーム'),
  // 切り替えの前の木（今日は使わない）
  dept('5', '4', 5, '古いAチーム', 0),
];
const emp = (no: string, after: string, before = '', switchDt: string | null = '2026/10/01') => ({ emp_no: no, switch_dt: switchDt, dept_id1: before, dept_id2: after });

function mockOrg(emps: Record<string, unknown>[], switchDt: string | null = '2026/10/01') {
  mockedGetData
    .mockResolvedValueOnce({ rows: [{ switch_dt: switchDt }], truncated: false })
    .mockResolvedValueOnce({ rows: TREE, truncated: false })
    .mockResolvedValueOnce({ rows: emps, truncated: false });
}

describe('組織を作る（EZCraft の組織の木と社員の所属）', () => {
  beforeEach(() => mockedGetData.mockReset());

  it('本部・ブロック・チームの段の組織に、その組織と下の組織の人を入れる。会社・部門・チームの下の段は組織にしない', async () => {
    mockOrg([
      emp('100001', '5'), // チーム
      emp('100002', '6'), // チームの下 → チーム・ブロック・本部
      emp('100003', '4'), // ブロックに直接 → ブロック・本部（チームには入らない）
      emp('100004', '8'),
      emp('100005', '2'), // 部門に直接 → どの組織にも入らない
    ]);
    const units = await fetchOrgUnits('2026-12-14');
    expect(units).toEqual<VoucherUnit[]>([
      { id: '3', name: '見本本部', kind: '本部', memberIds: ['100001', '100002', '100003', '100004'] },
      { id: '4', name: '見本　第1ブロック', kind: 'ブロック', memberIds: ['100001', '100002', '100003'] },
      { id: '5', name: '見本Aチーム', kind: 'チーム', memberIds: ['100001', '100002'] },
      { id: '7', name: '見本　第2ブロック', kind: 'ブロック', memberIds: ['100004'] },
      { id: '8', name: '見本Bチーム', kind: 'チーム', memberIds: ['100004'] },
    ]);
    const [deptQuery] = mockedGetData.mock.calls[1];
    expect(deptQuery.text).toContain('FROM TMS_Dept WHERE is_valid = 1');
    // 全員でないと「全員」にならないので、一部だけは受け取らない
    expect(mockedGetData.mock.calls[2][1].allowPartial).toBeUndefined();
  });

  it('社員の切り替えの日より前なら、切り替えの前の所属（dept_id1）。切り替えの日がなければ後の所属', async () => {
    mockOrg([emp('100001', '8', '5', '2027/01/01'), emp('100002', '5', '8', null)]);
    const units = await fetchOrgUnits('2026-12-14');
    expect(units.find((u) => u.id === '5')?.memberIds).toEqual(['100001', '100002']);
    expect(units.find((u) => u.id === '8')).toBeUndefined();
  });

  it('組織の切り替えの日より前なら、切り替えの前の木を使う', async () => {
    mockOrg([emp('100001', '5', '5')], '2027/04/01');
    const units = await fetchOrgUnits('2026-12-14');
    // 前の木には、Aチームだけがある（上の組織は前の木にないので、たどれない）
    expect(units).toEqual([{ id: '5', name: '古いAチーム', kind: 'チーム', memberIds: ['100001'] }]);
  });
});

const person = (id: string, name: string, dept: string): VoucherPerson => ({ id, name, dept });
const me = person('100001', '見本　自分', '見本Aチーム');
const PEOPLE = [me, person('100002', '渡辺　大', '見本Aチーム'), person('100003', '阿部　一', '見本Aチーム'), person('100004', '上野　二郎', '見本Bチーム')];
const READINGS = new Map([
  ['100002', 'ワタナベ ダイ'],
  ['100003', 'アベ ハジメ'],
  ['100004', 'ウエノ ジロウ'],
]);
const UNITS: VoucherUnit[] = [
  { id: '3', name: '見本本部', kind: '本部', memberIds: ['100001', '100002', '100003', '100004', '100009'] },
  { id: '4', name: '見本　第1ブロック', kind: 'ブロック', memberIds: ['100001', '100002', '100003'] },
  { id: '5', name: '見本Aチーム', kind: 'チーム', memberIds: ['100001', '100002', '100003'] },
  { id: '7', name: '見本　第2ブロック', kind: 'ブロック', memberIds: ['100004'] },
  { id: '8', name: '見本Bチーム', kind: 'チーム', memberIds: ['100004'] },
];
const found = (text: string, exclude: string[] = []) => searchUnits(UNITS, PEOPLE, text, { readings: READINGS, me, exclude });

describe('まとめて選ぶ組織を探す', () => {
  it('何も打たなければ、自分の属するチーム・ブロック・本部（小さい単位から）', () => {
    expect(found('').map((u) => u.unit.id)).toEqual(['5', '4', '3']);
  });

  it('組織の人のうち、L-Connec+ の一覧にいる人だけを、かな順で選ぶ。自分と選んである人は入れない', () => {
    const honbu = found('').find((u) => u.unit.id === '3')!;
    expect(honbu.members.map((p) => p.id)).toEqual(['100003', '100004', '100002']); // アベ・ウエノ・ワタナベ。100009 は一覧にいない
    expect(found('', ['100003']).find((u) => u.unit.id === '5')!.members.map((p) => p.id)).toEqual(['100002']);
  });

  it('選べる人のいない組織は出さない', () => {
    expect(found('', ['100002', '100003']).map((u) => u.unit.id)).toEqual(['3']);
  });

  it('打てば、名前か種類に語をすべて含む組織を、自分の属する組織を先に、小さい単位から。数字は全角でも半角でも当たる', () => {
    expect(found('第2ブロック').map((u) => u.unit.id)).toEqual(['7']);
    expect(found('ブロック').map((u) => u.unit.id)).toEqual(['4', '7']);
    expect(found('見本').map((u) => u.unit.id)).toEqual(['5', '4', '3', '8', '7']);
    expect(found('チーム B').map((u) => u.unit.id)).toEqual(['8']);
  });

  it(`一度に出すのは ${UNITS_SHOWN} まで`, () => {
    const many: VoucherUnit[] = Array.from({ length: UNITS_SHOWN + 5 }, (_, i) => ({ id: `t${i}`, name: `見本チーム${i}`, kind: 'チーム', memberIds: ['100002'] }));
    expect(searchUnits(many, PEOPLE, 'チーム', { readings: READINGS, me }).length).toBe(UNITS_SHOWN);
  });

  it('デモの見本の組織は、見本の社員でできていて、自分の所属が 3 つある', () => {
    const ids = new Set([DEMO_VOUCHER_ME.id, ...demoPeople().map((p) => p.id)]);
    expect(DEMO_UNITS.every((u) => u.memberIds.every((id) => ids.has(id)))).toBe(true);
    expect(searchUnits(DEMO_UNITS, demoPeople(), '', { readings: new Map(), me: DEMO_VOUCHER_ME }).map((u) => u.unit.kind)).toEqual(['チーム', 'ブロック', '本部']);
  });
});
