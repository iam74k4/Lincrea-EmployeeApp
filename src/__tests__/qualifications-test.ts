// 資格取得者の検索（src/server/ezcraft/qualifications.ts）: 検索の条件を SQL にする所（いつも付ける条件・年度は数だけ・
// 名前の一部は LIKE の字と SQL の字を逃がす）と、行をアプリの形に直す所を確かめる。
// 読む口（getData）は見本を返すように差し替える。名前・資格は作り物。
import type { QualificationQuery } from '../models/qualification';
import { fetchQualificationFilters, searchQualifications } from '../server/ezcraft/qualifications';
import { ITEE_MAIN } from '../server/ezcraft/screens';
import { getData } from '../server/ezcraft/session/client';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../server/ezcraft/session/client', () => ({ ...jest.requireActual('../server/ezcraft/session/client'), getData: jest.fn() }));

const mockedGetData = getData as jest.MockedFunction<typeof getData>;

const query = (patch: Partial<QualificationQuery> = {}): QualificationQuery => ({ year: '', season: '', exam: '', lastName: '', firstName: '', ...patch });

/** いつも付ける条件: 退職した人と、見せない資格は出さない */
const ALWAYS = 'em.retire_dt IS NULL and ex.not_visible = false';

/** 検索して、送った SQL の where の条件（WHERE と ORDER BY のあいだ）を返す */
async function whereOf(q: QualificationQuery): Promise<string> {
  mockedGetData.mockClear();
  await searchQualifications(q);
  expect(mockedGetData).toHaveBeenCalledTimes(1);
  const text = mockedGetData.mock.calls[0][0].text;
  const m = text.match(/ WHERE (.*) ORDER BY ls\.exa_year DESC, ls\.exa_season DESC, ex\.sort_cd$/);
  expect(m).not.toBeNull();
  return m![1];
}

beforeEach(() => {
  mockedGetData.mockReset();
  mockedGetData.mockResolvedValue({ rows: [], truncated: false });
});

describe('検索の条件を SQL にする', () => {
  test('条件がなくても、退職した人と見せない資格は出さない', async () => {
    expect(await whereOf(query())).toBe(ALWAYS);
  });

  test('資格の一覧・資格・社員の 3 つの表を、資格のコードと社員番号で結ぶ', async () => {
    await searchQualifications(query());
    expect(mockedGetData.mock.calls[0][0].text).toContain(' FROM L_ITEE_LIST ls INNER JOIN L_ITEE_EXA ex ON ls.exa_cd = ex.exa_cd INNER JOIN emp em ON em.emp_cd = ls.emp_cd WHERE ');
  });

  test('取得年度は数で、春秋と資格は文字で、選んだものだけ足す', async () => {
    expect(await whereOf(query({ year: '2025' }))).toBe(`${ALWAYS} and ls.exa_year = 2025`);
    expect(await whereOf(query({ season: 'a' }))).toBe(`${ALWAYS} and ls.exa_season = 'a'`);
    expect(await whereOf(query({ exam: 'AP' }))).toBe(`${ALWAYS} and ex.exa_cd = 'AP'`);
    expect(await whereOf(query({ year: '2025', season: 'o', exam: 'FE', lastName: '見本', firstName: '太郎' }))).toBe(
      `${ALWAYS} and ls.exa_year = 2025 and ls.exa_season = 'o' and ex.exa_cd = 'FE' and em.last_nm like '%見本%' and em.first_nm like '%太郎%'`,
    );
  });

  test('取得年度が 4 桁の数でなければ、何も読まずに断る', async () => {
    for (const year of ['25', '20255', '2025 or 1=1', "2025'", '２０２５', 'abcd', ' 2025']) {
      await expect(searchQualifications(query({ year }))).rejects.toThrow('取得年度が正しくありません');
    }
    expect(mockedGetData).not.toHaveBeenCalled();
  });

  test('春秋と資格の字は、SQL として効かないように逃がす', async () => {
    expect(await whereOf(query({ season: "a' or '1'='1" }))).toBe(`${ALWAYS} and ls.exa_season = 'a\\' or \\'1\\'=\\'1'`);
    expect(await whereOf(query({ exam: 'AP\\' }))).toBe(`${ALWAYS} and ex.exa_cd = 'AP\\\\'`);
    expect(await whereOf(query({ exam: 'A"P' }))).toBe(`${ALWAYS} and ex.exa_cd = 'A\\"P'`);
  });

  test('名前は、姓と名を別々に、一部が合えばよい（前後に %）。前後の空白は落とす', async () => {
    expect(await whereOf(query({ lastName: ' 見本 ' }))).toBe(`${ALWAYS} and em.last_nm like '%見本%'`);
    expect(await whereOf(query({ firstName: '太郎' }))).toBe(`${ALWAYS} and em.first_nm like '%太郎%'`);
  });

  test("名前の中の ' は、SQL の字として逃がす", async () => {
    expect(await whereOf(query({ lastName: "見'本" }))).toBe(`${ALWAYS} and em.last_nm like '%見\\'本%'`);
    expect(await whereOf(query({ lastName: "%' or 1=1 -- " }))).toBe(`${ALWAYS} and em.last_nm like '%\\\\%\\' or 1=1 --%'`);
  });

  test('名前の中の % と _ と \\ は、LIKE の「なんでも」ではなく、その字として探す', async () => {
    // LIKE の字として \ で逃がし、その \ を SQL の文字の中でもう一度逃がす（SQL の文では \\% になる）
    expect(await whereOf(query({ lastName: '%' }))).toBe(`${ALWAYS} and em.last_nm like '%\\\\%%'`);
    expect(await whereOf(query({ firstName: 'a_b' }))).toBe(`${ALWAYS} and em.first_nm like '%a\\\\_b%'`);
    expect(await whereOf(query({ firstName: 'a\\b' }))).toBe(`${ALWAYS} and em.first_nm like '%a\\\\\\\\b%'`);
  });

  test('# は探す字から外す（サーバーは SQL の中の「#ezc_…」を置き換える）。# と空白だけなら、条件にしない', async () => {
    expect(await whereOf(query({ lastName: '#ezc_user_info' }))).toBe(`${ALWAYS} and em.last_nm like '%ezc\\\\_user\\\\_info%'`);
    expect(await whereOf(query({ lastName: '見#本#' }))).toBe(`${ALWAYS} and em.last_nm like '%見本%'`);
    expect(await whereOf(query({ lastName: ' # ', firstName: '##' }))).toBe(ALWAYS);
    expect(await whereOf(query({ lastName: '   ', firstName: '' }))).toBe(ALWAYS);
    // 名前に # を入れても、送る SQL に # は残らない
    await searchQualifications(query({ season: 'a', lastName: '#a#', firstName: '#' }));
    expect(mockedGetData.mock.calls.at(-1)![0].text).not.toContain('#');
  });

  test('資格取得者の検索の画面として読む。上限で切られたら、出せる分だけ出す。中断の合図を渡す', async () => {
    const { signal } = new AbortController();
    mockedGetData.mockResolvedValue({ rows: [{ emp_nm: '見本 太郎', exa_year: '2025 (春)', exa_name: '見本技術者試験' }], truncated: true });
    expect(await searchQualifications(query(), { signal })).toHaveLength(1);
    expect(mockedGetData.mock.calls[0][1]).toEqual({ screen: ITEE_MAIN, signal, allowPartial: true });
  });
});

