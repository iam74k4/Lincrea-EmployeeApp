// 申請の確かめ（画面ごとのレビューで直したところ）: 時間単位の休暇の重なり・0 分の申請・デモでも入力を確かめる・まとめて残業申請
import { getData } from '../server/ezcraft/session/client';
import { fetchOverlaps } from '../server/ezcraft/tims/apply';
import { submitApplies, submitApply, submitOverApplies, type BulkResult } from '../apply/applySource';
import { draftProblem, formLabel, LEAVE_APPLY_FORMS, overtimeSpan, type ApplyDraft } from '../apply/applyRules';
import { loadDay, loadDayRecord } from '../attendance/timsSource';
import { appliesOn } from '../attendance/timsRules';
import * as demoApply from '../demo/demoApply';
import { DEMO_TIMS_PERSON, demoMonth } from '../demo/demoAttendance';
import { SessionExpiredError } from '../server/http';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../server/ezcraft/session/client', () => ({
  ...jest.requireActual('../server/ezcraft/session/client'),
  getData: jest.fn(),
}));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;

beforeEach(() => {
  mockedGetData.mockReset();
  mockedGetData.mockResolvedValue({ rows: [], truncated: false });
});

describe('時間単位の休暇の重なり', () => {
  test('既にある申請の内側に入る時間も、重なりとして探す（区間が重なる形）', async () => {
    await fetchOverlaps({ empNo: 'bs000001', days: ['2026-12-10'], kind: '有休（時間単位）', leaveTp: 'tm', tmFrom: 600, tmTo: 660 });
    const text = mockedGetData.mock.calls[0][0].text;
    expect(text).toContain('tm_from < 660 and tm_to > 600');
    expect(text).not.toContain('tm_from >= 600');
  });
});

describe('入力だけで分かる確かめ（デモでも通す）', () => {
  const base: ApplyDraft = {
    form: 'frmApply_zangyo',
    kind: '残業',
    from: '2026-12-10',
    to: '',
    transferDate: '',
    tmFrom: 18 * 60,
    tmTo: 18 * 60,
    reason: '見本',
    remarks: '',
  };
  const approver = { empNo: 'bs000002', name: '承認 者' };
  const demo = { username: 'appreview', demo: true };

  test('開始と終了が同じ（0 分）の申請は止める', async () => {
    await expect(submitApply(demo, DEMO_TIMS_PERSON, base, approver, null)).rejects.toThrow('時刻が不正です');
  });

  test('理由のない申請は、デモでも止める', async () => {
    await expect(submitApply(demo, DEMO_TIMS_PERSON, { ...base, tmTo: 19 * 60, reason: ' ' }, approver, null)).rejects.toThrow('理由を入力してください');
    expect(mockedGetData).not.toHaveBeenCalled();
  });
});

