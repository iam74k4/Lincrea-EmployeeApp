// L-Connec+（金券）の通信（src/server/lconnect/）。
// サインイン（Cognito の認可コード＋PKCE）・トークンの持ち方（更新用のトークンだけ、だれのものかと一緒にキーチェーンへ。本人と確かめてから）・
// API の読み方（ID トークンを付ける。切れていたら一度だけ替える）と、返事をアプリの形にする所を確かめる。
// 通信は試験用の置き換え（返事を順に返す）。中身は作り物。
import { approvalsOf, applyOf, historyOf, lotsOf, meOf, readPage, transferOf } from '../server/lconnect/vouchers';
import { nextOffset } from '../components/ui/useMoreItems';

/** status 0: 待ちきれない（TimeoutError）、-1: 通信が切れた（NetworkError）。bodyLost: 返事の頭のあと、本文の途中で切れた */
type Reply = { status: number; body: string; bodyLost?: boolean };
const mockReplies: Reply[] = [];
const mockCalls: { url: string; init: { method?: string; headers?: Record<string, string>; body?: string; credentials?: string } }[] = [];
const mockKeychain = new Map<string, string>();

jest.mock('../server/http', () => {
  class NetworkError extends Error {}
  class TimeoutError extends NetworkError {}
  return {
    NetworkError,
    TimeoutError,
    serverFetch: jest.fn(async (url: string, init: never) => {
      mockCalls.push({ url, init });
      const r = mockReplies.shift() ?? { status: 500, body: '' };
      if (r.status === 0) throw new TimeoutError('timeout');
      if (r.status === -1) throw new NetworkError('lost');
      return {
        status: r.status,
        ok: r.status >= 200 && r.status < 300,
        text: async () => {
          if (r.bodyLost) throw new NetworkError('lost');
          return r.body;
        },
      };
    }),
    textWithin: (res: { text(): Promise<string> }) => res.text(),
  };
});
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (key: string) => mockKeychain.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockKeychain.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockKeychain.delete(key);
  }),
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  getRandomBytes: (n: number) => new Uint8Array(n).fill(7),
  digestStringAsync: async () => 'ab+/cd==',
  // 領収書の URL の署名（SHA-256）。試験の置き換えの中では、外の import を使えない（jest.mock は先に動く）
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  digest: async (_: string, data: Uint8Array) => Uint8Array.from(require('crypto').createHash('sha256').update(data).digest()).buffer,
}));

/** モジュールの中の控え（メモリ）を毎回まっさらにして読み込む */
function freshClient(): typeof import('../server/lconnect/client') {
  let mod!: typeof import('../server/lconnect/client');
  jest.isolateModules(() => {
    // まっさらな読み込みは require でしかできない（テストの中の import() は使えない）
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../server/lconnect/client');
  });
  return mod;
}

const reply = (status: number, body: unknown = {}) => mockReplies.push({ status, body: typeof body === 'string' ? body : JSON.stringify(body) });
const tokens = (id: string, refresh?: string) => ({ id_token: id, access_token: 'access', expires_in: 3600, token_type: 'Bearer', ...(refresh ? { refresh_token: refresh } : {}) });
const kept = () => JSON.parse(mockKeychain.get('lconnect.account') ?? 'null') as { owner: string; refresh: string } | null;

/** Cognito の画面を開き、戻り先の URL（コードと、開いたときの state）を作る */
async function signInUrl(client: ReturnType<typeof freshClient>, code = 'the-code'): Promise<string> {
  const url = await client.startSignIn();
  const state = client.queryOf(url).state;
  return `https://l-connectus.cloud.lincrea.co.jp/idpcallback?code=${code}&state=${state}`;
}

beforeEach(() => {
  mockReplies.length = 0;
  mockCalls.length = 0;
  mockKeychain.clear();
});

