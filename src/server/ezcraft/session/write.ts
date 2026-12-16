// 内部の口で DB に書く（ページの Db.getTable(表).insert/update/upsert/delete/delIns と、beginTrans・commit・rollBack と同じ形）。
//
// ページの Db は、書く前に表の定義（ez_table の1行と、その表の ez_column の行）を /tblCmn/execSql/ で読み、
// それを tbl_obj として書き込みに添える。サーバーは tbl_obj の列の定義で行を書く。ここでも同じ SQL で読み、同じ物を添える。
// ページの getTable は、表の定義を読む前に「100 秒より長く止まっているトランザクション」を探して取り消すが、それは
// ほかの人の処理を止めうるので、ここではしない（表の定義を読むだけ）。
//
// 行の値は、表の定義にある列だけに絞って送る（ページの Db と同じ）。日付は 'YYYY/MM/DD' の文字で渡す（ページは Date を
// その形の文字に直して送る）。書き込みは送り直さない（2回書くおそれがある）。結果が分からないときは WriteUnknownError。
import { NetworkError } from '../../http';
import { execSql, postWrite, ServerError, ShapeError, transaction, type RunScreen, type WriteResult } from './client';
import { sql, type Sql } from './sql';

/** 書いた結果が分からない（送ったあとで通信が切れた）。送り直さず、読み直して確かめる */
export class WriteUnknownError extends Error {
  constructor() {
    super('保存できたか確かめられませんでした。画面を読み直して、保存されているか確かめてください。');
  }
}

/** 書く行（列の名前 → 値）。値は文字・数・null（日付は 'YYYY/MM/DD'） */
export type WriteRow = Record<string, string | number | null>;

/** ログインした人（select #ezc_user_info の id と organization_id）。表の定義に添える */
type Owner = { userId: string; orgId: string };

/** 表の定義（ページの getTable が作る物と同じ形。tbl_obj として送る） */
type TableObject = {
  tblId: string;
  tblTp: string;
  tblNo: unknown;
  orgId: string;
  usrId: string;
  colDef: Record<string, unknown>[];
  _ezc_pageId: -1;
};

/** ログインした人（読み中の物も入れる） */
let owner: Promise<Owner> | null = null;
/** 表の定義（読み中の物も入れる。同時に同じ表を2度読まない） */
const tables = new Map<string, Promise<TableObject>>();
/** 捨てた回数。捨てる前に読み始めた物を、捨てたあとに覚えない */
let generation = 0;

/** ログアウト・ログインし直しで、覚えた表の定義と人を捨てる */
export function forgetTables(): void {
  owner = null;
  tables.clear();
  generation += 1;
}

function ownerOf(screen: RunScreen): Promise<Owner> {
  if (owner) return owner;
  const gen = generation;
  const loading = readOwner(screen);
  owner = loading;
  // 失敗したら覚えない
  loading.catch(() => {
    if (gen === generation && owner === loading) owner = null;
  });
  return loading;
}

async function readOwner(screen: RunScreen): Promise<Owner> {
  const json = await execSql(sql`select #ezc_user_info`, { screen });
  const info = Array.isArray(json) ? json[0] : json;
  if (typeof info !== 'object' || info === null) throw new ShapeError();
  const { id, organization_id: orgId } = info as Record<string, unknown>;
  if (typeof id !== 'string' || typeof orgId !== 'string' || !isId(id) || !isId(orgId)) throw new ShapeError();
  return { userId: id, orgId };
}

/** 表の定義を読む（覚えておく。読み中なら、その結果を待つ）。表の名前はコードに書いた物だけ */
function tableObject(tblId: string, screen: RunScreen): Promise<TableObject> {
  if (!isId(tblId)) return Promise.reject(new Error('表の名前が正しくありません'));
  const known = tables.get(tblId);
  if (known) return known;
  const gen = generation;
  const loading = readTableObject(tblId, screen);
  tables.set(tblId, loading);
  // 失敗したら覚えない（次に書くとき読み直す）
  loading.catch(() => {
    if (gen === generation && tables.get(tblId) === loading) tables.delete(tblId);
  });
  return loading;
}

async function readTableObject(tblId: string, screen: RunScreen): Promise<TableObject> {
  const { orgId, userId } = await ownerOf(screen);
  // ページの Db.getTable と同じ問い合わせ（/js/procedure/Db.js・/js/cmn/util/sql.js の getColDefQuery）。
  // 2つは互いの結果を使わないので、並べて送る
  const [tableRows, colDef] = await Promise.all([
    execSql(sql`select * from ez_table where org_id = ${orgId} and tbl_id = ${tblId} and is_deleted = false`, { screen }),
    execSql(
      sql`select * from ez_column where tbl_no in (select tbl_no from ez_table where org_id = ${orgId} and tbl_id = ${tblId} and is_deleted = false) and col_tp = 'item' and org_id = ${orgId} and is_deleted = false order by lgc_idx`,
      { screen },
    ),
  ]);
  if (!Array.isArray(tableRows) || tableRows.length === 0 || typeof tableRows[0] !== 'object') throw new ServerError(`table ${tblId} not found`);
  const tblTp = String((tableRows[0] as Record<string, unknown>).tbl_tp ?? '');
  if (tblTp === 'View') throw new Error(`${tblId} は VIEW なので書けません`);
  if (!Array.isArray(colDef) || colDef.length === 0 || !colDef.every((c) => typeof c === 'object' && c !== null)) throw new ServerError(`table ${tblId} has no columns`);
  const table: TableObject = {
    tblId,
    tblTp,
    tblNo: (colDef[0] as Record<string, unknown>).tbl_no,
    orgId,
    usrId: userId,
    colDef: colDef as Record<string, unknown>[],
    _ezc_pageId: -1,
  };
  return table;
}