describe('まとめて残業申請', () => {
  const approver = { empNo: 'bs000002', name: '承認 者' };
  const demo = { username: 'appreview', demo: true };
  const none = { from: 0, to: 0 };
  const lunch = { from: 720, to: 780 };
  const day = (start: number, end: number, breaks: { from: number; to: number }[], workMinutes: number, overMinutes: number) => ({
    start,
    end,
    breaks,
    leave1Span: none,
    leave2Span: none,
    workMinutes,
    overMinutes,
  });

  test('初めに入れる時刻は、所定（勤務 − 残業）に届いた時刻から退勤まで', () => {
    // 9:00〜19:00、昼休み 1 時間 → 働いたのは 9:00、残業 1:30 → 17:30〜19:00
    expect(overtimeSpan(day(540, 1140, [lunch], 540, 90))).toEqual({ tmFrom: 1050, tmTo: 1140 });
    // 早出の日（8:00〜17:30）も、記録のとおりに数える → 16:30〜17:30
    expect(overtimeSpan(day(480, 1050, [lunch], 510, 60))).toEqual({ tmFrom: 990, tmTo: 1050 });
    // 所定に届いたのが休憩の始まりなら、休憩の終わりから（9:00〜19:00、休憩 16:30〜17:00 → 17:00〜19:00）
    expect(overtimeSpan(day(540, 1140, [{ from: 990, to: 1020 }], 570, 120))).toEqual({ tmFrom: 1020, tmTo: 1140 });
  });

  test('数えられない日（記録の数が合わない・残業がない）は空にする', () => {
    expect(overtimeSpan(day(540, 1140, [lunch], 900, 100))).toBeNull();
    expect(overtimeSpan(day(540, 1080, [lunch], 480, 0))).toBeNull();
  });

  test('1 日ずつ申請し、出せなかった日は理由を残して次の日へ進む（デモ。出した日は勤務表の「要申請」が消える）', async () => {
    const today = '2026-12-11';
    const missing = demoMonth('2026-12', today).days.filter((d) => d.overApplyMissing);
    expect(missing.length).toBeGreaterThanOrEqual(2);
    const [a, b] = missing;
    const span = overtimeSpan(a.record!)!;
    expect(span).toEqual({ tmFrom: 1050, tmTo: 1080 });
    const results = await submitOverApplies(
      demo,
      DEMO_TIMS_PERSON,
      '残業',
      [
        { date: a.date, ...span },
        { date: b.date, tmFrom: 19 * 60, tmTo: 19 * 60 },
      ],
      { reason: '見本', remarks: '' },
      approver,
      null,
    );
    expect(results).toEqual([
      { date: a.date, error: null, mailed: true },
      { date: b.date, error: '時刻が不正です', unsure: false },
    ]);
    const after = demoMonth('2026-12', today).days;
    expect(after.find((d) => d.date === a.date)!.overApplyMissing).toBe(false);
    expect(after.find((d) => d.date === b.date)!.overApplyMissing).toBe(true);
    expect(mockedGetData).not.toHaveBeenCalled();
  });

  test('ログインが切れたら止め、入り直して同じ結果で呼び直すと、出した日は出し直さずに続きから出す', async () => {
    const submit = jest.spyOn(demoApply, 'submitDemoApply');
    submit.mockResolvedValueOnce({ applyNo: 1 }).mockRejectedValueOnce(new SessionExpiredError()).mockResolvedValue({ applyNo: 2 });
    const days = ['2026-12-21', '2026-12-22', '2026-12-23'].map((date) => ({ date, tmFrom: 1050, tmTo: 1080 }));
    const text = { reason: '見本', remarks: '' };
    const results: BulkResult[] = [];
    await expect(submitOverApplies(demo, DEMO_TIMS_PERSON, '残業', days, text, approver, null, results)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(results).toEqual([{ date: '2026-12-21', error: null, mailed: true }]);
    await submitOverApplies(demo, DEMO_TIMS_PERSON, '残業', days, text, approver, null, results);
    expect(results.map((r) => r.date)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
    expect(submit.mock.calls.map((c) => c[1].from)).toEqual(['2026-12-21', '2026-12-22', '2026-12-22', '2026-12-23']);
    submit.mockRestore();
  });
});

describe('飛び飛びの日の有給', () => {
  const approver = { empNo: 'bs000002', name: '承認 者' };
  const demo = { username: 'appreview', demo: true };
  test('選んだ日ごとに、1 日だけの有給申請を 1 件ずつ出す（デモ。タイトルに ~ が付かない）', async () => {
    const base: ApplyDraft = { form: 'frmApply_yukyu', kind: '有休', from: '', to: '', transferDate: '', tmFrom: 0, tmTo: 0, reason: '私用', remarks: '' };
    const days = ['2027-01-12', '2027-01-19', '2027-01-26'];
    const results = await submitApplies(demo, DEMO_TIMS_PERSON, days.map((day) => ({ ...base, from: day, to: day })), approver, null);
    expect(results).toEqual(days.map((date) => ({ date, error: null, mailed: true })));
    const titles = demoApply.demoMyApplies(['申請中']).filter((a) => days.some((day) => a.title.startsWith(day.replaceAll('-', '/'))));
    expect(titles).toHaveLength(3);
    expect(titles.every((a) => !a.title.includes('~'))).toBe(true);
    expect(mockedGetData).not.toHaveBeenCalled();
  });
});

describe('申請へ進む前の確かめ', () => {
  const over: ApplyDraft = { form: 'frmApply_zangyo', kind: '残業', from: '2026-12-01', to: '2026-12-01', transferDate: '', tmFrom: 1050, tmTo: 1080, reason: '見本', remarks: '' };
  test('入力だけで分かる問題を、画面の上からの順に 1 つ返す（なければ null）', () => {
    expect(draftProblem(over)).toBeNull();
    expect(draftProblem({ ...over, from: '', tmFrom: 0, tmTo: 0, reason: '' })).toBe('日付を選択してください');
    expect(draftProblem({ ...over, tmFrom: 0, tmTo: 0, reason: '' })).toBe('時刻を入力してください');
    expect(draftProblem({ ...over, reason: ' ' })).toBe('理由を入力してください');
    expect(draftProblem({ ...over, form: 'frmApply_daikyu', kind: '代休', from: '' })).toBe('休日出勤日を選択してください');
  });
  test('出す処理も同じ確かめで止める', async () => {
    await expect(submitApply({ username: 'appreview', demo: true }, DEMO_TIMS_PERSON, { ...over, from: '' }, { empNo: 'bs000002', name: '承認 者' }, null)).rejects.toThrow('日付を選択してください');
  });
});

describe('日の画面から残業申請へ', () => {
  const demo = { username: 'appreview', demo: true };
  const viewer = { empNo: DEMO_TIMS_PERSON.empNo, empClass: '一般' };
  test('要申請の日は、日の画面に申請がまだの残業の分を持ち、記録から残業申請の時刻を出せる。申請すると 0 になる', async () => {
    const today = '2026-12-11';
    const day = demoMonth('2026-12', today).days.find((d) => d.overApplyMissing)!;
    const form = await loadDay(demo, DEMO_TIMS_PERSON.empNo, day.date, today, viewer);
    expect(form.overToApply).toBe(day.record!.overMinutes);
    const record = await loadDayRecord(demo, DEMO_TIMS_PERSON.empNo, day.date);
    expect(overtimeSpan(record!)).toEqual({ tmFrom: 1050, tmTo: 1080 });
    await submitApply(demo, DEMO_TIMS_PERSON, { form: 'frmApply_zangyo', kind: '残業', from: day.date, to: day.date, transferDate: '', tmFrom: 1050, tmTo: 1080, reason: '見本', remarks: '' }, { empNo: 'bs000002', name: '承認 者' }, null);
    const after = await loadDay(demo, DEMO_TIMS_PERSON.empNo, day.date, today, viewer);
    expect(after.overToApply).toBe(0);
    // 出した残業申請は、日の画面の「申請」の欄に申請中で並ぶ
    expect(form.dayApplies!.some((a) => a.kind === '残業')).toBe(false);
    expect(after.dayApplies!.filter((a) => a.kind === '残業').map((a) => a.status)).toEqual(['申請中']);
  });
  test('日の画面の「要申請」は、勤務表の「要申請」と同じ日に出る', async () => {
    const today = '2026-12-11';
    for (const day of demoMonth('2026-12', today).days) {
      const form = await loadDay(demo, DEMO_TIMS_PERSON.empNo, day.date, today, viewer);
      expect([day.date, form.overToApply > 0]).toEqual([day.date, day.overApplyMissing]);
    }
  });
});

describe('日の画面の申請の欄', () => {
  test('その日にかかる申請だけを選ぶ（1 日の申請・期間の申請。終わりの日がない物は開始日だけ）', () => {
    const applies = [
      { no: 1, from: '2026-12-10', to: null },
      { no: 2, from: '2026-12-09', to: '2026-12-11' },
      { no: 3, from: '2026-12-11', to: '2026-12-12' },
      { no: 4, from: '2026-12-08', to: '2026-12-09' },
    ];
    expect(appliesOn(applies, '2026-12-10').map((a) => a.no)).toEqual([1, 2]);
    expect(appliesOn(applies, '2026-12-11').map((a) => a.no)).toEqual([2, 3]);
    expect(appliesOn(applies, '2026-12-13')).toEqual([]);
  });
  test('休暇の欄から進める申請は、休暇を取る 4 種（有給・特別休暇・代休・振休）', () => {
    expect(LEAVE_APPLY_FORMS.map(formLabel)).toEqual(['有給休暇申請', '特別休暇申請', '代休申請', '振休申請']);
  });
});