describe('サインインの画面', () => {
  it('Cognito の画面は、Microsoft の IdP・Web 版の戻り先・PKCE（S256）で開く', async () => {
    const client = freshClient();
    const q = client.queryOf(await client.startSignIn());
    expect(q).toMatchObject({
      identity_provider: 'AzureAD-SAML',
      redirect_uri: 'https://l-connectus.cloud.lincrea.co.jp/idpcallback',
      response_type: 'code',
      client_id: '42kusuhric4mjid8577ih8nndj',
      code_challenge: 'ab-_cd',
      code_challenge_method: 'S256',
    });
    expect(q.state).toBeTruthy();
  });

  it('PKCE の合言葉は base64url（RFC 7636 の例）', () => {
    const { base64url } = freshClient();
    const bytes = new Uint8Array([116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121]);
    expect(base64url(bytes)).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  });

  it('会社のメールアドレスは、Microsoft のサインインの入口（SAML の要求を載せた GET）にだけ付ける。パスワードを送る POST の先には付けない', () => {
    const { withEmailHint } = freshClient();
    const entry = 'https://login.microsoftonline.com/tenant/saml2?SAMLRequest=abc&RelayState=x';
    expect(withEmailHint(entry, 'taro@example.com')).toBe(`${entry}&login_hint=taro%40example.com`);
    expect(withEmailHint(`${entry}&login_hint=a%40b.jp`, 'taro@example.com')).toBe(`${entry}&login_hint=a%40b.jp`);
    expect(withEmailHint(entry, '')).toBe(entry);
    expect(withEmailHint('https://login.microsoftonline.com/tenant/login', 'taro@example.com')).toBe('https://login.microsoftonline.com/tenant/login');
    expect(withEmailHint('https://login.microsoftonline.com/kmsi', 'taro@example.com')).toBe('https://login.microsoftonline.com/kmsi');
  });

  it('開いてよいのは Cognito と Microsoft のサインインの画面だけ。戻り先は見分けて止める', () => {
    const { isSignInPage, isSignInFrame, isCallback } = freshClient();
    expect(isSignInPage('https://prd-lincrea-portal-domain.auth.ap-northeast-1.amazoncognito.com/oauth2/authorize?x=1')).toBe(true);
    expect(isSignInPage('https://login.microsoftonline.com/abc/saml2')).toBe(true);
    expect(isSignInPage('http://login.microsoftonline.com/abc/saml2')).toBe(false);
    expect(isSignInPage('https://l-connectus.cloud.lincrea.co.jp/dashboard')).toBe(false);
    expect(isSignInPage('https://example.com/')).toBe(false);
    expect(isSignInFrame('about:blank')).toBe(true);
    expect(isSignInFrame('https://aadcdn.msauth.net/x')).toBe(true);
    expect(isCallback('https://l-connectus.cloud.lincrea.co.jp/idpcallback?code=a&state=b')).toBe(true);
    expect(isCallback('https://l-connectus.cloud.lincrea.co.jp/idpcallbackx')).toBe(false);
  });

  it('% の書き方が崩れた URL でも投げない（WebView の移り先ごとに読む）。読めない名前は飛ばし、読めない値は空', () => {
    const { queryOf, withEmailHint } = freshClient();
    expect(queryOf('https://login.microsoftonline.com/t/saml2?a%ZZ=1&SAMLRequest=abc&b=%E0%A4%A')).toEqual({ SAMLRequest: 'abc', b: '' });
    expect(() => withEmailHint('https://login.microsoftonline.com/t/saml2?%=1&SAMLRequest=abc', 'taro@example.com')).not.toThrow();
  });
});

