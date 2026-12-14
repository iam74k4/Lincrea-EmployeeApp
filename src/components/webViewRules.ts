// アプリの WebView が、どこを読んでよいかの決まり（画面の部品から分けて、テストで確かめる。src/__tests__/security-test.ts）。
//   - 見えない Web 画面（src/components/HiddenWebPage.tsx）: 読んでよい先と、受け取ってよい知らせ
//   - サインインのシートの WebView（src/components/SignInSheet.tsx の SignInWebView）: 移ろうとする先を、読む・止める・端末のブラウザーで開く
//
// ---- 見えない Web 画面 ----
//
// 見えない Web 画面には、読み込んだあとに JS を入れる（明細の PDF では、閲覧パスワードもその JS の中にある）。
// ページが別のサイトへ移ると、その JS が別のサイトで動いてしまうので、上の枠は「開いたページと同じホスト（https）」だけを読む。
// 画面の中の枠（iframe。iOS だけが知らせる）は、今までどおり https と空の枠（about:blank・about:srcdoc）を読む
// （枠からは、アプリへ知らせを送れない。iOS の react-native-webview は、上の枠にだけ送る口を入れる）。
// 読まない先は、端末のブラウザーやほかのアプリでも開かない（見えない画面から、勝手に外を開かない）。

function urlOf(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** 開いたページ（pageUri）と同じホストの https か */
export function onHiddenPageHost(url: string | undefined, pageUri: string): boolean {
  const target = url ? urlOf(url) : null;
  const page = urlOf(pageUri);
  return !!target && !!page && target.protocol === 'https:' && page.protocol === 'https:' && target.host === page.host;
}

/** 見えない Web 画面が、この先を読んでよいか（topFrame: 上の枠か。iOS のほかは、いつも上の枠として扱う） */
export function hiddenPageMayLoad(url: string, pageUri: string, topFrame: boolean): boolean {
  if (topFrame) return onHiddenPageHost(url, pageUri);
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  return urlOf(url)?.protocol === 'https:';
}

// ---- サインインのシート ----

/** サインインのシートの WebView が、移ろうとする先をどうするか */
export type SignInNavigation = 'load' | 'block' | 'browser';

/**
 * サインインのシートの WebView が、移ろうとする先（url）をどうするか。
 *   1. intercept（使う側の決まり: 戻り先で止める・入口を開き直す など）が引き受けたら、読まない
 *   2. 画面の中の枠（iOS だけが知らせる）は、isFrame のものだけ読む（端末のブラウザーでも開かない）
 *   3. 上の枠は、isPage のもの（サインインの画面）だけ読む。ほかの https の画面は、端末のブラウザーで開く
 *      （URL の見えないシートで、別のサイトを本物のサインインと見分けられないので）。https でなければ、ここでは開かない
 *      （シートの WebView は originWhitelist で https だけをここへ通す。ほかの形のリンクは、react-native-webview が端末に渡す。今までどおり）
 */
export function signInNavigation(
  url: string,
  topFrame: boolean,
  rules: { isPage: (url: string) => boolean; isFrame: (url: string) => boolean; intercept?: (url: string, topFrame: boolean) => boolean },
): SignInNavigation {
  if (rules.intercept?.(url, topFrame)) return 'block';
  if (!topFrame) return rules.isFrame(url) ? 'load' : 'block';
  if (rules.isPage(url)) return 'load';
  return url.startsWith('https://') ? 'browser' : 'block';
}
