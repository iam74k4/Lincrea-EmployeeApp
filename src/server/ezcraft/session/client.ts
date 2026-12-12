// ログインのセッションで、EZCraft の内部の口（ページが使うのと同じ /procedure/BigData/...）を、アプリから直に呼ぶ。
// WebView は使わない。権限は Web 版と同じ（サーバーがログインの人として扱う）。
//
// 読み取り（getData）の頼み方は、ページ（Db.js と Ajax.js）と同じ:
//   POST /procedure/BigData/getData/   application/x-www-form-urlencoded
//     transId=0                       （トランザクションの外）
//     base64[target]=kei              （サーバーが、どの欄を戻せばよいかを知る）
//     base64[stringify]=false
//     authAccess=00                   （実行画面のしるし。下の RUN_SCREEN_ACCESS）
//     kei=<SQL を pack.ts で包んだもの>
//   ヘッダー: X-CSRF-Token（/main/ の <html _t>）、X-Requested-With: XMLHttpRequest。ログインの cookie を付ける。
//   Referer: その読み取りをするアプリの実行画面（/runapp/<アプリ>/<画面>/）。サーバーは、どの実行画面からの要求かを Referer で見て、
//   ないと 500 を返す（2026-12-08 に実行画面の中で確かめた）。使う人が開ける画面と同じ所を言うだけで、権限はサーバーが決める。
//
// 返事は JSON { status, meta, data }。失敗は status "error" と error.errMsg。meta.hasNext は、サーバーの上限で切られたしるし。
// ログに SQL・データ・合言葉は出さない（開発中だけ、件数と時間を出す）。
import { SERVER_URL } from '../../../core/config';
import { ezcraftCipher, type EzcraftCipher } from '../../../platform/ezcraftCipher';
import { serverFetch, SessionExpiredError, textWithin } from '../../http';
import { forgetCsrf, landedOnLogin, recallCsrf, recallPageSeed, rememberCsrf, type PageSeed } from '../serverRules';
import { pack } from './pack';
import { passphraseFor } from './passphrase';
import type { Sql } from './sql';

/** サーバーが「できない」と返した（SQL の誤り・権限がない など）。detail はサーバーの文（画面にもログにも出さない） */
export class ServerError extends Error {
  constructor(readonly detail = '') {
    super('サーバーで処理できませんでした。しばらくしてから再度お試しください。');
  }
}

/** 返事が思った形でなかった（サーバーの作りが変わった など） */
export class ShapeError extends Error {
  constructor() {
    super('サーバーの応答を処理できませんでした。アプリを最新版に更新してから、再度お試しください。');
  }
}

/** この端末のアプリに、暗号の部品が入っていない（Expo Go・部品を入れる前の開発ビルド） */
export class CipherUnavailableError extends Error {
  constructor() {
    super('このアプリでは、サーバーから直に読み込めません。アプリを新しくしてください。');
  }
}

/**
 * サーバーの件数の上限で切られた（全部は読めていない）。ページも「一度に取得できるデータは最大で…件までです。」と知らせる。
 * 一部だけで数えたり書いたりしないよう、止める（一覧や検索のように一部でよい読み取りは allowPartial で通す）
 */
export class TooManyRowsError extends Error {
  constructor() {
    super('一度に読める件数を超えたため、読み込めませんでした。管理者に問い合わせてください。');
  }
}

export type Row = Record<string, unknown>;

export type GetDataResult = {
  rows: Row[];
  /** サーバーの上限で切られた（全部は読めていない） */
  truncated: boolean;
};

type Page = { csrf: string; seed: PageSeed; fresh: boolean };

/** 読み取りをする実行画面（アプリと画面の ID）。src/server/ezcraft/screens.ts に置く */
export type RunScreen = { readonly app: string; readonly form: string };