describe('サインインとトークン', () => {
  it('戻り先のコードをトークンに替える。本人と確かめる（keepSignIn）までは端末に残さない', async () => {
    const client = freshClient();
    const url = await signInUrl(client);
    reply(200, tokens('id-1', 'refresh-1'));
    await client.finishSignIn('taro', url);
    const exchange = mockCalls[0];
    expect(exchange.url).toBe('https://prd-lincrea-portal-domain.auth.ap-northeast-1.amazoncognito.com/oauth2/token');
    expect(client.queryOf(`?${exchange.init.body}`)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', code_verifier: expect.any(String) });
    expect(exchange.init.credentials).toBe('omit');
    expect(kept()).toBeNull();
    await client.keepSignIn();
    expect(kept()).toEqual({ owner: 'taro', refresh: 'refresh-1' });
  });

  it('state が合わない戻り先は受け付けない（ほかのサインインのコード）', async () => {
    const client = freshClient();
    await client.startSignIn();
    await expect(client.finishSignIn('taro', 'https://l-connectus.cloud.lincrea.co.jp/idpcallback?code=x&state=other')).rejects.toThrow('サインインできませんでした');
    expect(mockCalls).toHaveLength(0);
  });

  it('API には ID トークンを付ける。切れていたら（401）一度だけ替えて読み直す', async () => {
    const client = freshClient();
    const url = await signInUrl(client);
    reply(200, tokens('id-1', 'refresh-1'));
    await client.finishSignIn('taro', url);
    reply(401, { message: 'Unauthorized' });
    reply(200, tokens('id-2'));
    reply(200, [{ amounts: 1000, expire: '2027-03-31' }]);
    expect(await client.getJson('/money-ticket/balance')).toEqual([{ amounts: 1000, expire: '2027-03-31' }]);
    const [, first, renew, second] = mockCalls;
    expect(first.init.headers?.Authorization).toBe('id-1');
    expect(client.queryOf(`?${renew.init.body}`)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });
    expect(second.init.headers?.Authorization).toBe('id-2');
    expect(second.init.credentials).toBe('omit');
  });

  it('更新用のトークンが切れていたら、端末から消して「サインインが要る」', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'old' }));
    const client = freshClient();
    await client.bindAccount('taro');
    reply(400, { error: 'invalid_grant' });
    await expect(client.getJson('/users/me')).rejects.toBeInstanceOf(client.LConnectSignInRequiredError);
    expect(kept()).toBeNull();
  });

  it('端末に残っているのが別の人のものなら、読まずに取り消して消す', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'hanako', refresh: 'hanako-refresh' }));
    const client = freshClient();
    expect(await client.signedInOwner()).toBe('hanako');
    reply(200, '');
    await client.bindAccount('taro');
    expect(kept()).toBeNull();
    expect(mockCalls[0].url).toBe('https://prd-lincrea-portal-domain.auth.ap-northeast-1.amazoncognito.com/oauth2/revoke');
    expect(client.queryOf(`?${mockCalls[0].init.body}`)).toMatchObject({ token: 'hanako-refresh' });
    await expect(client.getJson('/users/me')).rejects.toBeInstanceOf(client.LConnectSignInRequiredError);
  });

  it('別の人のものを取り消しても、いま進めているサインイン（開いた画面の state）は消さない（戻ってきたら、そのままトークンに替えられる）', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'hanako', refresh: 'hanako-refresh' }));
    const client = freshClient();
    const url = await signInUrl(client);
    reply(200, '');
    await client.bindAccount('taro');
    expect(kept()).toBeNull();
    reply(200, tokens('id-1', 'taro-refresh'));
    await client.finishSignIn('taro', url);
    expect(mockCalls.map((c) => c.url.replace(/^.*\/oauth2\//, ''))).toEqual(['revoke', 'token']);
    await client.keepSignIn();
    expect(kept()).toEqual({ owner: 'taro', refresh: 'taro-refresh' });
  });

  it('見つからない（404）は null', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'r' }));
    const client = freshClient();
    reply(200, tokens('id-1'));
    reply(404, { message: 'Not Found' });
    expect(await client.getJson('/money-ticket/apply/x')).toBeNull();
  });
});

