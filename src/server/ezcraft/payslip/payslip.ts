// 給与・賞与の明細と源泉徴収票（ページ L_Payslip の LP_main と帳票 LP_kyuyo・LP_syoyo・LP_gensen_*）の読み書き。
// SQL と書く値は、ページと同じ（private/specs/payslip-juminzei.md）。明細の値と社員番号は Blowfish の暗号なので、
// 自分の社員番号を同じ暗号にして引き、読んだ値は復号して返す（鍵は src/server/ezcraft/payslip/pageSecrets.ts）。
// 値・SQL・URL はログに出さない。
import { slash } from '../../../core/calendar';
import { japanTime } from '../../../core/clock';
import { isPayslipKind, type PayslipCells, type PayslipEntry, type PayslipHeader, type WithholdingFields } from '../../../models/payslip';
import { PAYSLIP_MAIN } from '../screens';
import { getData, getUrlStatus, ShapeError } from '../session/client';
import { ident, joinSql, sql } from '../session/sql';
import { insertOutside } from '../session/write';
import { calendarDateOf, textOf } from '../values';
import { PageBlowfish } from './blowfish';
import { pageSecrets } from './pageSecrets';

type ReadOptions = { signal?: AbortSignal };
const screen = PAYSLIP_MAIN;

/** 鍵を読み、Blowfish を作る（鍵はページから。覚えていればそれを使う） */
export async function payslipCipher(options: ReadOptions = {}): Promise<PageBlowfish> {
  const { key } = await pageSecrets(screen, false, options.signal);
  return new PageBlowfish(key);
}

/** 明細の管理者か（ページの LP_chkAdmin。管理者は支給日の前の明細も一覧に出る） */
export async function fetchIsPayslipAdmin(empNo: string, options: ReadOptions = {}): Promise<boolean> {
  const { rows } = await getData(sql`select count(*) as cnt from LP_admin where emp_cd = ${empNo} and permit = 1`, { screen, ...options });
  return Number(rows[0]?.cnt) === 1;
}

/** 一覧（ページの LP_main_onInit の SQL）。today が null なら（管理者）支給日の前の明細も出す */
export async function fetchPayslipList(bf: PageBlowfish, empNo: string, year: number, today: string | null, options: ReadOptions = {}): Promise<PayslipEntry[]> {
  const enc = bf.encrypt64(empNo);
  const until = today ? sql` and dl.pay_date <= ${today.replace(/-/g, '/')}` : sql``;
  const part = (table: string, alias: string) =>
    sql`select ${ident(alias)}.kind, dl.pay_details, ${ident(alias)}.pay_date from ${ident(table)} ${ident(alias)}, LP_detail_list dl
      where ${ident(alias)}.emp_cd = ${enc} and dl.kind = ${ident(alias)}.kind and dl.pay_date = ${ident(alias)}.pay_date and dl.pay_year = ${year}${until}`;
  const query = sql`${part('LP_kyuyo_01', 'K1')} union ${part('LP_syoyo_01', 'S1')} union ${part('LP_gensen_01', 'G1')} order by pay_date desc`;
  const { rows } = await getData(query, { screen, ...options });
  return rows.flatMap((r) => {
    const kind = textOf(r.kind);
    const payDateRaw = textOf(r.pay_date);
    // 画面に出す日付は、サーバーが時刻と時差つきで返しても、日本の暦の日にする（頭の 10 字を取ると 1 日前になる。values.ts）。
    // 明細を引く条件には、ページと同じく、返ってきた字のまま（payDateRaw）を使う
    const payDate = calendarDateOf(payDateRaw);
    if (!isPayslipKind(kind) || !payDate) return [];
    return [{ kind, title: textOf(r.pay_details), payDate, payDateRaw }];
  });
}