/**
 * 実行画面（/runapp/）のページが、内部の口に必ず付ける authAccess。人や画面で変わる値ではなく、EZCraft の決まった定数
 * （/js/view/Runapp.js が FALCON.cmn.constant.AUTH_ACCESS.ALL_ROLE を入れる。/js/cmn/module/constant.js で "00"）。
 * ページと同じに付ける。別の値（開発者の画面のもの）は使わない
 */
const RUN_SCREEN_ACCESS = '00';

/** 内部の口の1回の頼み（送る欄を、包む前の形で持つ） */
type Call = {
  /** /procedure/BigData/<op>/ か /tblCmn/execSql/ */
  path: string;
  method: 'POST' | 'GET';
  /** 包まずに送る欄（順番どおり） */
  plain: readonly (readonly [string, string])[];
  /** 包んで送る欄（ページの base64[target]）。GET にはない */
  sealed?: { readonly name: string; readonly text: string };
  /** 返事が JSON でなくてもよい（メールの口。成功なら中身は見ない） */
  anyBody?: boolean;
};

/**
 * SQL を一つ、実行画面 screen の読み取りとして読む。ログインが切れていたら SessionExpiredError。
 * サーバーの上限で切られたら TooManyRowsError（allowPartial なら、切られた分だけ返す。truncated で分かる）
 */
export async function getData(query: Sql, options: { screen: RunScreen; signal?: AbortSignal; transId?: number; allowPartial?: boolean }): Promise<GetDataResult> {
  const at = Date.now();
  const json = await call(
    {
      path: '/procedure/BigData/getData/',
      method: 'POST',
      plain: [
        ['transId', String(options.transId ?? 0)],
        ['base64[target]', 'kei'],
        ['base64[stringify]', 'false'],
        ['authAccess', RUN_SCREEN_ACCESS],
      ],
      sealed: { name: 'kei', text: query.text },
    },
    options.screen,
    options.signal,
  );
  const result = rowsOf(json);
  if (__DEV__) console.log(`[内部の口] 読み取り ${result.rows.length}件${result.truncated ? '（上限で切られた）' : ''} ${((Date.now() - at) / 1000).toFixed(2)}秒`);
  if (result.truncated && !options.allowPartial) throw new TooManyRowsError();
  return result;
}

/**
 * ページの Db が表の定義を読むときと同じ口（/tblCmn/execSql/）で、SQL を送る。返事は包みのない JSON（行の配列か物）。
 * 表の定義（ez_table・ez_column）と「ログインした人」（select #ezc_user_info）を読むためだけに使う（session/write.ts）
 */
export async function execSql(query: Sql, options: { screen: RunScreen; signal?: AbortSignal; transId?: number }): Promise<unknown> {
  return call(
    {
      path: '/tblCmn/execSql/',
      method: 'POST',
      plain: [
        ['transId', String(options.transId ?? 0)],
        ['base64[target]', 'kei'],
        ['base64[stringify]', 'false'],
        ['authAccess', RUN_SCREEN_ACCESS],
      ],
      sealed: { name: 'kei', text: query.text },
    },
    options.screen,
    options.signal,
  );
}

/** 書き込み・トランザクションの返事（ページの Db の結果と同じ物） */
export type WriteResult = { affectedRows: number; transId: number | null; autoNum: number | null };

/** 書き込みの口（session/write.ts が使う）。plain は包まない欄、sealed は包む欄 */
export async function postWrite(
  op: 'insert' | 'update' | 'upsert' | 'delete',
  plain: readonly (readonly [string, string])[],
  sealed: { readonly name: string; readonly text: string },
  screen: RunScreen,
): Promise<WriteResult> {
  const json = await call(
    {
      path: `/procedure/BigData/${op}/`,
      method: 'POST',
      plain: [...plain, ['base64[target]', sealed.name], ['base64[stringify]', 'false'], ['authAccess', RUN_SCREEN_ACCESS]],
      sealed,
    },
    screen,
  );
  return writeResultOf(json);
}

