// セキュリティチェックで直したところ（外からのリンク・見えない Web 画面）。
import { redirectSystemPath } from '../app/+native-intent';
import { hiddenPageMayLoad, onHiddenPageHost } from '../components/hiddenPage';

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