describe('書き込み', () => {
  async function signedIn() {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'r' }));
    const client = freshClient();
    reply(200, tokens('id-1'));
    return client;
  }

  it('ID トークンを付けて JSON で送る。返事が空なら null', async () => {
    const client = await signedIn();
    reply(200, '');
    expect(await client.sendJson('PUT', '/money-ticket/apply/a1/judgment', { judgment: 'APPROVAL', comment: '' })).toBeNull();
    const sent = mockCalls[1];
    expect(sent.url).toBe('https://f31d4jzwni.execute-api.ap-northeast-1.amazonaws.com/money-ticket/apply/a1/judgment');
    expect(sent.init).toMatchObject({ method: 'PUT', credentials: 'omit', body: '{"judgment":"APPROVAL","comment":""}' });
    expect(sent.init.headers).toMatchObject({ Authorization: 'id-1', 'Content-Type': 'application/json' });
  });

  it('401 は手前で断られたもので、トークンを替えて一度だけ送り直す', async () => {
    const client = await signedIn();
    reply(401, { message: 'Unauthorized' });
    reply(200, tokens('id-2'));
    reply(200, { ok: true });
    expect(await client.sendJson('POST', '/money-ticket/transfer', [])).toEqual({ ok: true });
    expect(mockCalls.filter((c) => c.url.endsWith('/money-ticket/transfer')).map((c) => c.init.headers?.Authorization)).toEqual(['id-1', 'id-2']);
  });

  it('断られたら L-Connec+ の文（日本語のときだけ）。英語の決まりの返事は、アプリの文', async () => {
    const client = await signedIn();
    reply(400, { statusCode: 400, message: '所有金券が不足しています。' });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toMatchObject({ message: '所有金券が不足しています。', status: 400 });
    reply(403, { message: 'Forbidden' });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toMatchObject({ message: 'L-Connec+ で処理できませんでした。しばらくしてから再度お試しください。', status: 403 });
    // サーバーの側の失敗でも、L-Connec+ の文があれば、それを見せる
    reply(500, { message: '承認者が見つかりません。' });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toMatchObject({ message: '承認者が見つかりません。', status: 500 });
  });

  it('サーバーの側の失敗（5xx）で L-Connec+ の文がなければ、途中まで書けたかもしれないので「確かめられなかった」', async () => {
    const client = await signedIn();
    reply(500, { message: 'Internal server error' });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toBeInstanceOf(client.LConnectUnsureError);
    mockReplies.push({ status: 502, body: '<html>Bad Gateway</html>' });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toBeInstanceOf(client.LConnectUnsureError);
    mockReplies.push({ status: 503, body: '', bodyLost: true });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toBeInstanceOf(client.LConnectUnsureError);
  });

  it('受け付けた返事（2xx）の本文が JSON でなくても、書けたことにする（失敗にすると、送り直して二重になる）', async () => {
    const client = await signedIn();
    mockReplies.push({ status: 200, body: 'OK' });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).resolves.toBeNull();
    mockReplies.push({ status: 201, body: '<html></html>' });
    await expect(client.sendJson('POST', '/money-ticket/apply', {})).resolves.toBeNull();
  });

  it('返事を待ちきれなかったら、送り直さずに「確かめられなかった」', async () => {
    const client = await signedIn();
    reply(0);
    await expect(client.sendJson('POST', '/money-ticket/apply', {})).rejects.toBeInstanceOf(client.LConnectUnsureError);
    reply(504, { message: 'Endpoint request timed out' });
    await expect(client.sendJson('POST', '/money-ticket/apply', {})).rejects.toBeInstanceOf(client.LConnectUnsureError);
    expect(mockCalls.filter((c) => c.url.endsWith('/money-ticket/apply'))).toHaveLength(2);
  });

  it('送り始めてから通信が切れたら、届いたかもしれないので「確かめられなかった」（「再度お試し」にしない）', async () => {
    const client = await signedIn();
    reply(-1);
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toBeInstanceOf(client.LConnectUnsureError);
    expect(mockCalls.filter((c) => c.url.endsWith('/money-ticket/transfer'))).toHaveLength(1);
  });

  it('受け付けた返事（2xx）の本文の途中で切れたら、書けたことにする。断られた返事なら、決まりの文', async () => {
    const client = await signedIn();
    mockReplies.push({ status: 200, body: '', bodyLost: true });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).resolves.toBeNull();
    mockReplies.push({ status: 400, body: '', bodyLost: true });
    await expect(client.sendJson('POST', '/money-ticket/transfer', [])).rejects.toMatchObject({ message: 'L-Connec+ で処理できませんでした。しばらくしてから再度お試しください。', status: 400 });
  });

  it('トークンを替えるところで待ちきれなかったときは、まだ何も送っていないので「確かめられなかった」にしない', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'r' }));
    const client = freshClient();
    reply(0);
    const sending = client.sendJson('POST', '/money-ticket/apply', {});
    await expect(sending).rejects.not.toBeInstanceOf(client.LConnectUnsureError);
    expect(mockCalls.filter((c) => c.url.endsWith('/money-ticket/apply'))).toHaveLength(0);
  });
});