/** トランザクションの口（GET。beginTrans・commit・rollBack） */
export async function transaction(op: 'beginTrans' | 'commit' | 'rollBack', transId: number | null, screen: RunScreen): Promise<WriteResult> {
  const plain: [string, string][] = transId === null ? [] : [['transId', String(transId)]];
  plain.push(['authAccess', RUN_SCREEN_ACCESS]);
  const json = await call({ path: `/procedure/BigData/${op}/`, method: 'GET', plain }, screen);
  return writeResultOf(json);
}

/**
 * ページの Req.getUrlData と同じ口（/procedure/req/getData）で、EZCraft のサーバーにほかの URL を読んでもらい、HTTP の状態を返す。
 * 本文は内部の口と同じく包む（URL に入る値も包んだ中に入る）。URL はログに出さない
 */
export async function getUrlStatus(request: { method: 'GET'; url: string }, screen: RunScreen, signal?: AbortSignal): Promise<number> {
  const json = await call(
    {
      path: '/procedure/req/getData',
      method: 'POST',
      plain: [
        ['base64[target]', 'data'],
        ['base64[stringify]', 'false'],
        ['base64[rename]', 'false'],
      ],
      sealed: { name: 'data', text: JSON.stringify(request) },
    },
    screen,
    signal,
  );
  if (!isObject(json) || !isObject(json.result)) throw new ShapeError();
  const status = Number(json.result.statusCode);
  if (!Number.isFinite(status)) throw new ShapeError();
  return status;
}

/** 知らせのメール（ページの Mail と同じ口 /runapp/sendMail。宛先・件名・本文。送り元はサーバーの決まり） */
export type Mail = { to: readonly string[]; cc: readonly string[]; subject: string; text: string };

/**
 * メールを送る（ページの TccMail.send と同じ形: data に {to, subject, from, cc, bcc, text, attachments} の JSON を包んで送る）。
 * 宛先が空なら送らない（ページも送らない）
 */
export async function sendMail(mail: Mail, screen: RunScreen): Promise<void> {
  if (mail.to.length === 0 && mail.cc.length === 0) return;
  const data = JSON.stringify({ to: mail.to, subject: mail.subject, from: '', cc: mail.cc, bcc: [], text: mail.text, attachments: [] });
  await call(
    {
      path: '/runapp/sendMail',
      method: 'POST',
      plain: [
        ['base64[target]', 'data'],
        ['base64[stringify]', 'false'],
        ['base64[escape]', 'true'],
        ['base64[rename]', 'false'],
      ],
      sealed: { name: 'data', text: data },
      anyBody: true,
    },
    screen,
  );
}

async function call(request: Call, screen: RunScreen, signal?: AbortSignal): Promise<unknown> {
  const cipher = ezcraftCipher;
  if (!cipher) throw new CipherUnavailableError();

  let page = await currentPage(signal);
  let res = await send(request, screen, page, cipher, signal);
  // 覚えていた合言葉が古い（サーバーがログインし直した など）と、断られる（サーバーは中身を見る前に断るので、書き込みでもやり直してよい）。
  // /main/ を読み直して、一度だけやり直す
  if (res.status === 403 && !page.fresh) {
    forgetCsrf();
    page = await currentPage(signal);
    res = await send(request, screen, page, cipher, signal);
  }
  if (landedOnLogin(res) || res.status === 401) throw new SessionExpiredError();
  if (!res.ok) throw new ServerError(`HTTP ${res.status} ${errorLineOf(await textWithin(res).catch(() => ''))}`.trim());

  let json: unknown;
  try {
    json = JSON.parse(await textWithin(res));
  } catch {
    if (request.anyBody) return null;
    throw new ShapeError();
  }
  if (isObject(json) && json.status === 'error') {
    const error = isObject(json.error) ? json.error : {};
    throw new ServerError(typeof error.errMsg === 'string' ? error.errMsg : '');
  }
  return json;
}

