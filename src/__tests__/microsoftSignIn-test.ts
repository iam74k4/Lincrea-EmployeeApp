// 会社の Microsoft のサインインの画面を見分ける（src/server/microsoftSignIn.ts）。CoCoToru と L-Connec+ のサインインの WebView が、
// 開いてよい画面・読んでよい枠（iframe）を決めるのに使う。URL の見えないシートで開くので、似せたホスト・http・崩れた URL を
// 通さないことと、どんな字を渡されても投げないこと（WebView の移り先ごとに呼ばれる）を確かめる。
import { hostOf, isMicrosoftSignInFrame, isMicrosoftSignInPage, withLoginHint } from '../server/microsoftSignIn';

/** URL として読めない・崩れた字（WebView や返事のヘッダーから来うる） */
const BROKEN = [
  '',
  ' ',
  'login.microsoftonline.com',
  '//login.microsoftonline.com/',
  'https://',
  'https:///',
  'https://[::1',
  'https://exa mple.com/',
  'https://%zz/',
  'http://[',
  '%E0%A4%A',
  '\u0000',
  'javascript:alert(1)',
  'data:text/html,<p>x</p>',
  'about:blank#x',
  'blob:https://login.microsoftonline.com/1234',
];

describe('URL のホスト（hostOf）', () => {
  test('ホストを返す（小文字にそろえる。https の決まりのポートは落とす）', () => {
    expect(hostOf('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1#y')).toBe('login.microsoftonline.com');
    expect(hostOf('https://LOGIN.MicrosoftOnline.com/')).toBe('login.microsoftonline.com');
    expect(hostOf('https://login.microsoftonline.com:443/')).toBe('login.microsoftonline.com');
    expect(hostOf('https://example.com:8443/')).toBe('example.com:8443');
  });

  test('@ の前（ユーザー名のふり）はホストではない', () => {
    expect(hostOf('https://login.microsoftonline.com@example.com/')).toBe('example.com');
    expect(hostOf('https://login.microsoftonline.com:x@example.com/')).toBe('example.com');
  });

  test('読めなければ空（投げない）', () => {
    for (const url of ['', ' ', 'login.microsoftonline.com', '//login.microsoftonline.com/', 'https://', 'https://[::1', 'https://exa mple.com/', '%E0%A4%A']) {
      expect(hostOf(url)).toBe('');
    }
  });
});

describe('Microsoft のサインインの画面か（isMicrosoftSignInPage）', () => {
  test('Entra ID・シームレス SSO・Microsoft アカウント・多要素認証の登録・パスワードのリセットの画面は開く', () => {
    for (const url of [
      'https://login.microsoftonline.com/tenant-id/saml2?SAMLRequest=abc',
      'https://login.microsoftonline.com',
      'https://login.microsoft.com/common/login',
      'https://login.windows.net/common/',
      'https://device.login.microsoftonline.com/',
      'https://autologon.microsoftazuread-sso.com/example.com/winauth/sso',
      'https://login.live.com/login.srf',
      'https://account.live.com/',
      'https://mysignins.microsoft.com/register',
      'https://passwordreset.microsoftonline.com/',
      'https://account.activedirectory.windowsazure.com/',
      'https://LOGIN.microsoftonline.com/common/',
    ]) {
      expect([url, isMicrosoftSignInPage(url)]).toEqual([url, true]);
    }
  });

  test('https でなければ開かない', () => {
    expect(isMicrosoftSignInPage('http://login.microsoftonline.com/common/')).toBe(false);
    expect(isMicrosoftSignInPage('ftp://login.microsoftonline.com/')).toBe(false);
    expect(isMicrosoftSignInPage('HTTP://login.microsoftonline.com/')).toBe(false);
  });

  test('Microsoft のほかの画面（サインインでない）は開かない（microsoft.com・live.com の全体は入れない）', () => {
    for (const url of [
      'https://www.microsoft.com/',
      'https://microsoft.com/',
      'https://support.microsoft.com/ja-jp',
      'https://outlook.live.com/mail/',
      'https://live.com/',
      'https://microsoftonline.com/',
      'https://portal.azure.com/',
      'https://aadcdn.msauth.net/shared/1.0/content/js/x.js', // 枠・部品の置き場は、画面としては開かない
    ]) {
      expect([url, isMicrosoftSignInPage(url)]).toEqual([url, false]);
    }
  });

  test('似せたホストは開かない（前後に足す・@ でユーザー名のふり・パスや ? に書く・ポートを変える・末尾の点）', () => {
    for (const url of [
      'https://login.microsoftonline.com.example.com/',
      'https://xlogin.microsoftonline.com/',
      'https://evil-login.microsoftonline.com/',
      'https://a.login.microsoftonline.com/',
      'https://login.microsoftonline.com@example.com/',
      'https://login.microsoftonline.com:pw@example.com/',
      'https://example.com/login.microsoftonline.com/',
      'https://example.com/?next=https://login.microsoftonline.com/',
      'https://example.com/#https://login.microsoftonline.com/',
      'https://example.com\\@login.microsoftonline.com/',
      'https://login.microsoftonline.com:8443/',
      'https://login.microsoftonline.com./',
      'https://login.microsoftonline.co/',
      'https://login.microsoftonline.com%2eexample.com/',
    ]) {
      expect([url, isMicrosoftSignInPage(url)]).toEqual([url, false]);
    }
  });

  test('崩れた URL・https でない字は、投げずに「開かない」', () => {
    for (const url of BROKEN) {
      expect(() => isMicrosoftSignInPage(url)).not.toThrow();
      expect([url, isMicrosoftSignInPage(url)]).toEqual([url, false]);
    }
  });
});

