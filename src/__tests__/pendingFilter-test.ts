// 承認待ちの絞り込み（氏名・申請の種別・承認状況）: 手元で絞る所・選択肢と件数（src/approval/pendingFilter.ts）と、
// サーバーに送る条件・上限で切られた印（src/server/ezcraft/tims/apply.ts の fetchPending）。読む口（getData）は見本を返す。名前と社員番号は作り物。
import { loadPending, loadPendingKinds } from '../approval/approvalSource';
import { kindsOfLabel, matchesPending, PENDING_STATES, pendingChoices, type PendingKind } from '../approval/pendingFilter';
import type { Session } from '../auth/login';
import type { PendingFilter, PendingItem, TimsPerson } from '../models/attendance';
import { getData } from '../server/ezcraft/session/client';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({ ...jest.requireActual('../server/ezcraft/session/client'), getData: jest.fn() }));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;

const GROUPS: PendingKind[] = [
  { label: '残業', kinds: ['残業'] },
  { label: '有休', kinds: ['有休', '有休（時間単位）'] },
  { label: '遅刻早退', kinds: ['遅刻', '早退'] },
  { label: '勤務表', kinds: ['勤務表'] },
];

const item = (empNo: string, empName: string, kind: string) => ({ empNo, empName, kind, isMonth: kind === '勤務表' }) as PendingItem;
const ITEMS = [
  item('300', '見本 三郎', '勤務表'),
  item('100', '見本 一郎', '有休（時間単位）'),
  item('200', '見本 二郎', '残業'),
  item('100', '見本 一郎', '有休'),
  item('100', '見本 一郎', '残業'),
  item('200', '見本 二郎', '昔の区分'),
];
const shown = (filter: PendingFilter) => ITEMS.filter((it) => matchesPending(it, filter)).map((it) => `${it.empNo}${it.kind}`);
const texts = (list: readonly { label: string; detail?: string }[]) => list.map((o) => [o.label, o.detail].filter(Boolean).join(' '));

describe('手元で絞る', () => {
  test('条件がなければすべて。氏名と種別は、両方に合う物だけ', () => {
    expect(shown({ empNo: '', kinds: [], status: '' })).toHaveLength(ITEMS.length);
    expect(shown({ empNo: '100', kinds: [], status: '' })).toEqual(['100有休（時間単位）', '100有休', '100残業']);
    expect(shown({ empNo: '', kinds: kindsOfLabel(GROUPS, '残業'), status: '' })).toEqual(['200残業', '100残業']);
    expect(shown({ empNo: '100', kinds: kindsOfLabel(GROUPS, '有休'), status: '' })).toEqual(['100有休（時間単位）', '100有休']);
    expect(shown({ empNo: '', kinds: kindsOfLabel(GROUPS, '勤務表'), status: '' })).toEqual(['300勤務表']);
  });

  test('どの種別にもまとまらない申請区分は、その字で絞れる', () => {
    expect(shown({ empNo: '', kinds: kindsOfLabel(GROUPS, '昔の区分'), status: '' })).toEqual(['200昔の区分']);
    expect(kindsOfLabel(GROUPS, '')).toEqual([]);
  });
});

describe('承認状況', () => {
  const list = [
    { ...item('100', '見本 一郎', '残業'), status: '申請中' },
    { ...item('100', '見本 一郎', '有休'), status: '承認済' },
    { ...item('200', '見本 二郎', '残業'), status: '却下' },
    { ...item('200', '見本 二郎', '残業'), status: '承認済' },
  ] as PendingItem[];
  const kindsShown = (filter: PendingFilter) => list.filter((it) => matchesPending(it, filter)).map((it) => `${it.empNo}${it.kind}${it.status}`);

  test('承認済だけ・却下だけを出せる。氏名・種別と重ねると、全部に合う物だけ', () => {
    expect(kindsShown({ empNo: '', kinds: [], status: '' })).toHaveLength(4);
    expect(kindsShown({ empNo: '', kinds: [], status: '承認済' })).toEqual(['100有休承認済', '200残業承認済']);
    expect(kindsShown({ empNo: '', kinds: [], status: '却下' })).toEqual(['200残業却下']);
    expect(kindsShown({ empNo: '200', kinds: ['残業'], status: '承認済' })).toEqual(['200残業承認済']);
  });

  test('選択肢は 承認待ち・承認済・却下・すべて', () => {
    expect(PENDING_STATES.map((o) => o.label)).toEqual(['承認待ち', '承認済', '却下', 'すべて']);
  });
});