async function send(request: Call, screen: RunScreen, page: Page, cipher: EzcraftCipher, signal?: AbortSignal) {
  const fields: [string, string][] = request.plain.map(([k, v]) => [k, v]);
  if (request.sealed) {
    const passphrase = await passphraseFor(page.seed, cipher);
    fields.push([request.sealed.name, await pack(request.sealed.text, cipher, passphrase)]);
  }
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    'X-CSRF-Token': page.csrf,
    Accept: 'application/json',
    Referer: runScreenUrl(screen),
  };
  if (request.method === 'GET') {
    const query = formBody(fields);
    return serverFetch(`${SERVER_URL}${request.path}${query ? `?${query}` : ''}`, { method: 'GET', credentials: 'include', headers, signal });
  }
  return serverFetch(`${SERVER_URL}${request.path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', ...headers },
    body: formBody(fields),
    signal,
  });
}

/** 実行画面の URL（ページの location と同じ形。ID は英数字と _ だけなので、そのまま入れる） */
export function runScreenUrl(screen: RunScreen): string {
  if (!/^\w+$/.test(screen.app) || !/^\w+$/.test(screen.form)) throw new Error('実行画面の ID が正しくありません');
  return `${SERVER_URL}/runapp/${screen.app}/${screen.form}/`;
}

/** 覚えている合言葉と暗号の種。なければ /main/ を読んで覚える */
async function currentPage(signal?: AbortSignal): Promise<Page> {
  const csrf = recallCsrf();
  const seed = recallPageSeed();
  if (csrf && seed) return { csrf, seed, fresh: false };

  const res = await serverFetch(`${SERVER_URL}/main/`, { credentials: 'include', signal });
  if (landedOnLogin(res) || res.status === 401) throw new SessionExpiredError();
  if (!res.ok) throw new ServerError(`HTTP ${res.status}`);
  rememberCsrf(await textWithin(res));
  const freshCsrf = recallCsrf();
  const freshSeed = recallPageSeed();
  if (!freshCsrf || !freshSeed) throw new ShapeError();
  return { csrf: freshCsrf, seed: freshSeed, fresh: true };
}

/** jQuery の $.param と同じ形（%20 は + にしない。サーバーはどちらも読める） */
function formBody(fields: readonly (readonly [string, string])[]): string {
  return fields.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
}

function rowsOf(json: unknown): GetDataResult {
  if (!isObject(json)) throw new ShapeError();
  const { data, meta } = json;
  if (!Array.isArray(data) || !data.every(isObject)) throw new ShapeError();
  return { rows: data, truncated: isObject(meta) && Boolean(meta.hasNext) };
}

function writeResultOf(json: unknown): WriteResult {
  if (!isObject(json)) throw new ShapeError();
  const meta = isObject(json.meta) ? json.meta : {};
  const affected = Number(meta.affectedRows);
  const trans = Number(meta.transID);
  // insert で採番した値（ページの Db の autoNum）。採番のない表や、ほかの書き込みでは null
  const auto = meta.autoNum === null || meta.autoNum === undefined || meta.autoNum === '' ? NaN : Number(meta.autoNum);
  return {
    affectedRows: Number.isFinite(affected) ? affected : -1,
    transId: Number.isFinite(trans) && trans > 0 ? trans : null,
    autoNum: Number.isFinite(auto) && auto > 0 ? auto : null,
  };
}

/** 失敗の返事の本文から、誤りの 1 行（ページの Ajax.js と同じく「Error:」から行の終わりまで）を取る。なければ空 */
function errorLineOf(text: string): string {
  const at = text.indexOf('Error:');
  if (at < 0) return text.replace(/\s+/g, ' ').trim().slice(0, 120);
  const line = text.slice(at).split(/\\n|\n/)[0];
  return line.slice(0, 200);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