/** 升目の名前（'R01_C01' の形）。給与は R01〜R13 が 12 列、R14・R15 が 4 列。賞与は R01〜R06 が 12 列、R07・R08 が 4 列 */
function cellNames(rows: number, wideRows: number): string[] {
  const out: string[] = [];
  for (let r = 1; r <= rows; r++) {
    const cols = r <= wideRows ? 12 : 4;
    for (let c = 1; c <= cols; c++) out.push(`R${String(r).padStart(2, '0')}_C${String(c).padStart(2, '0')}`);
  }
  return out;
}
export const KYUYO_CELLS = cellNames(15, 13);
export const SYOYO_CELLS = cellNames(8, 6);

/** 平文の行（見出し。暗号にしていない）。ほかの行は復号する */
const KYUYO_PLAIN = new Set(['R01', 'R04', 'R06', 'R08', 'R10', 'R12', 'R14']);
const SYOYO_PLAIN = new Set(['R01', 'R03', 'R05', 'R07']);

/** 給与の明細の升目（ページの LP_kyuyo の SQL。4 つの表を社員番号と支給日で結ぶ）。なければ null */
export async function fetchKyuyo(bf: PageBlowfish, empNo: string, payDateRaw: string, options: ReadOptions = {}): Promise<PayslipCells | null> {
  const table = (cell: string) => {
    const row = Number(cell.slice(1, 3));
    return row <= 3 ? 'K1' : row <= 7 ? 'K2' : row <= 11 ? 'K3' : 'K4';
  };
  const columns = joinSql(
    KYUYO_CELLS.map((c) => ident(`${table(c)}.${c}`)),
    ', ',
  );
  const query = sql`select ${columns} from LP_kyuyo_01 K1, LP_kyuyo_02 K2, LP_kyuyo_03 K3, LP_kyuyo_09 K4
    where K1.emp_cd = K2.emp_cd and K1.pay_date = K2.pay_date and K1.emp_cd = K3.emp_cd and K1.pay_date = K3.pay_date
    and K1.emp_cd = K4.emp_cd and K1.pay_date = K4.pay_date and K1.emp_cd = ${bf.encrypt64(empNo)} and K1.pay_date = ${payDateRaw}`;
  const { rows } = await getData(query, { screen, ...options });
  return rows.length ? cellsOf(bf, rows[0], KYUYO_CELLS, KYUYO_PLAIN) : null;
}

/** 賞与・SAP の明細の升目（ページの LP_syoyo の SQL）。なければ null */
export async function fetchSyoyo(bf: PageBlowfish, empNo: string, payDateRaw: string, options: ReadOptions = {}): Promise<PayslipCells | null> {
  const columns = joinSql(
    SYOYO_CELLS.map((c) => ident(`${Number(c.slice(1, 3)) <= 4 ? 'S1' : 'S2'}.${c}`)),
    ', ',
  );
  const query = sql`select ${columns} from LP_syoyo_01 S1, LP_syoyo_09 S2
    where S1.emp_cd = S2.emp_cd and S1.pay_date = S2.pay_date and S1.emp_cd = ${bf.encrypt64(empNo)} and S1.pay_date = ${payDateRaw}`;
  const { rows } = await getData(query, { screen, ...options });
  return rows.length ? cellsOf(bf, rows[0], SYOYO_CELLS, SYOYO_PLAIN) : null;
}

function cellsOf(bf: PageBlowfish, row: Record<string, unknown>, names: readonly string[], plain: ReadonlySet<string>): PayslipCells {
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = row[name];
    const text = value === null || value === undefined ? '' : String(value);
    // ページと同じく、空はそのまま空。平文の行は復号しない
    out[name] = text === '' || plain.has(name.slice(0, 3)) ? text : bf.decrypt64(text);
  }
  return out;
}

