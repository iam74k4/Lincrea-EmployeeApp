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

/** L-Connec+（社内金券）の Web 版。サインインの戻り先（/idpcallback）は、この Web 版のもの（src/server/lconnect/） */
export const LCONNECT_URL = 'https://l-connectus.cloud.lincrea.co.jp';

/** L-Connec+ の API（API Gateway。ID トークンを付けて JSON） */
export const LCONNECT_API_URL = 'https://f31d4jzwni.execute-api.ap-northeast-1.amazonaws.com';

/** L-Connec+ のサインイン（AWS Cognito の画面。ここから会社の Microsoft へ送られる） */
export const LCONNECT_AUTH_URL = 'https://prd-lincrea-portal-domain.auth.ap-northeast-1.amazoncognito.com';

/** L-Connec+ の Cognito のクライアント（Web 版と同じ。秘密の鍵はない）と、Microsoft へ送る IdP の名前 */
export const LCONNECT_CLIENT_ID = '42kusuhric4mjid8577ih8nndj';
export const LCONNECT_IDP = 'AzureAD-SAML';

/**
 * L-Connec+ の領収書の置き場（Web 版と同じ）。Cognito のユーザープールの ID トークンを ID プールで一時的な AWS の鍵に替え、
 * S3 のバケットの public/ の下に読み書きする（src/server/lconnect/receipts.ts）
 */
export const LCONNECT_REGION = 'ap-northeast-1';
export const LCONNECT_USER_POOL_ID = 'ap-northeast-1_OLGWMIMTi';
export const LCONNECT_IDENTITY_POOL_ID = 'ap-northeast-1:d6d85ddf-7549-4a26-b764-57b70f869cc8';
export const LCONNECT_RECEIPT_BUCKET = 'prd-lincrea-portal-receipt-storage';

/**
 * ログアウトで、サーバー側のサインインを終わらせる 1 回の通信を待つ長さ（EZCraft・CoCoToru・Microsoft・L-Connec+ で同じ）。
 * 電波がないときに、ログアウトのボタンを押したまま長く待たせない（終わらせられなくても、端末の控えとクッキーは消す）
 */
export const SIGN_OUT_TIMEOUT_MS = 5_000;
