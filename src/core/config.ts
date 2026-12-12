// つなぎ先。ここだけ変えれば別の環境（検証用のサーバーなど）に向けられる。
// 外部 API を足すときは、その API のつなぎ先もここに並べる（使うのは src/server/<相手>/ だけ。AGENTS.md の Architecture）。

/** EZCraft（LINCREA の Web 版）のサーバー。ページも、アプリが自分でする問い合わせも、ここ（src/server/ezcraft/） */
export const SERVER_URL = 'https://lincrea-all.ezcraft.com';

/** CoCoToru（会議室予約。東洋通信工業の施設予約システム）。画面の API も、ログインの入口もここ（src/server/cocotoru/） */
export const COCOTORU_URL = 'https://cocotoru.ttksv.com';

/** CoCoToru のシングルサインオン（SAML。Microsoft へ渡す所。「ログイン情報を保存する」の印もここのクッキー） */
export const COCOTORU_SSO_URL = 'https://sso.ttksv.com';

/** CoCoToru のシングルサインオンの先（Microsoft Entra ID）。サインインの画面と、ログアウトのときにアプリの中のサインインの記録を消す所 */
export const MICROSOFT_LOGIN_URL = 'https://login.microsoftonline.com';
