# アーキテクチャ（全体の形）

LINCREA アプリの全体像をまとめる。どの外部システムとどうつながり、コードがどの層に分かれ、どこに何を書くか。
データの流れは [data-flow.md](data-flow.md)、画面の組み立ては [screens.md](screens.md)、用語は [README.md](README.md#用語集) を見る。
WebView から RN の画面へ移したときの計画と記録は [native-architecture.md](native-architecture.md)。

> この文書は 2026-12-14 時点のコードから書いた。決まりそのもの（層の決まり・ルールの一覧）は [AGENTS.md](../AGENTS.md) が正で、
> この文書はそれを図と表で説明するもの。食い違ったら AGENTS.md とコードに合わせて、この文書を直す。

## 何をするアプリか

社員が自分のスマホ（iPhone・Android）で、会社の 3 つのシステムを使うためのアプリ。

| システム | 使うアプリ（マイアプリの名前） | サインイン |
| --- | --- | --- |
| **EZCraft**（LINCREA の Web 版） | 勤怠 TiMS・給与・賞与明細・住民税の通知書・健康診断・資格取得者の検索・Walk the Talk | EZCraft のログイン（Cognito。アプリのログイン画面） |
| **CoCoToru**（会議室予約） | 会議室予約 | Microsoft のシングルサインオン（SAML。アプリの中のシート） |
| **L-Connec+**（社内金券） | 金券 | Microsoft のシングルサインオン（Cognito。アプリの中のシート） |

- 入口はマイアプリ（EZCraft のマイアプリの一覧に、CoCoToru と L-Connec+ を足したもの）。ホーム画面はない。
- 画面はすべて React Native で描く。Web のページを WebView で見せることはしない
  （例外: Microsoft のサインインの画面と、給与明細の公式の PDF を作る見えないページ。[data-flow.md](data-flow.md)）。
- 管理者が PC で使う画面（取り込み・マスターの手入れ）は、このアプリの外（EZCraft の Web）で使う。
  マイアプリで RN の画面のないアプリを押すと「パソコンの EZCraft（Web）で使ってください」と出す。

## システム構成

```mermaid
flowchart LR
  app["LINCREA アプリ<br/>（社員の iPhone・Android）"]
  subgraph ezcraft["EZCraft"]
    direction TB
    ezcognito["AWS Cognito<br/>EZCraft のユーザープール"]
    ezpage["ログイン・ページ<br/>/login・/auth/cognito・/main/"]
    ezapi["内部の口<br/>/procedure/BigData/…"]
    ezdb[("DB")]
    ezapi --> ezdb
  end
  subgraph cocotoru["CoCoToru"]
    direction TB
    ccsso["SSO（SAML）"]
    ccapi["JSON API /api/…"]
  end
  subgraph lconnect["L-Connec+"]
    direction TB
    lcauth["Cognito の画面"]
    lcapi["API Gateway"]
    lcidp["Cognito ID プール"]
    lcs3[("S3 領収書")]
  end
  microsoft["Microsoft Entra ID"]

  app -->|"① ID・パスワード（SRP）"| ezcognito
  app -->|"② ID トークン → クッキー"| ezpage
  app -->|"③ SQL を包んで送る"| ezapi
  app -.->|"WebView でサインイン"| ccsso
  app -->|"クッキーで JSON"| ccapi
  app -.->|"WebView でサインイン（PKCE）"| lcauth
  app -->|"ID トークンで JSON"| lcapi
  app -->|"ID トークン → 一時的な鍵"| lcidp
  app -->|"SigV4 で PUT・署名付き URL"| lcs3
  ccsso -.-> microsoft
  lcauth -.-> microsoft
```

- 端末の中では、キーチェーン・Keystore（Face ID の鍵・サインインのトークン）、ヘルスケア・ヘルスコネクト（歩数を読むだけ）、端末の通知（勤怠登録の知らせ）を使う。
- **中継サーバーは置かない。** アプリは、それぞれのシステムに、Web 版のページと同じ口・同じ形で直につなぐ。
- **API の鍵はアプリに入れない。** EZCraft の REST API（v2）は使わない（全社の鍵をアプリに入れると、取り出されたときに全社の給与・健診を読める）。
  どのシステムも、使う人本人のログイン（クッキー・トークン）で呼ぶので、権限は Web 版と同じになる。
- つなぎ先の URL・ID は [src/core/config.ts](../src/core/config.ts) の 1 か所に置く。
- 通知はサーバーから送らない（会社のパスワードをほかのサーバーに預けないため）。勤怠登録の通知は、端末の中で予約する。

## 設計の決めごと

コードのあちこちに効いている決めごと。理由はリンク先とコードのコメントにある。

| 決めごと | 中身 | どこで |
| --- | --- | --- |
| Web 版と同じ口・同じ決まり | DB に書く値と決まり（休憩の計算・残業・休暇の残り・承認の流れ・番号の振り方・メール）、入力の確かめの順と文は、Web 版のページと同じにする。見た目と流れは RN の画面として一から考える | [native-architecture.md](native-architecture.md) |
| 権限は Web 版と同じ | 本人のログインの権限で動く。ページの SQL で「本人の行だけ」にしている所は、アプリの SQL でも同じに絞る。例外は金券の等級の 1 つだけ（所有者が人事総務の了承を得た） | [native-architecture.md](native-architecture.md) の「決めたこと」 |
| 取り先は `*Source.ts` の 1 か所 | 画面は機能の `*Source.ts` だけを呼ぶ。外部システムを替えるときは、そのファイルだけを替える | 下の「層」 |
| 返事の形は `server/` の外に出さない | 表と列の名前・SQL・JSON の項目名は `server/<相手>/` だけが知り、`models/` の型に直して返す | [architecture-test.ts](../src/__tests__/architecture-test.ts) |
| デモはサーバーにつながない | 審査用のデモでは、各 `*Source.ts` が `demo/` の見本を返す（ログイン・読み・書き・ログアウトのどれも送らない） | [data-flow.md](data-flow.md#審査用のデモ) |
| 書き込みは送り直さない | 送ったあとに返事が来なかったら、2 回書くおそれがあるので送り直さず「読み直して確かめて」と出す | [data-flow.md](data-flow.md#書き込みの流れ) |
| 日本の時刻 | 「今日」「いま」とサーバーへ書く日時は、端末の時間帯によらず日本の時刻（[core/clock.ts](../src/core/clock.ts)）。歩数だけは端末の日 | AGENTS.md |
| 端末の違いは 1 か所 | 画面やデータのファイルに `Platform.OS` の分岐や `{ ios, android }` を書かない。違いは `platform/` などの小さな部品 1 つに閉じ込める | 下の「端末ごとの違い」 |
| 端末は人の手を渡る | ログアウトで、CoCoToru・L-Connec+ のサインインも取り消し、端末のクッキーをすべて消す。別の人がログインする前にも消す。クッキーを消すのは `session/linkedAccounts.ts` だけ（各サービスのサインアウトのあとに 1 回）で、つなぐサービスは `app/_layout.tsx` が決める | [data-flow.md](data-flow.md#ログアウトと別の人のログイン) |
| 依存は増やさない | 依存はどれも、署名の鍵のある配布のビルドの中で動く。Expo の部品か、自分の数行で済むなら足さない | AGENTS.md の Rules |

## 技術の組み合わせ

| 種類 | 使うもの | 使い道 |
| --- | --- | --- |
| 土台 | Expo SDK 58・React Native 0.88・React 19.3・TypeScript 6 | `package.json` の版。Expo は版ごとに API が変わるので、書く前に版の資料を読む（AGENTS.md） |
| 画面の行き来 | expo-router（`src/app/` のファイルがそのまま画面） | [screens.md](screens.md) |
| 通信 | `expo/fetch`（`redirect: 'manual'` が効く） | [src/server/http.ts](../src/server/http.ts) の `serverFetch` で包む |
| 端末に残す | expo-secure-store（キーチェーン・Keystore）・AsyncStorage | [data-flow.md](data-flow.md#端末に残すもの) |
| ログイン | amazon-cognito-identity-js（EZCraft の Cognito。SRP）・expo-local-authentication（Face ID・指紋） | `src/auth/` |
| サインインのシート・見えないページ | react-native-webview（[patches/](../patches/) で直した版に固定） | CoCoToru・L-Connec+ のサインイン、明細の PDF |
| 暗号 | expo-crypto（SHA-256・乱数）・自前の部品 `modules/ezcraft-cipher`（PBKDF2・AES・raw deflate） | EZCraft の内部の口の包み、S3 の署名 |
| 端末の機能 | expo-notifications・expo-image-picker・expo-image-manipulator・expo-sharing・expo-file-system・expo-screen-capture・expo-haptics・expo-symbols・expo-glass-effect・自前の部品 `modules/health` | 通知・領収書の写真（選ぶ・撮る・縮める）・ファイルの共有・切り替え画面の目隠し・歩数 など |
| テスト | jest-expo（`src/__tests__/*-test.ts`。テストどうしで使う準備は `src/__tests__/support/`） | `npm test` |

EAS は使わない（`eas.json`・`expo-updates` はない）。版は GitHub Actions で作って配る（[distribution.md](distribution.md)・[android-release.md](android-release.md)）。

## 層

`src/` の下は 7 つの層に分かれる。**上の層は下の層を使ってよく、下の層は上の層を使わない**（同じ層どうしはよい）。

```mermaid
flowchart TB
  L7["7 app/<br/>ルート（Expo Router）"]
  L6["6 screens/<br/>画面"]
  L5["5 components/<br/>画面の部品・共通のフック"]
  L4["4 機能<br/>myApps/ attendance/ apply/ approval/ payslip/ health/ qualifications/<br/>walk/ rooms/ vouchers/ session/ demo/ employee/"]
  L3["3 auth/<br/>ログインの流れ・資格情報の保存"]
  L2["2 server/<br/>http.ts ・ ezcraft/ ・ cocotoru/ ・ lconnect/"]
  L1["1 models/ ・ platform/ ・ core/ ・ shims/<br/>型・端末の部品・設定と時計とテーマ"]
  L7 --> L6 --> L5 --> L4 --> L3 --> L2 --> L1
```

| 層 | フォルダ | 置くもの | 置かないもの |
| --- | --- | --- | --- |
| 7 | `app/` | Expo Router のルート。パラメータを読み、ヘッダーの設定をして、画面を出すだけ | 画面の中身（`screens/` に置く） |
| 6 | `screens/` | 画面。`LoginScreen`・`MyAppsScreen` と、アプリごとのフォルダ（`tims/` `payslip/` `health/` `qualifications/` `walk/` `rooms/` `vouchers/`） | `*Source.ts`・`server/` の import |
| 5 | `components/` | 画面の部品。共通の部品とフックは `components/ui/`（`kit.tsx`・`pickers.tsx`〔選ぶ部品の入口。中身は `pickers/` に種類ごと〕・`swipe.tsx`・`tabBar.tsx`・`useServerData.ts`・`useWrite.ts`・`useMoreItems.ts`・`useUnsavedGuard.ts`・`usePrivacyScreen.ts`） | 同上 |
| 4 | 機能のフォルダ | 決まり（時間の計算・申請の状態・入力の確かめ）と、取り先を決める `*Source.ts`。`models/` の型だけを扱う | 表・列の名前、JSON の生の形 |
| 3 | `auth/` | ログインの流れ・Face ID・資格情報の保存 | — |
| 2 | `server/` | 外部システムとの通信。`http.ts` は共通、相手ごとに `ezcraft/`・`cocotoru/`・`lconnect/`。返事を `models/` の型に直す | 画面の文言の組み立て |
| 1 | `models/` `platform/` `core/` `shims/` | 相手に依存しない型 / 端末ごとの部品 / 設定・時計・暦・テーマ / Metro の差し替え | 上の層の import |

[src/\_\_tests\_\_/architecture-test.ts](../src/__tests__/architecture-test.ts) が `npm test` のたびに次を確かめる:

- `src/` のファイルが、どれも上の表のフォルダにある（直下や知らないフォルダに置かない）。
- import の先が見つかり、下の層から上の層を使っていない。
- `server/<相手>/` を使うのは `server/`・`auth/`・機能の `*Source.ts` だけ。画面の側（`app/` `screens/` `components/`）に `*Source.ts` を置かない。
- 実行時に読み込み合う（循環する）ファイルがない（型だけの import は数えない）。
- 表の名前（`'t_...'`）と書く行の型 `WriteRow` を `server/` の外で使わない。

### 1 つの読み込みが層を通る道

```mermaid
flowchart TB
  route["app/(app)/tims/index.tsx<br/>ルート"] --> screen["screens/tims/AttendanceScreen.tsx<br/>画面"]
  screen -->|"useServerData"| hook["components/ui/useServerData.ts<br/>読み込み・入り直し・失敗の出し方"]
  hook --> source["attendance/timsSource.ts<br/>取り先を決める"]
  source -->|"デモのとき"| demo["demo/demoAttendance.ts<br/>見本"]
  source -->|"ふつう"| server["server/ezcraft/tims/month.ts<br/>SQL と、行を models/ の型に直す所"]
  server --> session["server/ezcraft/session/<br/>sql・pack・client"]
  session --> http["server/http.ts<br/>serverFetch"]
  http --> ez[("EZCraft")]
```

## フォルダの地図

```text
Lincrea-EmployeeApp/
├── AGENTS.md            開発の決まり（層・ルール・コマンド）。エージェントもこれを読む
├── app.json             Expo の設定（アイコン・権限の文・プラグイン）。ios/・android/ はここから作る
├── docs/                文書（README.md が目次）
├── modules/             自前のネイティブの部品（Expo のローカルモジュール）
│   ├── ezcraft-cipher/    PBKDF2・CryptoJS と同じ形の AES・raw deflate（EZCraft の内部の口の包み）
│   └── health/            1 日の歩数（iOS は HealthKit、Android は Health Connect）
├── patches/             patch-package の直し（react-native-webview・react-native-screens。版は固定）
├── plugins/             自前の config plugin（Android の署名）
├── .github/             CI（check.yml・testflight.yml・android.yml）と共通の手順
└── src/
    ├── app/             7 ルート（_layout.tsx・login.tsx・(app)/…）
    ├── screens/         6 画面（アプリごとのフォルダ）
    ├── components/      5 部品（ui/ に共通の部品とフック）
    ├── myApps/          4 マイアプリの一覧（EZCraft の一覧＋ほかのシステムのアプリ・見せ方・控え）
    ├── attendance/      4 勤怠 TiMS の勤務表・日の登録・工数・勤怠登録の通知
    ├── apply/           4 勤怠の申請（7 種類）
    ├── approval/        4 勤怠の承認
    ├── employee/        4 ログインした人（勤怠の社員。employeeSource.ts）・その日の所属・承認者の決め方
    ├── payslip/         4 給与・賞与明細・源泉徴収票・住民税の通知書
    ├── health/          4 健康診断
    ├── qualifications/  4 資格取得者の検索
    ├── walk/            4 Walk the Talk
    ├── rooms/           4 会議室予約（CoCoToru）
    ├── vouchers/        4 金券（L-Connec+）
    ├── session/         4 いまログインしているか・ログインが切れたときの入り直し・ほかのサービスのサインインの始末（linkedAccounts.ts）
    ├── demo/            4 審査用のデモ（見本のデータ）
    ├── auth/            3 ログイン・Face ID・資格情報の保存
    ├── server/          2 通信（http.ts・ezcraft/・cocotoru/・lconnect/・microsoftSignIn.ts）
    ├── models/          1 相手に依存しない型
    ├── platform/        1 端末ごとの部品の包み
    ├── core/            1 つなぎ先・時計・暦（日付の書き方・日本の祝日も）・文字・テーマ・版の名前・シートを出す頼み（sheetRequest）
    ├── shims/           1 Metro で差し替える部品
    └── __tests__/       単体テスト（*-test.ts）と、テストどうしで使う準備（support/）
```

### `server/` の中

| フォルダ・ファイル | 中身 |
| --- | --- |
| `http.ts` | どの相手にも使う `serverFetch`（待つ長さ 20 秒・つながらない／待ちすぎの誤り・止める）、`textWithin`、誤りの型（`NetworkError`・`TimeoutError`・`SessionExpiredError`・`CanceledError`）と `describeError` |
| `ezcraft/session/` | 内部の口のクライアント。`sql.ts`（値を逃がして SQL を組む）・`pack.ts`（圧縮→base64→暗号→JSON の配列）・`passphrase.ts`（合言葉）・`client.ts`（`getData`・`execSql`・書き込みの口・`sendMail`）・`write.ts`（表の定義 `tbl_obj` とトランザクション `inTransaction`） |
| `ezcraft/screens.ts` | 読み取りごとに `Referer` に付ける実行画面（`/runapp/<アプリ>/<画面>/`）。サーバーは `Referer` がないと 500 を返す |
| `ezcraft/serverRules.ts` | ログイン画面に戻されたかの見分け方・CSRF の札・`envlabel` と `_ver` |
| `ezcraft/*.ts`・`ezcraft/tims/`・`ezcraft/payslip/` | 使い道ごとの関数（「勤務表の月を読む」「日の勤怠を書く」）。SQL と、行を `models/` の型に直す所、`models/` の書く形を行に直す所 |
| `cocotoru/` | CoCoToru の JSON API（クッキーのセッション）と、SAML のサインイン・入り直し・ログアウト（`client.ts`）、会議室・予約（`rooms.ts`） |
| `lconnect/` | L-Connec+ の API（Authorization に ID トークン）と、Cognito の PKCE のサインイン（`client.ts`）、金券の読み書き（`vouchers.ts`）、領収書の S3（`receipts.ts`） |
| `microsoftSignIn.ts` | 2 つのサインインのシートが共通に使う、Microsoft のサインインの画面の見分け方と `login_hint` |

## 機能と外部システムの対応

| マイアプリの名前 | 最初の画面 | 画面 | 機能 | 取り先 | 通信 | 相手 |
| --- | --- | --- | --- | --- | --- | --- |
| （マイアプリ） | `/` | `MyAppsScreen.tsx` | `myApps/` | `myAppsSource.ts` | `ezcraft/myApps.ts` | EZCraft |
| 勤怠 TiMS | `/tims` | `screens/tims/` | `attendance/` `apply/` `approval/` `employee/` | `timsSource.ts`・`applySource.ts`・`approvalSource.ts` | `ezcraft/tims/` | EZCraft |
| 会議室予約 | `/rooms` | `screens/rooms/` | `rooms/` | `roomsSource.ts` | `cocotoru/` | CoCoToru |
| 給与・賞与明細 | `/payslip` | `screens/payslip/` | `payslip/` | `payslipSource.ts` | `ezcraft/payslip/` | EZCraft |
| 住民税の通知書 | `/tax-notice` | `screens/payslip/TaxNoticeScreen.tsx` | `payslip/` | `payslipSource.ts` | `ezcraft/payslip/juminzei.ts` | EZCraft |
| 健康診断 | `/health` | `screens/health/` | `health/` | `healthSource.ts` | `ezcraft/health.ts` | EZCraft |
| 資格取得者の検索 | `/qualifications` | `screens/qualifications/` | `qualifications/` | `qualificationsSource.ts` | `ezcraft/qualifications.ts` | EZCraft |
| Walk the Talk | `/walk` | `screens/walk/` | `walk/` | `walkSource.ts` | `ezcraft/walk.ts` | EZCraft（歩数は端末） |
| 金券 | `/vouchers` | `screens/vouchers/` | `vouchers/` | `vouchersSource.ts` | `lconnect/`（かな・組織・等級は `ezcraft/tims/readings.ts`・`orgUnits.ts`・`ezcraft/ranks.ts`） | L-Connec+（一部 EZCraft） |

- アプリの名前・アイコン・並び順・最初の画面は [src/myApps/knownApps.ts](../src/myApps/knownApps.ts) で、アプリケーション ID（`L_Tims` など）から引く。
- EZCraft の一覧にない CoCoToru と L-Connec+ は [src/myApps/extraApps.ts](../src/myApps/extraApps.ts) が足し、マイアプリはシステムごとに見出しを付けて並べる（EZCraft → CoCoToru → L-Connec+）。

## 端末ごとの違い

1 つのコードで iOS と Android を動かす。端末で違う所は、次の小さな部品に 1 つずつ閉じ込め、ほかのコードは端末によらない名前で呼ぶ。
できるだけ「どの端末か」ではなく「その機能があるか」（部品が `null` / `false` を返す）で分ける。

| 違い | 置き場 |
| --- | --- |
| アイコン（SF Symbols / Material Symbols） | [src/platform/icons.tsx](../src/platform/icons.tsx) |
| ファイルの種類と開き方（Quick Look / ほかのアプリ）・`mimeFor` | [src/platform/files.ts](../src/platform/files.ts) |
| 生体認証の名前と強さ・保存のときにも確かめを出すか（`saveAsksBiometrics`） | [src/auth/faceId.ts](../src/auth/faceId.ts) |
| Liquid Glass | [src/components/GlassButton.tsx](../src/components/GlassButton.tsx) |
| 歩数と、その出どころの名前（`healthSourceName`） | [src/platform/health.ts](../src/platform/health.ts)（中身は `modules/health`） |
| 切り替え画面の目隠し | [src/platform/privacyScreen.ts](../src/platform/privacyScreen.ts) |
| ID・パスワードの欄のキーボード | [src/platform/keyboard.ts](../src/platform/keyboard.ts) |
| 版の名前に出すビルド番号 | [src/core/appVersion.ts](../src/core/appVersion.ts) |
| シートが閉じ終えたと知らせるか（`MODAL_REPORTS_DISMISS`） | [src/platform/modal.ts](../src/platform/modal.ts) |
| 端末のクッキーを消す | [src/platform/cookies.ts](../src/platform/cookies.ts) |
| 写真を撮る・選ぶ | [src/platform/photos.ts](../src/platform/photos.ts) |
| EZCraft の暗号（中身は `modules/ezcraft-cipher`） | [src/platform/ezcraftCipher.ts](../src/platform/ezcraftCipher.ts) |

自前のネイティブの部品（`modules/`）は、`src/platform/` の包みから呼び、部品がないとき（Expo Go・部品を入れる前の開発ビルド）は `null` や「使えない」を返す。
`ios/`・`android/` は `npx expo prebuild` で作るもので、手で作らない・直さない。ネイティブの設定は `app.json` と config plugin（`plugins/`）で行う。

## 足すときの手順

### 新しい外部 API

1. クライアントを `src/server/<相手>/` に置き、`serverFetch` と `src/server/http.ts` の誤りを使う。相手ごとの決まり（認証のヘッダー・トークン・ログインの切れ方）は、そのフォルダに閉じ込める。
2. 返事は、クライアントの中で `src/models/` の型に直す。生の形は `server/<相手>/` の外に出さない。
3. 画面と部品は `src/server/<相手>/` を import しない。機能のフォルダの `*Source.ts` が、取り先を 1 か所で決めて出す。
4. つなぎ先の URL などは `src/core/config.ts` に置く。
5. Microsoft などの画面でサインインが要る相手なら、シートを出す頼みを `src/core/sheetRequest.ts` の `createSheetRequest` で 1 つ作り
   （`src/rooms/roomsSignIn.ts` と同じ形）、シートは `src/components/SignInSheet.tsx` の部品で作る（開いてよい画面と枠を渡す）。

### 新しいアプリ（画面）

1. 機能のフォルダ（層 4）に `*Source.ts` を作り、デモのときは `src/demo/` の見本を返す（書き込みは見本だけを変える）。
2. `src/__tests__/architecture-test.ts` の `LAYERS` と AGENTS.md の層の表に、新しいフォルダを足す。
3. 画面を `src/screens/<アプリ>/` に、ルートを `src/app/(app)/<アプリ>/` に置く（ルートは画面を出すだけ）。
4. [src/myApps/knownApps.ts](../src/myApps/knownApps.ts) に名前・アイコン・`route` を足す。EZCraft の外のアプリなら `extraApps.ts` にも足す。
   審査で見せるなら `src/demo/demoApps.ts` の `DEMO_APPS` に足す。
   アプリの登録簿（`knownApps.ts`・ルート・`demoApps.ts`・EZCraft の外なら `extraApps.ts`）がそろっているかは、`src/__tests__/appRegistry-test.ts` と `demo-test.ts` が確かめる。
5. 同僚の金額・個人の情報を出す画面は `usePrivacyScreen` を使う。書きかけを持つ画面は `useUnsavedGuard` を使う（[screens.md](screens.md#共通の決まり)）。
6. この文書・[data-flow.md](data-flow.md)・[screens.md](screens.md) の表に足す。

### 終わる前に通すもの

```bash
npx expo lint      # lint
npx tsc --noEmit   # 型
npm test           # 単体テスト（層の決まりも）
```
