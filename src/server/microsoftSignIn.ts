// 会社の Microsoft（Entra ID）のサインインの画面を見分ける。CoCoToru（会議室予約）と L-Connec+（金券）の
// サインインの WebView が、開いてよい画面かを決めるのに使う（どちらも、本人の確かめは Microsoft の画面）。

/** URL のホスト（読めなければ空） */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/**
 * Microsoft のサインインの画面のホスト（Entra ID・シームレス SSO・Microsoft アカウント・多要素認証の登録・パスワードのリセット）。
 * microsoft.com・live.com 全体は入れない（サインインでない画面を、URL の見えないシートで開かないように）
 */
const MICROSOFT_SIGN_IN_HOSTS = new Set([
  'login.microsoftonline.com',
  'login.microsoft.com',
  'login.windows.net',
  'device.login.microsoftonline.com',
  'autologon.microsoftazuread-sso.com',
  'login.live.com',
  'account.live.com',
  'mysignins.microsoft.com',
  'passwordreset.microsoftonline.com',
  'account.activedirectory.windowsazure.com',
]);

/** サインインの画面の中に埋め込まれる枠（iframe）のホスト: Microsoft のサインインの仕組みのもの */
const MICROSOFT_FRAME_HOSTS = /(^|\.)(microsoftonline\.com|microsoft\.com|live\.com|microsoftazuread-sso\.com|windowsazure\.com|windows\.net|msauth\.net|msftauth\.net)$/;

/** Microsoft のサインインの画面か（https だけ） */
export function isMicrosoftSignInPage(url: string): boolean {
  return url.startsWith('https://') && MICROSOFT_SIGN_IN_HOSTS.has(hostOf(url));
}

/**
 * Microsoft のサインインの画面が中に埋め込む枠（iframe）を読んでよいか（Microsoft のサインインの仕組みの先。https だけ）。
 * ページが自分で作る空の枠（about:blank・about:srcdoc）もよい
 */
export function isMicrosoftSignInFrame(url: string): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  return url.startsWith('https://') && MICROSOFT_FRAME_HOSTS.test(hostOf(url));
}

/**
 * Microsoft のサインインの URL に、ユーザー名の見込み（login_hint。会社のメールアドレス）を付ける（Microsoft の画面でユーザー名を入れ直さずに済む。
 * Entra ID は SAML の要求に本人を書けないので、入口の URL に付ける。Microsoft の SAML の説明にある方法）。
 * Microsoft でない・メールアドレスでない・もう付いているなら、そのまま
 */
export function withLoginHint(url: string, userId: string): string {
  if (!/^https:\/\/login\.microsoftonline\.com\//.test(url) || !userId.includes('@') || /[?&]login_hint=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}login_hint=${encodeURIComponent(userId)}`;
}