describe('サインインの画面が埋め込む枠を読んでよいか（isMicrosoftSignInFrame）', () => {
  test('Microsoft のサインインの仕組みの先（そのホストと、その下のホスト）は読む', () => {
    for (const url of [
      'https://login.microsoftonline.com/common/',
      'https://aadcdn.msauth.net/shared/1.0/content/js/x.js',
      'https://aadcdn.msftauth.net/x',
      'https://msauth.net/',
      'https://autologon.microsoftazuread-sso.com/x',
      'https://login.live.com/x',
      'https://a.b.live.com/x',
      'https://login.windows.net/x',
      'https://account.activedirectory.windowsazure.com/x',
      'https://www.microsoft.com/x',
    ]) {
      expect([url, isMicrosoftSignInFrame(url)]).toEqual([url, true]);
    }
  });

  test('ページが自分で作る空の枠（about:blank・about:srcdoc）は読む。ほかの about: と、中身を持つ URL は読まない', () => {
    expect(isMicrosoftSignInFrame('about:blank')).toBe(true);
    expect(isMicrosoftSignInFrame('about:srcdoc')).toBe(true);
    for (const url of ['about:blank#x', 'about:blank?x', 'about:config', 'ABOUT:BLANK', 'javascript:alert(1)', 'data:text/html,<p>x</p>', 'blob:https://login.microsoftonline.com/1234']) {
      expect([url, isMicrosoftSignInFrame(url)]).toEqual([url, false]);
    }
  });

  test('https でなければ読まない', () => {
    expect(isMicrosoftSignInFrame('http://aadcdn.msauth.net/x')).toBe(false);
    expect(isMicrosoftSignInFrame('http://login.microsoftonline.com/')).toBe(false);
  });

  test('似せたホストは読まない（名前の途中から始まる・後ろに足す・@・パスに書く・ポートを変える）', () => {
    for (const url of [
      'https://evilmsauth.net/x',
      'https://notmicrosoft.com/x',
      'https://xlive.com/',
      'https://msauth.net.example.com/x',
      'https://microsoft.com.example.com/',
      'https://msauth.net@example.com/x',
      'https://example.com/aadcdn.msauth.net/x',
      'https://example.com/?u=https://aadcdn.msauth.net/',
      'https://aadcdn.msauth.net:8443/x',
      'https://msauth.net./x',
      'https://msauth.network/',
      'https://example.com/',
    ]) {
      expect([url, isMicrosoftSignInFrame(url)]).toEqual([url, false]);
    }
  });

  test('崩れた URL は、投げずに「読まない」', () => {
    for (const url of BROKEN) {
      expect(() => isMicrosoftSignInFrame(url)).not.toThrow();
      expect([url, isMicrosoftSignInFrame(url)]).toEqual([url, false]);
    }
  });
});

