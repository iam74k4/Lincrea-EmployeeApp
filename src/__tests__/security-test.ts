// セキュリティチェックで直したところ（外からのリンク・見えない Web 画面・サインインのシートの WebView）。
import { redirectSystemPath } from '../app/+native-intent';
import { hiddenPageMayLoad, onHiddenPageHost, signInNavigation } from '../components/webViewRules';

describe('外からアプリを開くリンク（+native-intent）', () => {
  test('起動したリンクは、中身を見ずに最初の画面から始める', () => {
    expect(redirectSystemPath({ path: 'lincrea://run/L_Tims/frmLTiMSTop?auto=frmLTiMSTop_btnApply', initial: true })).toBe('/');
  });
  test('開いているときに来たリンクでは、何もしない', () => {
    expect(redirectSystemPath({ path: 'lincrea://run/L_Tims/frmApply_zangyo?launch=x', initial: false })).toBeNull();
    expect(redirectSystemPath({ path: 'lincrea://file?uri=file:///etc/passwd', initial: false })).toBeNull();
  });
});

describe('見えない Web 画面（HiddenWebPage）が読む先と、受け取る知らせ', () => {
  const PAGE = 'https://lincrea-all.example.com/runapp/L_Payslip/LP_main/';

  test('上の枠は、開いたページと同じホストの https だけを読む（入れる JS を、ほかのサイトで動かさない）', () => {
    expect(hiddenPageMayLoad(PAGE, PAGE, true)).toBe(true);
    expect(hiddenPageMayLoad('https://lincrea-all.example.com/login?r=x', PAGE, true)).toBe(true);
    expect(hiddenPageMayLoad('https://evil.example.com/runapp/L_Payslip/LP_main/', PAGE, true)).toBe(false);
    expect(hiddenPageMayLoad('https://lincrea-all.example.com.evil.example/', PAGE, true)).toBe(false);
    expect(hiddenPageMayLoad('https://lincrea-all.example.com:8443/', PAGE, true)).toBe(false);
    expect(hiddenPageMayLoad('http://lincrea-all.example.com/', PAGE, true)).toBe(false);
    expect(hiddenPageMayLoad('about:blank', PAGE, true)).toBe(false);
    expect(hiddenPageMayLoad('lincrea://run', PAGE, true)).toBe(false);
    expect(hiddenPageMayLoad('not a url', PAGE, true)).toBe(false);
  });

  test('画面の中の枠は、https と空の枠を読む（枠からは、アプリへ知らせを送れない）', () => {
    expect(hiddenPageMayLoad('https://cdn.example.com/frame.html', PAGE, false)).toBe(true);
    expect(hiddenPageMayLoad('about:blank', PAGE, false)).toBe(true);
    expect(hiddenPageMayLoad('about:srcdoc', PAGE, false)).toBe(true);
    expect(hiddenPageMayLoad('http://cdn.example.com/frame.html', PAGE, false)).toBe(false);
    expect(hiddenPageMayLoad('tel:0000', PAGE, false)).toBe(false);
  });

  test('知らせは、開いたページと同じホストからだけ受け取る', () => {
    expect(onHiddenPageHost('https://lincrea-all.example.com/runapp/L_Payslip/LP_main/#x', PAGE)).toBe(true);
    expect(onHiddenPageHost('https://evil.example.com/', PAGE)).toBe(false);
    expect(onHiddenPageHost(undefined, PAGE)).toBe(false);
    expect(onHiddenPageHost('', PAGE)).toBe(false);
    expect(onHiddenPageHost(PAGE, 'not a url')).toBe(false);
  });
});

describe('サインインのシートの WebView が、移ろうとする先をどうするか（SignInWebView）', () => {
  const isPage = (url: string) => url.startsWith('https://login.example.com/');
  const isFrame = (url: string) => url === 'about:blank' || url.startsWith('https://frames.example.com/');

  test('上の枠は、サインインの画面だけを読み、ほかの https は端末のブラウザーで開き、https でなければどこでも開かない', () => {
    expect(signInNavigation('https://login.example.com/authorize', true, { isPage, isFrame })).toBe('load');
    expect(signInNavigation('https://example.com/terms', true, { isPage, isFrame })).toBe('browser');
    expect(signInNavigation('https://frames.example.com/x', true, { isPage, isFrame })).toBe('browser');
    expect(signInNavigation('http://login.example.com/authorize', true, { isPage, isFrame })).toBe('block');
    expect(signInNavigation('javascript:alert(1)', true, { isPage, isFrame })).toBe('block');
  });

  test('画面の中の枠は、決めたものだけを読み、ほかは端末のブラウザーでも開かない', () => {
    expect(signInNavigation('https://frames.example.com/x', false, { isPage, isFrame })).toBe('load');
    expect(signInNavigation('about:blank', false, { isPage, isFrame })).toBe('load');
    expect(signInNavigation('https://login.example.com/authorize', false, { isPage, isFrame })).toBe('block');
    expect(signInNavigation('https://ads.example.com/', false, { isPage, isFrame })).toBe('block');
  });

  test('使う側が引き受けた先（戻り先など）は、枠の決まりより先に止める', () => {
    const seen: [string, boolean][] = [];
    const intercept = (url: string, topFrame: boolean) => {
      seen.push([url, topFrame]);
      return url.startsWith('https://app.example.com/callback');
    };
    expect(signInNavigation('https://app.example.com/callback?code=x', true, { isPage, isFrame, intercept })).toBe('block');
    expect(signInNavigation('https://app.example.com/callback?code=x', false, { isPage, isFrame, intercept })).toBe('block');
    expect(signInNavigation('https://login.example.com/authorize', true, { isPage, isFrame, intercept })).toBe('load');
    expect(seen).toEqual([
      ['https://app.example.com/callback?code=x', true],
      ['https://app.example.com/callback?code=x', false],
      ['https://login.example.com/authorize', true],
    ]);
  });
});
