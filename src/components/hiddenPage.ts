// 見えない Web 画面（HiddenWebPage）が、読んでよい先と、受け取ってよい知らせの決まり。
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