describe('選択肢', () => {
  test('一覧にある物だけを、氏名は社員番号の順、種別は新規申請の順で出す（時間単位は有休に数える）', () => {
    const c = pendingChoices(ITEMS, GROUPS, null, '', false);
    expect(texts(c.people)).toEqual(['すべて 6件', '見本 一郎 3件', '見本 二郎 2件', '見本 三郎 1件']);
    expect(texts(c.kinds)).toEqual(['すべて 6件', '残業 2件', '有休 2件', '勤務表 1件', '昔の区分 1件']);
  });

  test('件数は、もう片方の条件を入れた数（選んだあとに出る件数と同じ）', () => {
    const c = pendingChoices(ITEMS, GROUPS, { empNo: '100', name: '見本 一郎' }, '残業', false);
    expect(texts(c.people)).toEqual(['すべて 2件', '見本 一郎 1件', '見本 二郎 1件', '見本 三郎 0件']);
    expect(texts(c.kinds)).toEqual(['すべて 3件', '残業 1件', '有休 2件', '勤務表 0件', '昔の区分 0件']);
    for (const o of c.people) expect(o.detail).toBe(`${shown({ empNo: o.value, kinds: ['残業'], status: '' }).length}件`);
    for (const o of c.kinds) expect(o.detail).toBe(`${shown({ empNo: '100', kinds: kindsOfLabel(GROUPS, o.value), status: '' }).length}件`);
  });

  test('選んでいる物は、承認して一覧から消えても残す', () => {
    const c = pendingChoices([], GROUPS, { empNo: '100', name: '見本 一郎' }, '有休', false);
    expect(texts(c.people)).toEqual(['すべて 0件', '見本 一郎 0件']);
    expect(texts(c.kinds)).toEqual(['すべて 0件', '有休 0件']);
  });

  test('上限で切られた一覧なら、件数は出さず、種別は一覧にない物も出す', () => {
    const c = pendingChoices(ITEMS.slice(2, 3), GROUPS, null, '', true);
    expect(texts(c.people)).toEqual(['すべて', '見本 二郎']);
    expect(texts(c.kinds)).toEqual(['すべて', '残業', '有休', '遅刻早退', '勤務表']);
    expect([...c.people, ...c.kinds].every((o) => o.detail === undefined)).toBe(true);
  });
});

describe('サーバーに聞く', () => {
  const session = { demo: false } as Session;
  const me = { empNo: '900', isAdmin: false } as TimsPerson;
  const reply = (count: number, truncated = false) => mockedGetData.mockResolvedValue({ rows: Array.from({ length: count }, (_, i) => ({ apply_no: 10000001 + i, apply_tp: '残業', apply_status: '申請中' })), truncated });
  /** 送った SQL を、申請の側と勤務表の側に分ける */
  const sent = () => {
    const [applies, months] = mockedGetData.mock.calls.at(-1)![0].text.split(/\bunion\b/);
    return { applies, months };
  };
  beforeEach(() => mockedGetData.mockReset());

  test('条件がなければ、氏名・種別では絞らない', async () => {
    reply(2);
    const r = await loadPending(session, me, false);
    expect(r.items).toHaveLength(2);
    expect(r.partial).toBe(false);
    const { applies, months } = sent();
    for (const q of [applies, months]) {
      expect(q).not.toMatch(/and emp_no =|1 = 0/);
      expect(q).toContain("approver_id1 = '900'");
      expect(q).toContain("apply_status = '申請中'");
    }
    expect(applies).not.toContain('apply_tp in');
  });

  test('氏名は両方の表に、申請の種別は申請の表だけに付け、勤務表の側からは読まない', async () => {
    reply(1);
    await loadPending(session, me, true, { filter: { empNo: "1'0", kinds: ['有休', '有休（時間単位）'], status: '' } });
    const { applies, months } = sent();
    expect(applies).toContain("and emp_no = '1\\'0'");
    expect(applies).toContain("and apply_tp in ('有休', '有休（時間単位）')");
    expect(applies).not.toContain('1 = 0');
    expect(months).toContain("and emp_no = '1\\'0'");
    expect(months).toContain('and 1 = 0');
    // 絞っても、自分が承認者の物だけ
    for (const q of [applies, months]) expect(q).toContain("(approver_id1 = '900' or approver_id2 = '900')");
  });

  test('勤務表で絞ったら、申請の側からは読まない', async () => {
    reply(1);
    await loadPending(session, me, true, { filter: { empNo: '', kinds: ['勤務表'], status: '' } });
    const { applies, months } = sent();
    expect(applies).toContain('and 1 = 0');
    expect(applies).not.toContain('apply_tp in');
    expect(months).not.toContain('1 = 0');
  });

  test('承認状況は、申請と勤務表の両方の表に付ける。すべてなら付けず、取消はどちらも出さない', async () => {
    reply(1);
    await loadPending(session, me, true, { filter: { empNo: '', kinds: [], status: '却下' } });
    for (const q of Object.values(sent())) expect(q).toContain("and apply_status = '却下'");
    await loadPending(session, me, true);
    for (const q of Object.values(sent())) {
      expect(q).not.toMatch(/apply_status = /);
      expect(q).toContain("apply_status <> '取消'");
    }
  });

  test('1000 件に届いたか、サーバーの上限で切られたら partial', async () => {
    reply(999);
    expect((await loadPending(session, me, true)).partial).toBe(false);
    reply(1000);
    expect((await loadPending(session, me, true)).partial).toBe(true);
    reply(500, true);
    expect((await loadPending(session, me, true)).partial).toBe(true);
  });

  test('種別は新規申請の 7 種類と勤務表。中身の申請区分はマスタから読む', async () => {
    const type = (apply_type: string, form_id: string) => ({ apply_type, form_id });
    mockedGetData.mockResolvedValue({ rows: [type('残業', 'frmApply_zangyo'), type('有休', 'frmApply_yukyu'), type('有休（時間単位）', 'frmApply_yukyu'), type('看護休暇', 'frmApply_tokkyu')], truncated: false });
    const kinds = await loadPendingKinds(session);
    expect(kinds.map((k) => k.label)).toEqual(['残業', '有休', '遅刻早退', '休日出勤', '代休', '振休', '特別休暇', '勤務表']);
    expect(kinds.find((k) => k.label === '有休')?.kinds).toEqual(['有休', '有休（時間単位）']);
    expect(kinds.find((k) => k.label === '遅刻早退')?.kinds).toEqual(['遅刻', '早退']);
    expect(kinds.find((k) => k.label === '特別休暇')?.kinds).toEqual(['看護休暇']);
  });
});
