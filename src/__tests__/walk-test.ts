// Walk the Talk（src/walk/walkRules.ts の決まりと、src/server/ezcraft/walk.ts の SQL・書く値）。
// 書く値はページと同じか（歩数は 7 日まとめて upsert、目標は週ごとに update か insert）を確かめる。本番には書かない（真似で確かめる）。
import { japanInstant } from '../core/clock';
import { getData } from '../server/ezcraft/session/client';
import { inTransaction, type Writer } from '../server/ezcraft/session/write';
import { bsNoOf, fetchPersonRanking, fetchWalkHome, saveWalkGoals, saveWalkWeek } from '../server/ezcraft/walk';
import { saveGoals } from '../walk/walkSource';
import {
  arrivalText,
  bonusFor,
  canChangeGoal,
  canEnterSteps,
  currentWalkWeek,
  daysOfWeek,
  progressOf,
  rankingClosed,
  stepsOfText,
  stepTotals,
  updatedLabel,
  WALK_WEEKS,
} from '../walk/walkRules';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../server/ezcraft/session/client', () => ({ getData: jest.fn(), runScreenUrl: jest.fn(() => '') }));
jest.mock('../server/ezcraft/session/write', () => ({ inTransaction: jest.fn() }));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;
const mockedTransaction = inTransaction as jest.MockedFunction<typeof inTransaction>;
const W = (n: number) => WALK_WEEKS[n - 1];

beforeEach(() => {
  mockedGetData.mockReset();
  mockedTransaction.mockReset();
});

describe('週と期限（ページのコードに書いてある日付）', () => {
  it('歩数の記録の今の週。週 4 は 12/15 まで開ける。期間の外は 0', () => {
    expect(currentWalkWeek('2026-11-15')).toBe(0);
    expect(currentWalkWeek('2026-11-16')).toBe(1);
    expect(currentWalkWeek('2026-11-29')).toBe(2);
    expect(currentWalkWeek('2026-12-05')).toBe(3);
    expect(currentWalkWeek('2026-12-07')).toBe(4);
    expect(currentWalkWeek('2026-12-15')).toBe(4);
    expect(currentWalkWeek('2026-12-16')).toBe(0);
  });

  it('歩数は期限の日まで打てる', () => {
    expect(canEnterSteps(W(1), '2026-11-24')).toBe(true);
    expect(canEnterSteps(W(1), '2026-11-25')).toBe(false);
    expect(canEnterSteps(W(4), '2026-12-15')).toBe(true);
  });

  it('目標は期限の日の 23:59:59 まで変えられる（日本の時刻）', () => {
    expect(canChangeGoal(W(1), japanInstant(2026, 11, 17, 23, 59, 59))).toBe(true);
    expect(canChangeGoal(W(1), japanInstant(2026, 11, 18, 0, 0, 0))).toBe(false);
    expect(canChangeGoal(W(4), japanInstant(2026, 12, 7, 12, 0, 0))).toBe(true);
  });

  it('週の 7 日（月〜日）。月をまたぐ週も続く', () => {
    expect(daysOfWeek(W(3))).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  });

  it('ランキングは 12/15 0:00〜12/25 17:30 は社員だけ押せない', () => {
    expect(rankingClosed(japanInstant(2026, 12, 14, 23, 59), false)).toBe(false);
    expect(rankingClosed(japanInstant(2026, 12, 15, 0, 0), false)).toBe(true);
    expect(rankingClosed(japanInstant(2026, 12, 25, 17, 30), false)).toBe(true);
    expect(rankingClosed(japanInstant(2026, 12, 25, 17, 31), false)).toBe(false);
    expect(rankingClosed(japanInstant(2026, 12, 20), true)).toBe(false);
  });
});

describe('数', () => {
  const table = [
    { min: 0, max: 3999, bonus: 0.5 },
    { min: 6000, max: 7999, bonus: 0.8 },
    { min: 8000, max: 9999, bonus: 1 },
  ];
  it('目標の係数: 18,000 以上は 1.4、ほかは表（両端を含む）、合わなければ 0', () => {
    expect(bonusFor(18000, [])).toBe(1.4);
    expect(bonusFor(8000, table)).toBe(1);
    expect(bonusFor(7999, table)).toBe(0.8);
    expect(bonusFor(5000, table)).toBe(0);
    expect(bonusFor(9000, [])).toBe(0);
  });

  it('進み具合は 週の合計 ÷ (目標 × 7)。目標が 0 なら 100', () => {
    expect(progressOf(28000, 8000)).toBe(50);
    expect(progressOf(1000, 0)).toBe(100);
  });

  it('いまいる所と次の目的地', () => {
    const a = [
      { place: '品川', steps: 0, code: 'a' },
      { place: '横浜', steps: 60000, code: 'b' },
    ];
    expect(arrivalText(a, 12345)).toEqual({ current: a[0], message: '次の「横浜」まであと47,655歩です。' });
    expect(arrivalText(a, 60000)).toEqual({ current: a[1], message: '最終目的地「横浜」に到着です！お疲れ様でした！' });
    expect(arrivalText([{ place: '品川', steps: 100, code: 'a' }], 0).current).toBeNull();
    expect(arrivalText([], 0)).toEqual({ current: null, message: '' });
  });

  it('歩数の記録の合計。1 日の平均は行の数で割る（0 歩の行も数える。ページと同じ）', () => {
    const steps = [
      { week: 1, date: '2026-11-16', steps: 8000 },
      { week: 1, date: '2026-11-17', steps: 0 },
      { week: 2, date: '2026-11-23', steps: 7000 },
    ];
    expect(stepTotals(steps, 1)).toEqual({ week: 8000, all: 15000, average: 5000 });
  });

  it('欄の字は数字だけを読み、上限にそろえる', () => {
    expect(stepsOfText('12,345')).toBe(12345);
    expect(stepsOfText('')).toBe(0);
    expect(stepsOfText('1234567')).toBe(999999);
  });

  it('ランキングの更新日は、日付から曜日を出す', () => {
    expect(updatedLabel('2026-12-04')).toBe('2026/12/04(金) 時点');
  });
});