/** 源泉徴収票の列（ページの LP_gensen_2025 の SQL。2025 年分で足した列も含む。前の年の行は空） */
const GENSEN_G1 = [
  'emp_nm', 'emp_nm_kana', 'jusho_1', 'jusho_2', 'jusho_3', 'sikyu', 'kojogo', 'kojo', 'gensen', 'kojo_haigu', 'kojo_haigu_ju', 'kojo_haigu_rou',
  'haigu_kojo', 'fuyo_toku', 'fuyo_toku_ju', 'fuyo_rou_uchi', 'fuyo_rou', 'fuyo_rou_ju', 'fuyo_sonota', 'fuyo_sonota_ju', 'fuyo_tokushin',
  'fuyo_tokushin_ju', 'fuyo_nensho', 'fuyo_tokusho_uchi', 'fuyo_tokusho', 'fuyo_shogai', 'hikyoju', 'tokushin', 'shaho', 'shaho_uchi', 'seiho',
  'jisin', 'loan', 'tekiyo_1', 'tekiyo_2', 'tekiyo_3', 'tekiyo_4', 'tekiyo_5', 'tekiyo_6', 'shin_seiho', 'kyu_seiho', 'kaiho', 'shin_nenkin',
  'kyu_nenkin',
];
const GENSEN_G2 = [
  'jutaku_su', 'kyo_nen_1', 'kyo_tsuki_1', 'kyo_hi_1', 'jutaku_kubun_1', 'jutaku_zan_1', 'jutaku_kojokano', 'kyo_nen_2', 'kyo_tsuki_2', 'kyo_hi_2',
  'jutaku_kubun_2', 'jutaku_zan_2', 'haigu_kana', 'haigu_nm', 'haigu_kubun', 'haigu_shotoku', 'kokuho', 'chokisongai', 'kisokojo', 'choseikojo',
  ...[1, 2, 3, 4].flatMap((n) => [`kojo_kana_${n}`, `kojo_name_${n}`, `kojo_kubun_${n}`]),
  ...[1, 2, 3, 4].flatMap((n) => [`u16_kana_${n}`, `u16_name_${n}`, `u16_kubun_${n}`]),
];
const GENSEN_G3 = [
  'miseinen', 'gaikokujin', 'sibou', 'saigaisha', 'otsuran', 'tokusho', 'shogai', 'kafu', 'hitori', 'kinro', 'shushoku', 'taishoku', 'shoku_nen',
  'shoku_tsuki', 'shoku_hi', 'umare_gengo', 'umare_nen', 'umare_tsuki', 'umare_hi',
];

/** 平文のまま入っている列（前職の会社名・住所）。ほかは復号する */
const GENSEN_PLAIN = new Set(['tekiyo_1', 'tekiyo_2']);
/** 日本語の列（取り込みで encodeURI してから暗号にしてある。復号のあと decodeURI する。ページの帳票と同じ列） */
const GENSEN_URI = new Set([
  'emp_nm', 'emp_nm_kana', 'jusho_1', 'jusho_2', 'jusho_3', 'kojo_haigu', 'kojo_haigu_ju', 'kojo_haigu_rou', 'tekiyo_3', 'tekiyo_4', 'tekiyo_5',
  'tekiyo_6', 'jutaku_kubun_1', 'jutaku_kubun_2', 'haigu_kana', 'haigu_nm', 'haigu_kubun',
  ...[1, 2, 3, 4].flatMap((n) => [`kojo_kana_${n}`, `kojo_name_${n}`, `kojo_kubun_${n}`, `u16_kana_${n}`, `u16_name_${n}`, `u16_kubun_${n}`]),
  'miseinen', 'gaikokujin', 'sibou', 'saigaisha', 'otsuran', 'tokusho', 'shogai', 'kafu', 'hitori', 'kinro', 'shushoku', 'taishoku', 'umare_gengo',
]);