describe('行をアプリの形に直す', () => {
  test('見つかった行は、名前・年度（春秋つき）・資格の名前。読んだ順のまま', async () => {
    mockedGetData.mockResolvedValue({
      rows: [
        { emp_nm: '見本 太郎', exa_year: '2025 (秋)', exa_name: '見本技術者試験' },
        { emp_nm: ' 見本 花子 ', exa_year: '2024 (春)', exa_name: ' 見本基礎試験 ' },
        { emp_nm: null, exa_year: 2023, exa_name: undefined },
      ],
      truncated: false,
    });
    expect(await searchQualifications(query())).toEqual([
      { name: '見本 太郎', year: '2025 (秋)', exam: '見本技術者試験' },
      { name: '見本 花子', year: '2024 (春)', exam: '見本基礎試験' },
      { name: '', year: '2023', exam: '' },
    ]);
  });

  test('絞り込みの選択肢: 年度は新しい順、春秋は名前に直したもの、資格は見せるものだけを並び順で読む', async () => {
    mockedGetData.mockImplementation(async (q) => {
      if (/GROUP BY exa_year/.test(q.text)) return { rows: [{ exa_year: 2025 }, { exa_year: '2024' }, { exa_year: null }], truncated: false };
      if (/GROUP BY exa_season/.test(q.text)) return { rows: [{ season_cd: 'a', season_name: '春' }, { season_cd: 'o', season_name: '秋' }, { season_cd: '', season_name: '空' }], truncated: false };
      return { rows: [{ exa_cd: 'FE', exa_name: '見本基礎試験' }, { exa_cd: null, exa_name: 'コードのない資格' }, { exa_cd: 'AP', exa_name: '見本技術者試験' }], truncated: false };
    });
    const { signal } = new AbortController();
    expect(await fetchQualificationFilters({ signal })).toEqual({
      years: ['2025', '2024'],
      seasons: [
        { value: 'a', label: '春' },
        { value: 'o', label: '秋' },
      ],
      exams: [
        { value: 'FE', label: '見本基礎試験' },
        { value: 'AP', label: '見本技術者試験' },
      ],
    });
    const texts = mockedGetData.mock.calls.map(([q]) => q.text);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toContain('FROM L_ITEE_LIST GROUP BY exa_year ORDER BY exa_year desc');
    expect(texts[1]).toContain("REPLACE(REPLACE(exa_season,'a','春'),'o','秋') AS season_name FROM L_ITEE_LIST GROUP BY exa_season ORDER BY exa_season");
    expect(texts[2]).toBe('SELECT exa_cd, exa_name FROM L_ITEE_EXA WHERE not_visible = false ORDER BY sort_cd');
    for (const [, options] of mockedGetData.mock.calls) expect(options).toEqual({ screen: ITEE_MAIN, signal });
  });
});