describe('読み書き（ページと同じ値）', () => {
  it('bs_no はログインの名前から bs を取ったもの', () => {
    expect(bsNoOf('bs01234')).toBe('01234');
  });

  it('メイン: その人の行がなければ null。値は逃がして SQL に入れる', async () => {
    mockedGetData.mockResolvedValue({ rows: [] } as never);
    expect(await fetchWalkHome("bs1'", '2026-12-09', { start: '2026-11-16', end: '2026-12-13' })).toBeNull();
    const text = mockedGetData.mock.calls[0][0].text;
    expect(text).toContain("emp.bs_no = '1\\''");
    expect(text).toContain("walk_date <= '2026/12/09'");
  });

  it('個人のランキングの絞り込みは、% と _ を逃がして like にする', async () => {
    mockedGetData.mockResolvedValue({ rows: [{ ranking: 1, emp_name: '見本', walk_point: 10, total_steps: 5, base_name: '東京', team_name: null }] } as never);
    const rows = await fetchPersonRanking('50%');
    expect(mockedGetData.mock.calls[0][0].text).toContain("where emp_name like '%50\\\\%%'");
    expect(rows).toEqual([{ rank: 1, name: '見本', point: 10, totalSteps: 5, base: '東京', team: '', mine: false }]);
  });

  it('個人のランキング: ログインしている人の行に mine を付ける', async () => {
    mockedGetData.mockResolvedValue({ rows: [{ ranking: 1, mine: 0, emp_name: 'A' }, { ranking: 2, mine: '1', emp_name: 'B' }] } as never);
    const rows = await fetchPersonRanking('', 'bs77');
    expect(mockedGetData.mock.calls[0][0].text).toContain("case when t_emp.bs_no = '77' then 1 else 0 end");
    expect(rows.map((r) => r.mine)).toEqual([false, true]);
  });

  it('歩数: 7 日ぶんを 1 回の upsert で書く（日付は YYYY/MM/DD）', async () => {
    const upsert = jest.fn();
    mockedTransaction.mockImplementation(async (_s, _t, work) => work({ upsert } as unknown as Writer));
    const days = daysOfWeek(W(2));
    await saveWalkWeek('bs77', 2, days, [1, 2, 3, 4, 5, 0, 0]);
    expect(upsert).toHaveBeenCalledTimes(1);
    const [table, rows] = upsert.mock.calls[0];
    expect(table).toBe('YIF_TB_walk_step_2026');
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({ bs_no: '77', walk_week: 2, walk_date: '2026/11/23', steps: 1 });
    expect(rows[6]).toEqual({ bs_no: '77', walk_week: 2, walk_date: '2026/11/29', steps: 0 });
    await expect(saveWalkWeek('bs77', 2, days.slice(0, 6), [1, 2, 3, 4, 5, 6])).rejects.toThrow();
  });

  it('目標: 行がある週は、その人とその週だけを update、ない週は insert', async () => {
    const update = jest.fn();
    const insert = jest.fn();
    mockedTransaction.mockImplementation(async (_s, _t, work) => work({ transId: 9, update, insert } as unknown as Writer));
    mockedGetData.mockResolvedValueOnce({ rows: [{ walk_week: 1 }] } as never);
    await saveWalkGoals('bs77', [
      { week: 1, steps: 8000, bonus: 1 },
      { week: 2, steps: 18000, bonus: 1.4 },
    ]);
    // 行のある週は 1 回で読む
    expect(mockedGetData).toHaveBeenCalledTimes(1);
    expect(mockedGetData.mock.calls[0][0].text).toBe("SELECT walk_week FROM YIF_TB_walk_goal_2026 WHERE bs_no = '77' AND walk_week in (1, 2)");
    expect(mockedGetData.mock.calls[0][1]).toMatchObject({ transId: 9 });
    expect(update).toHaveBeenCalledWith('YIF_TB_walk_goal_2026', { bs_no: '77', walk_week: 1, steps_goal: 8000, steps_goal_bonus: 1 }, expect.anything());
    expect(update.mock.calls[0][2].text).toBe("where bs_no = '77' and walk_week = 1");
    expect(insert).toHaveBeenCalledWith('YIF_TB_walk_goal_2026', [{ bs_no: '77', walk_week: 2, steps_goal: 18000, steps_goal_bonus: 1.4 }]);
  });
});

describe('目標の保存（係数の表を読めないとき）', () => {
  test('係数 0 で書かずに、失敗にする', async () => {
    mockedGetData.mockRejectedValue(new Error('通信できませんでした'));
    await expect(saveGoals({ username: 'bs000001' }, [8000, 8000, 8000, 8000])).rejects.toThrow('通信できませんでした');
    expect(mockedTransaction).not.toHaveBeenCalled();
  });
});
