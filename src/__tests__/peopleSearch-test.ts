// 金券で社員を探す決まり（src/vouchers/peopleSearch.ts）と、かなを EZCraft の社員の表から読むところ（src/server/ezcraft/tims/readings.ts）。
// 名前・部署・かなは作り物。
import type { VoucherPerson } from '../models/vouchers';
import { getData } from '../server/ezcraft/session/client';
import { fetchEmployeeReadings } from '../server/ezcraft/tims/readings';
import { PEOPLE_SHOWN, searchPeople } from '../vouchers/peopleSearch';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({
  ...jest.requireActual('../server/ezcraft/session/client'),
  getData: jest.fn(),
}));
const mockedGetData = getData as jest.MockedFunction<typeof getData>;

const person = (id: string, name: string, dept: string): VoucherPerson => ({ id, name, dept });
const me = person('100001', '見本　自分', '見本一課');
const PEOPLE = [
  person('100002', '渡辺　大', 'ほかの課'),
  person('100003', '阿部　一', '見本一課'),
  person('100004', '上野　二郎', 'ほかの課'),
  person('100005', '加藤　三', '見本一課'),
  person('100006', '読み　なし', 'ほかの課'),
  me,
];
const READINGS = new Map([
  ['100001', 'ミホン ジブン'],
  ['100002', 'ワタナベ ダイ'],
  ['100003', 'アベ ハジメ'],
  ['100004', 'ウエノ ジロウ'],
  ['100005', 'カトウ サン'],
]);
const names = (text: string, exclude: string[] = []) => searchPeople(PEOPLE, text, { readings: READINGS, me, exclude }).map((p) => p.id);

describe('社員を探す（金券をわたす相手・被配分者・承認者）', () => {
  it('何も打たなければ、自分と同じ部署の人を先に、かな順。かなの分からない人は最後。自分は出さない', () => {
    expect(names('')).toEqual(['100003', '100005', '100004', '100002', '100006']);
  });

  it('かなは、ひらがなでもカタカナでも、半角カナでも当たる。空白を入れずに打っても当たる', () => {
    expect(names('わたなべ')).toEqual(['100002']);
    expect(names('ワタナベダイ')).toEqual(['100002']);
    expect(names('ｳｴﾉ')).toEqual(['100004']);
  });

  it('名前（空白なしでも）・社員番号（全角でも）・部署でも当たる。語はすべて含む人だけ', () => {
    expect(names('上野二郎')).toEqual(['100004']);
    expect(names('１００００５')).toEqual(['100005']);
    expect(names('見本一課')).toEqual(['100003', '100005']);
    expect(names('見本一課 かとう')).toEqual(['100005']);
  });

  it('選んである人は出さない', () => {
    expect(names('', ['100003', '100002'])).toEqual(['100005', '100004', '100006']);
  });

  it(`一度に出すのは ${PEOPLE_SHOWN} 人まで`, () => {
    const many = Array.from({ length: PEOPLE_SHOWN + 10 }, (_, i) => person(String(200000 + i), `社員 ${i}`, '大きい部'));
    expect(searchPeople(many, '', { readings: new Map(), me: null })).toHaveLength(PEOPLE_SHOWN);
  });

  it('自分の部署が分からなければ、かな順だけ', () => {
    expect(searchPeople(PEOPLE, '', { readings: READINGS, me: null }).map((p) => p.id)).toEqual(['100003', '100004', '100005', '100001', '100002', '100006']);
  });
});

describe('社員のかな（EZCraft の社員の表）', () => {
  beforeEach(() => mockedGetData.mockReset());

  it('有効な社員の社員番号とかなだけを読み、かなのない人は入れない（上限で切られても止めない）', async () => {
    mockedGetData.mockResolvedValue({
      rows: [
        { emp_no: '100002', emp_kana: 'ワタナベ ダイ' },
        { emp_no: ' 100003 ', emp_kana: ' アベ ハジメ ' },
        { emp_no: '100004', emp_kana: null },
        { emp_no: null, emp_kana: 'ナマエダケ' },
      ],
      truncated: true,
    });
    const readings = await fetchEmployeeReadings();
    expect([...readings]).toEqual([
      ['100002', 'ワタナベ ダイ'],
      ['100003', 'アベ ハジメ'],
    ]);
    const [query, options] = mockedGetData.mock.calls[0];
    expect(query.text).toBe('select emp_no, emp_kana from TMS_Emp where is_valid = 1');
    expect(options).toMatchObject({ allowPartial: true });
  });
});