/** 表の定義にある列だけに絞る（ページの Db と同じ）。行がなければ投げる */
function pick(rows: readonly WriteRow[], table: TableObject): WriteRow[] {
  if (rows.length === 0) throw new Error('書く行がありません');
  const cols = table.colDef.map((c) => String(c.col_id));
  return rows.map((row) => {
    const picked: WriteRow = {};
    for (const col of cols) if (col in row) picked[col] = row[col];
    return picked;
  });
}

/** where の文（ページと同じく、先頭の「where 」は落とす）。空は投げる（全部の行を消したり直したりしない） */
function whereText(where: Sql): string {
  const text = where.text.trim().replace(/^where(\s+|$)/i, '').trim();
  if (!text) throw new Error('条件がありません');
  return text;
}

/** トランザクションの中で書く（inTransaction が渡す） */
export type Writer = {
  readonly transId: number;
  insert(tblId: string, rows: readonly WriteRow[]): Promise<WriteResult>;
  /** 1行を where の行に書く（ページの update(row, where)） */
  update(tblId: string, row: WriteRow, where: Sql): Promise<WriteResult>;
  upsert(tblId: string, rows: readonly WriteRow[]): Promise<WriteResult>;
  /** where に合う行を消す（ページの delete(where)。物理削除ではない） */
  deleteWhere(tblId: string, where: Sql): Promise<WriteResult>;
  /** where に合う行を消して（物理削除）、rows を入れる（ページの delIns） */
  delIns(tblId: string, where: Sql, rows: readonly WriteRow[]): Promise<WriteResult>;
};

function writer(transId: number, screen: RunScreen): Writer {
  const common = (table: TableObject) => [['tbl_obj', JSON.stringify(table)]] as [string, string][];
  const del = async (tblId: string, where: Sql, destroy: boolean) => {
    const whe = whereText(where);
    const table = await tableObject(tblId, screen);
    return postWrite(
      'delete',
      [...common(table), ['del_data', '[]'], ['transId', String(transId)], ['isDestroy', String(destroy)]],
      { name: 'whe', text: whe },
      screen,
    );
  };
  const insert = async (tblId: string, rows: readonly WriteRow[]) => {
    const table = await tableObject(tblId, screen);
    return postWrite(
      'insert',
      [...common(table), ['isTryAutoNum', 'false'], ['transId', String(transId)]],
      { name: 'ins_data', text: JSON.stringify(pick(rows, table)) },
      screen,
    );
  };
  return {
    transId,
    insert,
    async update(tblId, row, where) {
      const whe = whereText(where);
      const table = await tableObject(tblId, screen);
      return postWrite(
        'update',
        [...common(table), ['whe', whe], ['transId', String(transId)]],
        { name: 'upd_data', text: JSON.stringify(pick([row], table)) },
        screen,
      );
    },
    async upsert(tblId, rows) {
      const table = await tableObject(tblId, screen);
      return postWrite('upsert', [...common(table), ['transId', String(transId)]], { name: 'ups_data', text: JSON.stringify(pick(rows, table)) }, screen);
    },
    deleteWhere: (tblId, where) => del(tblId, where, false),
    async delIns(tblId, where, rows) {
      await del(tblId, where, true);
      return insert(tblId, rows);
    },
  };
}

/**
 * 1つのトランザクションで書く。work が投げたら rollBack して投げ直す。commit の結果が分からなければ（返事が来ない・失敗の返事・読めない返事）WriteUnknownError。
 * 表の定義は、トランザクションを始める前に読んでおく（tables）。読む表が分かっていれば、待ち時間が短くなる
 */
export async function inTransaction<T>(screen: RunScreen, tables: readonly string[], work: (w: Writer) => Promise<T>): Promise<T> {
  // 人を先に読み、表の定義は並べて読む（日の登録の 5 表で、続けて待つのが 11 回から 2 回になる）
  await ownerOf(screen);
  await Promise.all(tables.map((t) => tableObject(t, screen)));
  const begun = await transaction('beginTrans', null, screen);
  if (!begun.transId) throw new ShapeError();
  const transId = begun.transId;
  let result: T;
  try {
    result = await work(writer(transId, screen));
  } catch (error) {
    await transaction('rollBack', transId, screen).catch(() => undefined);
    // 書き込みの途中で通信が切れても、rollBack が届けば何も残らない。届かなくても、サーバーは閉じないトランザクションを捨てる
    throw error;
  }
  try {
    await transaction('commit', transId, screen);
  } catch (error) {
    // commit を送ったあとは、返事が来ない（通信）・サーバーの側の失敗・読めない返事のどれでも、書けたかどうかは分からない。
    // ログインが切れていたとき（最初の関門で断られ、何もしていない）だけは、そのまま投げる
    if (error instanceof NetworkError || error instanceof ServerError || error instanceof ShapeError) throw new WriteUnknownError();
    throw error;
  }
  return result;
}

/** 表と列・組織の ID に使える文字（英数字と _ -）だけか */
function isId(text: string): boolean {
  return /^[\w-]+$/.test(text);
}

/**
 * トランザクションの外で 1 回だけ入れる（ページの getTable(...).insert(rows, false)。transId は 0）。
 * 見た記録のように、ほかの書き込みと組にしない物に使う
 */
export async function insertOutside(screen: RunScreen, tblId: string, rows: readonly WriteRow[]): Promise<WriteResult> {
  return writer(0, screen).insert(tblId, rows);
}