describe('ユーザー名の見込みを付ける（withLoginHint）', () => {
  const ENTRY = 'https://login.microsoftonline.com/tenant-id/saml2';

  test('? がなければ ? で、あれば & でつなぐ。メールアドレスは URL の字に直す', () => {
    expect(withLoginHint(ENTRY, 'taro@example.com')).toBe(`${ENTRY}?login_hint=taro%40example.com`);
    expect(withLoginHint(`${ENTRY}?SAMLRequest=abc%3D&RelayState=x`, 'taro@example.com')).toBe(`${ENTRY}?SAMLRequest=abc%3D&RelayState=x&login_hint=taro%40example.com`);
  });

  test('メールアドレスの中の & = + # 空白 日本語は、URL のほかの値にならないように直す', () => {
    const url = withLoginHint(ENTRY, 'ta ro+x&domain_hint=evil#frag=1@example.com');
    expect(url).toBe(`${ENTRY}?login_hint=ta%20ro%2Bx%26domain_hint%3Devil%23frag%3D1%40example.com`);
    const query = new URL(url).searchParams;
    expect([...query.keys()]).toEqual(['login_hint']);
    expect(query.get('login_hint')).toBe('ta ro+x&domain_hint=evil#frag=1@example.com');
    expect(new URL(withLoginHint(ENTRY, '太郎@example.com')).searchParams.get('login_hint')).toBe('太郎@example.com');
  });

  test('もう付いていれば、そのまま（付け直さない・2 つにしない）', () => {
    for (const url of [`${ENTRY}?login_hint=a%40example.com`, `${ENTRY}?x=1&login_hint=a%40example.com`, `${ENTRY}?x=1&login_hint=`]) {
      expect(withLoginHint(url, 'taro@example.com')).toBe(url);
    }
    // 名前が似ているだけの値は、付いていることにしない
    expect(withLoginHint(`${ENTRY}?old_login_hint=a`, 'taro@example.com')).toBe(`${ENTRY}?old_login_hint=a&login_hint=taro%40example.com`);
  });

  test('メールアドレスでなければ（@ がない・空）、そのまま', () => {
    expect(withLoginHint(ENTRY, 'taro')).toBe(ENTRY);
    expect(withLoginHint(ENTRY, '')).toBe(ENTRY);
  });

  test('Entra ID の入口（https の login.microsoftonline.com）でなければ、そのまま（メールアドレスを、ほかの先へ渡さない）', () => {
    for (const url of [
      'http://login.microsoftonline.com/tenant-id/saml2',
      'https://login.microsoftonline.com.example.com/tenant-id/saml2',
      'https://login.microsoftonline.com@example.com/tenant-id/saml2',
      'https://login.microsoftonline.com:8443/tenant-id/saml2',
      'https://example.com/login.microsoftonline.com/',
      'https://example.com/?u=https://login.microsoftonline.com/',
      'https://login.live.com/login.srf',
      'https://login.microsoft.com/common/',
      'https://login.microsoftonline.com', // 入口の道がない
      ' https://login.microsoftonline.com/tenant-id/saml2',
    ]) {
      expect(withLoginHint(url, 'taro@example.com')).toBe(url);
    }
  });

  test('崩れた URL でも投げずに、そのまま返す', () => {
    for (const url of BROKEN) {
      expect(() => withLoginHint(url, 'taro@example.com')).not.toThrow();
      expect(withLoginHint(url, 'taro@example.com')).toBe(url);
    }
    // % の書き方が崩れていても、Microsoft の入口なら付ける（中身は読まない）
    expect(withLoginHint(`${ENTRY}?a=%ZZ`, 'taro@example.com')).toBe(`${ENTRY}?a=%ZZ&login_hint=taro%40example.com`);
  });
});
