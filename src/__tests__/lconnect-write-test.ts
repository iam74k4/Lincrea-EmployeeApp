// L-Connec+（金券）の書き込み（src/server/lconnect/vouchers.ts の本文・src/server/lconnect/receipts.ts の署名）。
// 本文は Web 版の JS と同じ形・同じ値か、署名は AWS の説明の例（examplebucket）と同じ値になるかを確かめる。中身は作り物。
import type { ApplyDraft } from '../models/vouchers';
import { authorizationOf, hmac, presignedUrl, receiptNameOf, uriEncode } from '../server/lconnect/receipts';
import { applyBodyOf, approverFloorOf, lotsOf, membersOf, routeOf, transferBodyOf } from '../server/lconnect/vouchers';

jest.mock('../server/http', () => ({ serverFetch: jest.fn(), textWithin: jest.fn() }));
jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  // 試験の置き換えの中では、外の import を使えない（jest.mock は先に動く）
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  digest: async (_: string, data: Uint8Array) => Uint8Array.from(require('crypto').createHash('sha256').update(data).digest()).buffer,
  getRandomBytes: (n: number) => new Uint8Array(n).fill(7),
}));

// AWS の説明の例の鍵（docs.aws.amazon.com の「Signature Version 4」の S3 の例。本物の鍵ではない）
const EXAMPLE = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', expiresAt: 0 };
const AT = new Date('2013-05-24T00:00:00Z');
const PLACE = { host: 'examplebucket.s3.amazonaws.com', region: 'us-east-1' };
const enc = (t: string) => new TextEncoder().encode(t);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('S3 の署名（SigV4）', () => {
  it('HMAC-SHA256 は RFC 4231 の例と同じ', async () => {
    expect(hex(await hmac(new Uint8Array(20).fill(0x0b), enc('Hi There')))).toBe('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
    // 64 バイトより長い鍵は、先に SHA-256 にする
    expect(hex(await hmac(new Uint8Array(131).fill(0xaa), enc('Test Using Larger Than Block-Size Key - Hash Key First')))).toBe(
      '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54',
    );
  });

  it('見出しの署名: AWS の例（GET Object）と同じ', async () => {
    const auth = await authorizationOf(
      EXAMPLE,
      'GET',
      '/test.txt',
      { host: PLACE.host, range: 'bytes=0-9', 'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'x-amz-date': '20130524T000000Z' },
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      AT,
      'us-east-1',
    );
    expect(auth).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('見出しの署名: AWS の例（PUT Object。パスの $ は %24）と同じ', async () => {
    const hash = '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072';
    const auth = await authorizationOf(
      EXAMPLE,
      'PUT',
      `/${uriEncode('test$file.text')}`,
      { date: 'Fri, 24 May 2013 00:00:00 GMT', host: PLACE.host, 'x-amz-content-sha256': hash, 'x-amz-date': '20130524T000000Z', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
      hash,
      AT,
      'us-east-1',
    );
    expect(auth).toMatch(/Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd$/);
  });

  it('URL の署名: AWS の例（test.txt を 1 日）と同じ', async () => {
    const url = await presignedUrl(EXAMPLE, '/test.txt', AT, 86400, PLACE);
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('一時的な鍵のトークンは URL にも載せる（署名の中に入る）', async () => {
    const url = await presignedUrl({ ...EXAMPLE, sessionToken: 'tok/en+=' }, '/public/a.jpg', AT, 900, PLACE);
    expect(url).toContain('X-Amz-Security-Token=tok%2Fen%2B%3D');
    expect(url).not.toContain('aeeed9bb');
  });

  it('置き場の名前は Web 版と同じく英数字 16 字＋拡張子', () => {
    const name = receiptNameOf(new Uint8Array(16).map((_, i) => i * 17), 'image/jpeg');
    expect(name).toMatch(/^[A-Za-z0-9]{16}\.jpg$/);
    expect(receiptNameOf(new Uint8Array(16), 'image/png')).toBe('aaaaaaaaaaaaaaaa.png');
    expect(receiptNameOf(new Uint8Array(16), 'application/pdf')).toMatch(/\.pdf$/);
  });
});

const me = { id: '000001', name: '見本 太郎', dept: '見本部' };
const hanako = { id: '000002', name: '見本 花子', dept: '見本課' };
const jiro = { id: '000003', name: '見本 次郎', dept: '見本課' };
const boss = { id: '000009', name: '見本 部長', dept: '見本部' };

describe('金券をわたす本文（Web 版と同じ）', () => {
  it('相手ごと・有効期限ごとに 1 件。0 円の組は送らない。期限は読んだ字のまま', () => {
    const lots = lotsOf([
      { expire: '2027-03-31 23:59:59', amounts: 5000 },
      { expire: '2026-12-31', amounts: 3000 },
    ]);
    expect(lots.map((l) => l.expire)).toEqual(['2026-12-31', '2027-03-31']);
    const body = transferBodyOf(
      {
        recipients: [
          { person: hanako, amounts: [1000, 0] },
          { person: jiro, amounts: [500, 2000] },
        ],
        message: 'おつかれさま',
      },
      lots,
    );
    expect(body).toEqual([
      { bs: '000002', amounts: 1000, expire: '2026-12-31', purpose: 'おつかれさま' },
      { bs: '000003', amounts: 500, expire: '2026-12-31', purpose: 'おつかれさま' },
      { bs: '000003', amounts: 2000, expire: '2027-03-31 23:59:59', purpose: 'おつかれさま' },
    ]);
  });
});

describe('承認の経路・社員の一覧', () => {
  it('経路の 1 行目は第１承認者、ほかは最終承認者（Web 版と同じ）', () => {
    expect(
      routeOf([
        { rowNo: 1, authorizer_bs: '000009', name: '見本 部長', dept: '見本部', email: 'x', route: '第１承認' },
        { rowNo: 2, authorizer_bs: '000010', name: '見本 本部長', dept: '見本本部', email: 'y', route: '' },
        { rowNo: 3, name: '社員番号なし' },
      ]),
    ).toEqual([
      { role: 'first', person: { id: '000009', name: '見本 部長', dept: '見本部' }, route: '第１承認' },
      { role: 'final', person: { id: '000010', name: '見本 本部長', dept: '見本本部' }, route: '最終承認' },
    ]);
  });

  it('社員の一覧: 社員番号・名前・部署・部門コード・職位（メールアドレスは、一覧になければ空）。社員番号のない行は読まない', () => {
    const list = membersOf([
      { bs: '000002', name: '見本 花子', dept: '見本課', dept_code: '0100', position: '1010' },
      { bs: '000003', name: '見本 次郎', dept: '見本課', email: 'j@example.com', dept_code: '0100', position: '1000' },
      { name: '番号なし' },
    ]);
    expect(list).toEqual([
      { person: hanako, email: '', deptCode: '0100', position: '1010' },
      { person: { id: '000003', name: '見本 次郎', dept: '見本課' }, email: 'j@example.com', deptCode: '0100', position: '1000' },
    ]);
  });

  it('承認者に選べる職位の下限（Web 版と同じ: 1011 以下か分からなければ 1010、より上なら 1020）', () => {
    expect(approverFloorOf('')).toBe('1010');
    expect(approverFloorOf('1000')).toBe('1010');
    expect(approverFloorOf('1011')).toBe('1010');
    expect(approverFloorOf('1020')).toBe('1020');
  });
});

describe('申請の本文（Web 版と同じ形・同じ値）', () => {
  const draft = (patch: Partial<ApplyDraft> = {}): ApplyDraft => ({
    category: '一般',
    amount: 6000,
    bankAccount: '給与口座',
    usage: '飲食・差入',
    summary: ' 見本の店 ',
    useDate: '2026-12-12',
    useDateReason: '取引先の都合',
    people: '6〜10',
    soloReason: 'いらない',
    online: true,
    note: '',
    receiptTotal: 6600,
    receipts: [
      { kind: 'file', id: 'AbCd0123456789xy.jpg', pdf: false, local: 'file:///x.jpg' },
      { kind: 'sample', id: 's1', store: '', date: '', amount: 0, note: '' },
    ],
    distributions: [{ person: hanako, amount: 2000 }],
    approvers: [
      { role: 'first', person: boss, route: '第１承認' },
      { role: 'final', person: { id: '000010', name: '見本 本部長', dept: '見本本部' }, route: '最終承認' },
    ],
    ...patch,
  });
  const people = {
    me: { person: me, email: 'me@example.com', deptCode: '0100' },
    others: [{ person: hanako, email: 'h@example.com', deptCode: '0200' }],
    approverEmails: ['boss@example.com', 'top@example.com'],
  };

  it('一般: 本人が先頭（本人の分は 金券使用額 − 配分合計額）。pno は部門コード。理由は要るものだけ', () => {
    const body = applyBodyOf(draft(), people, { dateReason: true, soloReason: false, online: true });
    expect(body).toEqual({
      approvalStatus: '',
      displayApplyId: '',
      applyId: '',
      applyCategory: '1',
      useAmounts: 6000,
      applyUsageClassification: '11',
      applyUsageClassificationDetail: '見本の店',
      peopleNumber: '2',
      online: '2',
      useDate: '2026-12-12',
      useDateReason: '取引先の都合',
      comment: '',
      receiptTotalAmounts: 6600,
      receiptImages: ['AbCd0123456789xy.jpg'],
      distributorNumberReason: '',
      distributor: [
        { authorizer_bs: '000001', name: '見本 太郎', dept: '見本部', email: 'me@example.com', amounts: 4000, pno: '0100', pnoReadOnly: false, amountsReadOnly: false, textType: 'text' },
        { authorizer_bs: '000002', name: '見本 花子', dept: '見本課', email: 'h@example.com', amounts: 2000, pno: '0200', pnoReadOnly: false, amountsReadOnly: false, textType: 'text' },
      ],
      superior: [
        { approvalType: '2', route: '第１承認', authorizer_bs: '000009', name: '見本 部長', dept: '見本部', email: 'boss@example.com' },
        { approvalType: '3', route: '最終承認', authorizer_bs: '000010', name: '見本 本部長', dept: '見本本部', email: 'top@example.com' },
      ],
      bankAccount: '0',
    });
  });

  it('メールアドレスの分からない被配分者・承認者は、email の項目ごと入れない（Web 版は undefined を送り、JSON で消える）。本人は空でも入れる', () => {
    const unknown = {
      me: { person: me, email: '', deptCode: '0100' },
      others: [{ person: hanako, email: undefined, deptCode: '0200' }],
      approverEmails: [undefined, undefined],
    };
    const body = applyBodyOf(draft(), unknown, { dateReason: true, soloReason: false, online: true });
    expect(body.distributor[0]).toMatchObject({ authorizer_bs: '000001', email: '' });
    expect('email' in body.distributor[1]).toBe(false);
    expect(body.superior.some((a) => 'email' in a)).toBe(false);
    expect(JSON.parse(JSON.stringify(body)).superior[0]).toEqual({ approvalType: '2', route: '第１承認', authorizer_bs: '000009', name: '見本 部長', dept: '見本部' });
  });

  it('本人の分が 0 円なら、本人は入れない。１人精算の理由は要るときだけ', () => {
    const body = applyBodyOf(draft({ distributions: [{ person: hanako, amount: 6000 }] }), people, { dateReason: false, soloReason: true, online: true });
    expect(body.distributor.map((d) => d.authorizer_bs)).toEqual(['000002']);
    expect(body.useDateReason).toBe('');
    expect(body.distributorNumberReason).toBe('いらない');
  });

  it('物品購入は人数が空。リアル/オンラインを聞かないときは "1"（リアル）', () => {
    const body = applyBodyOf(draft({ usage: '物品購入' }), people, { dateReason: false, soloReason: false, online: false });
    expect(body).toMatchObject({ applyUsageClassification: '12', peopleNumber: '', online: '1' });
  });

  it('社内交際費: 人数は "1"、pno は "90"（変えられない）。その他口座は "1"', () => {
    const body = applyBodyOf(draft({ category: '社内交際費', usage: 'LMO', people: '', bankAccount: 'その他口座' }), people, { dateReason: false, soloReason: false, online: true });
    expect(body).toMatchObject({ applyCategory: '2', applyUsageClassification: '22', peopleNumber: '1', online: '2', bankAccount: '1' });
    expect(body.distributor.every((d) => d.pno === '90' && d.pnoReadOnly)).toBe(true);
  });

  it('知らない利用区分・金額がないときは送らない', () => {
    expect(() => applyBodyOf(draft({ usage: '見本' }), people, { dateReason: false, soloReason: false, online: false })).toThrow();
    expect(() => applyBodyOf(draft({ amount: null }), people, { dateReason: false, soloReason: false, online: false })).toThrow();
  });
});