/** 源泉徴収票（3 つの表を社員番号と支給日で結ぶ）。なければ null */
export async function fetchWithholding(bf: PageBlowfish, empNo: string, payDateRaw: string, options: ReadOptions = {}): Promise<WithholdingFields | null> {
  const columns = joinSql(
    [...GENSEN_G1.map((c) => ident(`G1.${c}`)), ...GENSEN_G2.map((c) => ident(`G2.${c}`)), ...GENSEN_G3.map((c) => ident(`G3.${c}`))],
    ', ',
  );
  const query = sql`select ${columns} from LP_gensen_01 G1, LP_gensen_02 G2, LP_gensen_03 G3
    where G1.emp_cd = G2.emp_cd and G1.pay_date = G2.pay_date and G1.emp_cd = G3.emp_cd and G1.pay_date = G3.pay_date
    and G1.emp_cd = ${bf.encrypt64(empNo)} and G1.pay_date = ${payDateRaw}`;
  const { rows } = await getData(query, { screen, ...options });
  if (!rows.length) return null;
  const out: Record<string, string> = {};
  for (const name of [...GENSEN_G1, ...GENSEN_G2, ...GENSEN_G3]) {
    const value = rows[0][name];
    const text = value === null || value === undefined ? '' : String(value);
    if (text === '' || GENSEN_PLAIN.has(name)) {
      out[name] = text;
      continue;
    }
    const plain = bf.decrypt64(text);
    out[name] = GENSEN_URI.has(name) ? decodeOrRaw(plain) : plain;
  }
  return out;
}

/** decodeURI できなければ（% のある字など）、そのまま（ページはここで止まる。アプリは字を出す） */
function decodeOrRaw(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

/** 明細のヘッダー: 名前（表示名があれば差し替え）・その日の所属と役職（ページの getPostRankDept・chgDispName） */
export async function fetchPayslipHeader(empNo: string, date: string, options: ReadOptions = {}): Promise<PayslipHeader> {
  const day = date.replace(/-/g, '/');
  const [emp, disp, post] = await Promise.all([
    getData(sql`select last_nm, first_nm from emp where emp_cd = ${empNo}`, { screen, ...options }),
    getData(sql`select disp_name from LP_DISP_NAME where emp_cd = ${empNo}`, { screen, ...options }),
    getData(
      sql`select d.dept_name, p.post_name from LP_dept d, TM_POST p, TM_RANK r, TM_RANK_EMP_R rr
        where rr.emp_cd = ${empNo} and rr.dept_cd = d.dept_cd and rr.c_post_cd = p.post_cd and rr.rank_cd = r.rank_cd
        and rr.from_date <= ${day} and rr.to_date >= ${day}`,
      { screen, ...options },
    ),
  ]);
  const e = emp.rows[0];
  const name = textOf(disp.rows[0]?.disp_name) || (e ? `${textOf(e.last_nm)} ${textOf(e.first_nm)}`.trim() : '');
  return { name, dept: textOf(post.rows[0]?.dept_name), post: textOf(post.rows[0]?.post_name) };
}

/** 見た記録（ページの insOpeLog。LP_ope_log に 1 行。失敗しても先へ進む＝呼ぶ側で待たない） */
export async function insertPayslipLog(empNo: string, ope: 'メイン画面' | 'PDF表示', detail: string, now: Date): Promise<void> {
  const { date, time } = japanTime(now); // 端末の時間帯によらず日本の時刻
  await insertOutside(screen, 'LP_ope_log', [{ ope, emp_cd: empNo, ope_date: slash(date), ope_time: time, ope_naiyo: detail }]);
}

/**
 * 閲覧パスワードを確かめる（ページの LP_password と同じ: イントラの口に、EZCraft のサーバーを通して聞く。200 なら正しい）。
 * パスワードは、ページと同じく " で囲んでから URL に入れる（Sys.encodeURI）。devStatus はページの Sys.isProduct() の値
 * （アプリがつなぐのは本番の EZCraft だけなので 0）。値も URL もログに出さない
 */
export async function checkPayslipPassword(empNo: string, password: string, options: ReadOptions = {}): Promise<boolean> {
  const { check } = await pageSecrets(screen, true, options.signal);
  if (!check) throw new ShapeError();
  const quoted = `"${password.replace(/"/g, '\\"')}"`;
  const url = `${check.url}?appid=${check.appid}&userid=${encodeURIComponent(empNo)}&pw=${encodeURIComponent(quoted)}&devStatus=0`;
  return (await getUrlStatus({ method: 'GET', url }, screen, options.signal)) === 200;
}