describe('領収書の置き場の鍵', () => {
  /** モジュールの中の控えをまっさらにして、置き場（と、その中で使うサインイン）を読み込む */
  function freshReceipts(): typeof import('../server/lconnect/receipts') {
    let mod!: typeof import('../server/lconnect/receipts');
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      mod = require('../server/lconnect/receipts');
    });
    return mod;
  }
  const target = (c: (typeof mockCalls)[number]) => c.init.headers?.['X-Amz-Target'] ?? c.url;
  const credentials = () => ({ Credentials: { AccessKeyId: 'AK', SecretKey: 'SK', SessionToken: 'ST', Expiration: Date.now() / 1000 + 3600 } });

  it('同時に頼まれても、ID プールに頼むのは 1 回。もらった鍵は、切れる前まで使う', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'r' }));
    const receipts = freshReceipts();
    reply(200, tokens('id-1'));
    reply(200, { IdentityId: 'ap-northeast-1:abc' });
    reply(200, credentials());
    const now = Date.now();
    const [a, b, c] = await Promise.all([receipts.awsKeys(now), receipts.awsKeys(now), receipts.awsKeys(now)]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(mockCalls.map(target)).toEqual([
      'https://prd-lincrea-portal-domain.auth.ap-northeast-1.amazoncognito.com/oauth2/token',
      'AWSCognitoIdentityService.GetId',
      'AWSCognitoIdentityService.GetCredentialsForIdentity',
    ]);
    expect(await receipts.awsKeys(now)).toBe(a);
    expect(mockCalls).toHaveLength(3);
  });

  it('領収書を見る URL は、作ってしばらくは同じもの（端末が画像を覚えていれば取り直さない）。鍵を忘れたら作り直す', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'r' }));
    const receipts = freshReceipts();
    jest.useFakeTimers({ now: new Date('2026-12-16T03:00:00Z') });
    try {
      reply(200, tokens('id-1'));
      reply(200, { IdentityId: 'ap-northeast-1:abc' });
      reply(200, credentials());
      const first = await receipts.receiptUrl('abcdefgh12345678.jpg');
      expect(first).toContain('/public/abcdefgh12345678.jpg?');
      jest.setSystemTime(new Date('2026-12-16T03:09:00Z'));
      expect(await receipts.receiptUrl('abcdefgh12345678.jpg')).toBe(first);
      // 10 分を過ぎたら作り直す（署名の時刻が変わる）
      jest.setSystemTime(new Date('2026-12-16T03:11:00Z'));
      const second = await receipts.receiptUrl('abcdefgh12345678.jpg');
      expect(second).not.toBe(first);
      receipts.forgetAwsKeys();
      reply(200, { IdentityId: 'ap-northeast-1:def' });
      reply(200, credentials());
      jest.setSystemTime(new Date('2026-12-16T03:12:00Z'));
      expect(await receipts.receiptUrl('abcdefgh12345678.jpg')).not.toBe(second);
    } finally {
      jest.useRealTimers();
    }
  });

  it('もらっている途中で忘れたら（サインインし直した・ログアウトした）、その鍵は覚えない', async () => {
    mockKeychain.set('lconnect.account', JSON.stringify({ owner: 'taro', refresh: 'r' }));
    const receipts = freshReceipts();
    reply(200, tokens('id-1'));
    reply(200, { IdentityId: 'ap-northeast-1:abc' });
    reply(200, credentials());
    const asked = receipts.awsKeys(Date.now());
    receipts.forgetAwsKeys();
    await asked;
    reply(200, { IdentityId: 'ap-northeast-1:def' });
    reply(200, credentials());
    await receipts.awsKeys(Date.now());
    expect(mockCalls.map(target).filter((t) => t === 'AWSCognitoIdentityService.GetId')).toHaveLength(2);
  });
});

