// 健康診断の決まり（src/health/healthRules.ts）。今のページ（L_HealthCare）と同じになっているか
import type { Checkup } from '../models/health';
import { healthMail, mailDate, reservationLocked, resultActions, spouseActions, termIdOf, withinPeriod } from '../health/healthRules';

const base: Checkup = {
  year: '2026',
  reserved: false,
  checkedUp: false,
  adjusted: '',
  reported: '',
  course: 'A',
  dueDate: '',
  reserveAgencyKind: '',
  reserveAgencyName: '',
  checkupDate: '',
  agencyKind: '',
  agencyName: '',
  married: false,
  spouse: { registered: false, date: '', agencyKind: '', agencyName: '', name: '', dependent: '', adjusted: '' },
};

describe('termIdOf（期間 ID: 年度の下2桁 + 上期1・下期2）', () => {
  it.each([
    ['2026-04-01', '261'],
    ['2026-09-30', '261'],
    ['2026-10-01', '262'],
    ['2026-12-09', '262'],
    ['2027-03-31', '262'],
    ['2027-04-01', '271'],
  ])('%s → %s', (date, id) => expect(termIdOf(date)).toBe(id));
});

describe('できること', () => {
  it('予約: 受診済み・精算済・提出済（ページの値）なら変えられない', () => {
    expect(reservationLocked(base)).toBe(false);
    expect(reservationLocked({ ...base, checkedUp: true })).toBe(true);
    expect(reservationLocked({ ...base, adjusted: '2' })).toBe(true);
    expect(reservationLocked({ ...base, adjusted: '3' })).toBe(true);
    expect(reservationLocked({ ...base, reported: '2' })).toBe(true);
    expect(reservationLocked({ ...base, reported: '1' })).toBe(false);
  });
  it('受診: 予約がなければ何もできない。受診済みで結果票提出済みなら変えられない', () => {
    expect(resultActions(base)).toEqual({ save: false, cancel: false, locked: true });
    expect(resultActions({ ...base, reserved: true })).toEqual({ save: true, cancel: false, locked: false });
    expect(resultActions({ ...base, reserved: true, checkedUp: true })).toEqual({ save: true, cancel: true, locked: false });
    expect(resultActions({ ...base, reserved: true, checkedUp: true, reported: '1' })).toEqual({ save: false, cancel: false, locked: true });
  });
  it('配偶者: 精算済なら変えられない', () => {
    expect(spouseActions(base)).toEqual({ save: true, cancel: false, locked: false });
    const done = { ...base, spouse: { ...base.spouse, registered: true } };
    expect(spouseActions(done)).toEqual({ save: true, cancel: true, locked: false });
    expect(spouseActions({ ...done, spouse: { ...done.spouse, adjusted: '2' } })).toEqual({ save: false, cancel: false, locked: true });
  });
});

it('withinPeriod は両端を含む。期間がなければ外', () => {
  const p = { start: '2026-04-01', end: '2027-03-31' };
  expect(withinPeriod('2026-04-01', p)).toBe(true);
  expect(withinPeriod('2027-03-31', p)).toBe(true);
  expect(withinPeriod('2027-04-01', p)).toBe(false);
  expect(withinPeriod('2026-05-01', null)).toBe(false);
});

describe('知らせのメール（ページの makeMailSentence と同じ文）', () => {
  const line = { dept: '見本チーム', person: '見本　太郎', course: 'B' as const, date: '2026-12-09', agency: '東中野保健センター' };
  it('日付は yyyy年m月d日（0 を付けない）', () => expect(mailDate('2026-01-05')).toBe('2026年1月5日'));
  it('予約登録', () => {
    const m = healthMail('reserve', line);
    expect(m.subject).toBe('【健診】健康診断予約登録のお知らせ');
    expect(m.text).toBe(
      'L-Health Care からのお知らせです。\n\n「健康診断予約」が登録されました。\n\n\n●予約内容\n' +
        '　　所属部門　：見本チーム\n　　受診者　　：見本　太郎\n　　健診種別　：Ｂ健診(生活習慣病予防健診）\n　　健診予定日：2026年12月9日\n　　健診機関名：東中野保健センター\n\n\n' +
        '※当メールはシステムから自動的に送信されたメールです。当メールに対する返信は行わないで下さい。\n',
    );
  });
  it('受診の更新は、前と後を並べる', () => {
    const m = healthMail('resultUpdate', { ...line, date: '2026-12-10' }, line);
    expect(m.subject).toBe('【健診】健康診断受診更新のお知らせ');
    expect(m.text).toContain('●受診内容（更新前）\n　　所属部門　：見本チーム\n　　受診者　　：見本　太郎\n　　健診種別　：Ｂ健診(生活習慣病予防健診）\n　　健診日　　：2026年12月9日');
    expect(m.text).toContain('●受診内容（更新後）');
    expect(m.text).toContain('健診日　　：2026年12月10日');
    expect(m.text.endsWith('※当メールはシステムから自動的に送信されたメールです。\n  当メールに対する返信は行わないで下さい。\n')).toBe(true);
  });
});