describe('返事をアプリの形にする', () => {
  it('自分（社員番号がなければ作りが変わった）', () => {
    expect(meOf({ bs: '012345', name: '見本 太郎', dept: '見本部', email: 'taro@example.com' })).toEqual({
      person: { id: '012345', name: '見本 太郎', dept: '見本部' },
      email: 'taro@example.com',
      deptCode: '',
      position: '',
      bankAccounts: ['給与口座'],
      defaultBankAccount: '給与口座',
    });
    // その他口座が使える人（available_bank_account が "1"）は、初めに選ぶ口座も L-Connec+ のまま
    expect(meOf({ bs: '012345', dept_code: '0100', position: '1020', available_bank_account: '1', default_bank_account: '1' })).toMatchObject({
      deptCode: '0100',
      position: '1020',
      bankAccounts: ['給与口座', 'その他口座'],
      defaultBankAccount: 'その他口座',
    });
    // 使えない口座が既定になっていたら、給与口座
    expect(meOf({ bs: '012345', available_bank_account: '0', default_bank_account: '1' }).defaultBankAccount).toBe('給与口座');
    expect(() => meOf({ name: '見本 太郎' })).toThrow();
  });

  it('所有金券は期限の近い順。0 円の束は出さない', () => {
    expect(
      lotsOf([
        { amounts: 8000, expire: '2027-03-31' },
        { amounts: 0, expire: '2027-01-31' },
        { amounts: 4500, expire: '2026-12-31' },
      ]),
    ).toEqual([
      { expire: '2026-12-31', amount: 4500 },
      { expire: '2027-03-31', amount: 8000 },
    ]);
  });

  it('履歴: 種別は L-Connec+ の type。インポートは詳細なし。知らない種別は出さない', () => {
    const h = historyOf([
      { id: 't1', type: '受け取り', display_type: '受け渡し', amounts: 3000, contents: '見本 花子から金券受け取り', created_at: '2026-12-10 10:42:31', status: '' },
      { id: 'a1', type: '金券精算申請', amounts: 5000, contents: '飲食・差入', created_at: '2026-12-09 18:20:00', status: '最終承認待ち' },
      { id: 'i1', type: 'インポート', amounts: 20000, contents: '金券インポート', created_at: '2026-12-01 09:00:00', status: '' },
      { id: 'x1', type: 'なにか', amounts: 1, contents: '', created_at: '2026-12-01 09:00:00' },
    ]);
    expect(h.map((x) => [x.kind, x.detailId, x.status, x.at])).toEqual([
      ['receive', 't1', null, '2026-12-10 10:42'],
      ['apply', 'a1', '最終承認待ち', '2026-12-09 18:20'],
      ['import', null, null, '2026-12-01 09:00'],
    ]);
  });

  it('履歴・承認の行は、続きを読む位置（L-Connec+ の一覧での、その行の次。出さない行も数える）を持つ', () => {
    const rows = [
      { id: 't1', type: '受け取り', amounts: 1, created_at: '2026-12-10 10:00:00' },
      { id: 'x1', type: 'なにか', amounts: 1, created_at: '2026-12-09 10:00:00' },
      { id: 't2', type: '受け渡し', amounts: 1, created_at: '2026-12-08 10:00:00' },
      { id: 'x2', type: 'なにか', amounts: 1, created_at: '2026-12-07 10:00:00' },
    ];
    expect(historyOf(rows).map((h) => h.next)).toEqual([1, 3]);
    expect(historyOf(rows, 20).map((h) => h.next)).toEqual([21, 23]);
    expect(approvalsOf([{ apply_id: '' }, { apply_id: 'a1' }], 10).map((a) => a.next)).toEqual([12]);
    // 画面は、出している行のいちばん先の位置から続きを読む（出している件数 2 からではない）。位置のない行（デモ）は件数
    expect(nextOffset(historyOf(rows))).toBe(3);
    expect(nextOffset([{}, {}, {}])).toBe(3);
    expect(nextOffset([])).toBe(0);
  });

  it('続きの 1 回ぶんに出せる行が 1 つもなければ、その先を続けて読む（0 件を返して「もう続きはない」にしない）。L-Connec+ が 0 件を返したら終わり', async () => {
    const unknown = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `x${i}`, type: 'なにか' }));
    const pages = new Map<number, unknown>([
      [20, unknown(20)],
      [40, unknown(5)],
      [45, [{ id: 't9', type: '受け取り', amounts: 1, created_at: '2026-12-01 10:00:00' }]],
    ]);
    const asked: number[] = [];
    const read = async (at: number) => (asked.push(at), pages.get(at) ?? []);
    expect((await readPage(20, read, historyOf)).map((h) => [h.detailId, h.next])).toEqual([['t9', 46]]);
    expect(asked).toEqual([20, 40, 45]);
    expect(await readPage(46, read, historyOf)).toEqual([]);
    // 出せる行のない回が続いても、読み続けない
    const endless: number[] = [];
    expect(await readPage(0, async (at) => (endless.push(at), unknown(20)), historyOf)).toEqual([]);
    expect(endless).toHaveLength(6);
  });

  it('申請: 判定者のうち配分者は被配分者、ほかは承認の段。自分が判定する番は Web 版と同じく自分の「未判定」', () => {
    const raw = {
      apply_id: 'a1',
      display_apply_id: 'K-12345-00000001',
      apply_status: '第１承認待ち',
      applicant_bs: '000001',
      applicant_name: '見本 花子',
      applicant_dept: '見本部',
      apply_category: '一般',
      apply_usage_classification: '飲食・差入',
      apply_usage_classification_detail: '見本の店',
      use_date: '2026-12-11',
      use_date_reason: '',
      people_number: '6〜10',
      distributor_number_reason: '',
      online: 'リアル',
      comment: '',
      amounts: 6000,
      receipt_total_amounts: 6400,
      receipt_images: 'k1.jpg,k2.pdf',
      payment_at: '',
      created_at: '2026-12-11 18:05:10',
      authorizer: [
        { approval_type: '配分者', authorizer_bs: '000001', name: '見本 花子', dept: '見本部', amounts: 4000, judgment: '承認' },
        { approval_type: '配分者', authorizer_bs: '000002', name: '見本 次郎', dept: '見本部', amounts: 2000, judgment: '承認' },
        { approval_type: '第１承認', authorizer_bs: '000009', name: '見本 上司', dept: '見本部', judgment: '未判定', judgmented_at: null, comment: '' },
        { approval_type: '最終承認', authorizer_bs: '000010', name: '見本 部長', dept: '見本本部', judgment: '未判定' },
      ],
    };
    const a = applyOf(raw, '000009');
    expect(a).toMatchObject({ id: 'a1', mine: false, myTurn: true, people: '6〜10', online: false, paymentDate: null, createdAt: '2026-12-11 18:05' });
    expect(a.receipts).toEqual([
      { kind: 'file', id: 'k1.jpg', pdf: false, local: null },
      { kind: 'file', id: 'k2.pdf', pdf: true, local: null },
    ]);
    expect(a.distributions.map((d) => [d.person.name, d.amount, d.judgment])).toEqual([
      ['見本 花子', 4000, '承認'],
      ['見本 次郎', 2000, '承認'],
    ]);
    expect(a.steps.map((s) => [s.label, s.judgment, s.at])).toEqual([
      ['第１承認', '未判定', null],
      ['最終承認', '未判定', null],
    ]);
    expect(applyOf(raw, '000001')).toMatchObject({ mine: true, myTurn: false, myStep: null, myShare: null });
    // 判定する段と、自分への配分（被配分者のときだけ）
    expect(a).toMatchObject({ myStep: '第１承認', myShare: null });
    expect(applyOf(raw, '000002')).toMatchObject({ mine: false, myTurn: false, myStep: null, myShare: 2000 });
    const confirming = { ...raw, authorizer: raw.authorizer.map((r) => (r.authorizer_bs === '000002' ? { ...r, judgment: '未判定' } : r)) };
    expect(applyOf(confirming, '000002')).toMatchObject({ myTurn: true, myStep: '配分者', myShare: 2000 });
    expect(applyOf({ ...raw, people_number: '', online: '' }, '').people).toBe('');
    expect(applyOf({ ...raw, online: '' }, '').online).toBeNull();
  });

  it('受け渡しと、判定する申請の一覧', () => {
    expect(transferOf({ transfer_id: 't1', amounts: 3000, from_name: '見本 花子', from_dept: '見本部', to_name: '見本 太郎', to_dept: '見本部', expire: '2027-03-31', created_at: '2026-12-10 10:42:31', purpose: 'ありがとう' }, 'receive')).toMatchObject({
      id: 't1',
      direction: 'receive',
      amount: 3000,
      from: { name: '見本 花子' },
      message: 'ありがとう',
      at: '2026-12-10 10:42',
    });
    expect(
      approvalsOf([{ apply_id: 'a1', display_apply_id: 'K-1', name: '見本 花子', applicant_department_name: '見本部', apply_category: '一般', apply_usage_classification: 'ゴルフ', amounts: 10000, apply_status: '第１承認待ち', created_at: '2026-12-11 18:05:10' }]),
    ).toEqual([{ id: 'a1', applyNo: 'K-1', applicant: { id: '', name: '見本 花子', dept: '見本部' }, createdAt: '2026-12-11 18:05', category: '一般', usage: 'ゴルフ', amount: 10000, status: '第１承認待ち', next: 1 }]);
  });
});
