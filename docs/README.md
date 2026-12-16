# 文書の目次

LINCREA アプリ（Expo / React Native。社員が EZCraft・CoCoToru・L-Connec+ をスマホで使うアプリ）の文書。
開発の決まり（層・ルール・コマンド）は [AGENTS.md](../AGENTS.md) にあり、それがいちばん上の決まり。

## はじめて読む人へ

1. [architecture.md](architecture.md) — どのシステムとつながり、コードがどの層・フォルダに分かれているか
2. [data-flow.md](data-flow.md) — ログイン・読み書き・サインインの流れと、端末に残るもの
3. [screens.md](screens.md) — 画面の一覧・行き来・あらましと、共通の部品と決まり。画面ごとの項目・操作・イベントと画像は [screens/](screens/) のアプリごとの文書
4. [AGENTS.md](../AGENTS.md) — 守る決まりと、終わる前に通すもの（lint・型・テスト）
5. 手元で動かすなら [device-testing.md](device-testing.md)

## 文書の一覧

| 文書 | 中身 | 読むとき |
| --- | --- | --- |
| [architecture.md](architecture.md) | システム構成・設計の決めごと・技術・7 つの層・フォルダの地図・機能と外部システムの対応・端末ごとの違い・足すときの手順 | 全体をつかむ・新しいアプリや外部 API を足す |
| [data-flow.md](data-flow.md) | 読み込みと書き込みの流れ・失敗の出し方、EZCraft のログインと内部の口、CoCoToru と L-Connec+ のサインイン、審査用のデモ、端末に残すもの、ログアウト、通知と歩数 | 通信・ログイン・保存を触る・個人の情報の扱いを確かめる |
| [screens.md](screens.md) | 画面の組み立て・画面一覧・アプリごとの画面の行き来とあらまし・サインインのシート・共通の部品・共通の決まり（読み込みの見せ方・確かめ・書きかけ・目隠し・見た目） | 画面を足す・直す |
| [screens/](screens/)（[login](screens/login.md)・[tims](screens/tims.md)・[payslip](screens/payslip.md)・[health](screens/health.md)・[qualifications](screens/qualifications.md)・[walk](screens/walk.md)・[rooms](screens/rooms.md)・[vouchers](screens/vouchers.md)・[sheets](screens/sheets.md)） | アプリごとの画面の仕様。画面ごとに、デモの画像・開き方・読み書きするもの・項目（表示・入力・ボタン）・操作とイベント・入力の確かめ（順と文言） | 画面の中身を細かく知る・画面を直す・テストの観点を出す |
| [features/](features/)（[rooms](features/rooms.md)・[vouchers](features/vouchers.md)） | EZCraft の外の機能（会議室予約・金券）の決まりと作り。守ること・読み書き・サインイン・人の探し方・等級での振り分け・領収書など | 会議室予約・金券の機能を直す・個人の情報の扱いを確かめる |
| [native-architecture.md](native-architecture.md) | WebView をやめて RN の画面にしたときの決めごと・EZCraft の内部の口の調べ・段階ごとの計画と結果（2026-12-09 に切り替え済み） | 内部の口の細かな決まりと、決めた理由を知る |
| [distribution.md](distribution.md) | TestFlight で配る流れ（GitHub Actions）・ブランチの役割・外部テストの審査（デモのアカウント）・版の名前と番号・直しの届け方・止まったとき・App Store に出す前に | iOS の版を出す・審査に出す・配った版を調べる |
| [android-release.md](android-release.md) | Google Play の内部テスト・クローズドテストで配る流れ・出す前にすること（署名の鍵など）・手元で作る・エミュレーターで確かめたこと | Android の版を出す |
| [device-testing.md](device-testing.md) | 実機の Expo Go で試す方法・つながらないとき・確かめること・開発ビルドだけで試せること・いまの制限 | 手元で動かす・実機で確かめる |
| [backlog.md](backlog.md) | 残っている課題: 本物で確かめていないこと・中身が正しいか確かめていないもの・速さ・残した重複・依存と設定（2026-12-16 のレビューから） | 次に何を直すかを決める・版を出す前に確かめることを知る |

コードのコメントにある `private/specs/…`・`private/screens/…`（Web 版のページを読んだ控え）は、このリポジトリには入っていない。

## 文書の直し方

- 文書は、書いた日のコードから書いている。**食い違ったらコードと AGENTS.md が正**。気づいたら文書を直す。
- 画面・流れ・保存するもの・つなぎ先を変えるプルリクエストでは、[architecture.md](architecture.md)・[data-flow.md](data-flow.md)・[screens.md](screens.md) の当たる所も一緒に直す。
  例: 画面を足したら screens.md の「画面一覧」と遷移の図、端末に新しく残すものを足したら data-flow.md の「端末に残すもの」。
- 画面の項目・文言・操作を変えたら、[screens/](screens/) のそのアプリの文書を直し、画像を撮り直す（[scripts/screenshots/](../scripts/screenshots/README.md)。審査用のデモを Web に描いて撮る）。
- 図は Mermaid で書く（GitHub の画面でそのまま図になる）。ラベルは `"…"` で囲む（かっこ・スラッシュを含んでも壊れないように）。
- 会議室予約・金券の決まりや作りを変えたら、[features/](features/) のその機能の文書を直す。破ってはいけない決まりは [AGENTS.md](../AGENTS.md) の「Feature rules」にも並べてあるので、そちらも合わせる。
- 細かな決まり（なぜそうしたか）は、文書に写さず、そのファイルの先頭のコメントを指す。
- [backlog.md](backlog.md) の課題を直したら、その行を消す。直さずに残すと決めたものは、理由を書いて残す。
- 文書だけの変更では、版は作らない（`docs/`・`*.md` だけのマージでは TestFlight の版を作らない。[distribution.md](distribution.md)）。

## 用語集

| 言葉 | 意味 |
| --- | --- |
| EZCraft | LINCREA の Web 版の土台（ローコードの業務アプリの基盤）。勤怠・給与明細・健康診断などのアプリがここにある。アプリは `src/server/ezcraft/` から使う |
| 勤怠 TiMS | EZCraft の勤怠のアプリ（勤務表・工数・各種申請・承認）。アプリケーション ID `L_Tims` |
| CoCoToru | 会議室予約のシステム（EZCraft の外）。Microsoft のシングルサインオン（SAML）でサインインする。`src/server/cocotoru/` |
| L-Connec+ | 社内金券のシステム（EZCraft の外）。AWS（API Gateway・Cognito・S3）の上にあり、Microsoft でサインインする。`src/server/lconnect/` |
| マイアプリ | ログインして最初の画面。EZCraft のマイアプリの一覧に、CoCoToru と L-Connec+ を足したもの |
| アプリケーション ID | EZCraft のアプリの名前（`L_Tims`・`L_Payslip` など。コードでは `logicName`）。見せ方と最初の画面は `src/myApps/knownApps.ts` で引く |
| 内部の口 | EZCraft のページが DB を読み書きするのに使う口（`/procedure/BigData/…`）。資料はなく、ページの JS と通信から読んだ。アプリもログインのセッションで同じ口を呼ぶ |
| 実行画面 | EZCraft のアプリの画面（`/runapp/<アプリ>/<画面>/`）。内部の口を呼ぶときは、その読み取りをする実行画面を `Referer` に付ける（`src/server/ezcraft/screens.ts`） |
| 合言葉 | 内部の口に送る SQL などを暗号にする鍵。ページの `envlabel`・`_ver` から作る（人ごとの秘密ではない） |
| CSRF の札 | `/main/` の `<html _t>` の値。内部の口とマイアプリの一覧を頼むときに `X-CSRF-Token` に付ける |
| 表の定義（`tbl_obj`） | 書き込みに添える、表の列と主キーの定義。書く前に読む（`src/server/ezcraft/session/write.ts`） |
| 取り先（`*Source.ts`） | 機能のフォルダにある、どこから読み・どこへ書くかを決める 1 つのファイル。画面はこれだけを呼び、デモの見本もここで返す |
| 機能 | 層 4 のフォルダ（`attendance/`・`rooms/` など）。外部システムによらない決まりと取り先 |
| 審査用のデモ | App Review と TestFlight の外部テストのための入口。決まった ID とパスワードで入り、見本のデータで動き、サーバーには何も送らない（`src/demo/`） |
| 入り直し | 使っているあいだに EZCraft のログインが切れたとき、画面を残したまま Face ID かシートでログインし直すこと（`src/session/relogin.ts`） |
| サインインのシート | CoCoToru・L-Connec+ のサインインが要るときに出る、Microsoft の画面を WebView で開くシート |
| SSO の印 | CoCoToru のシングルサインオンの「ログイン情報を保存する」のクッキー（30 日。使うたびに延びる）。あれば Microsoft の画面なしで入り直せる |
| 更新用の鍵（トークン） | Cognito のリフレッシュトークン。EZCraft の分は Face ID でログインするため、L-Connec+ の分はサインインを省くために、キーチェーンに置く |
| 目隠し | アプリの切り替え画面に中身を写さないこと（`usePrivacyScreen`） |
| 書きかけ | 入力の途中。戻ろうとしたら確かめる（`useUnsavedGuard`） |
| 閲覧パスワード | 給与・賞与明細を開く前に聞くパスワード（イントラと同じもの） |
| 被配分者 | 金券の精算申請で、使った金額を分け合う人（申請者のほか） |
| 等級 | 給与の等級（`SC3` など）。金券の配分を等級で振り分けるときだけ、本人と選んだ被配分者の分を読む |
| 第１承認・最終承認 | 金券の精算申請の承認の段。第１承認の段は 3 人まで（経路の第１承認者も数える）で、最終承認者は外せない |
| 判定 | 金券の精算申請を、承認者が承認するか差し戻すこと |
| WTT | Walk the Talk（歩数のイベント）。アプリケーション ID `YIF_walk_the_talk` |
| 開発用のビルド | `npx expo run:ios`・`npm run android` で作る、自前の部品（`modules/`）入りのアプリ。Expo Go には自前の部品がないので、内部の口・歩数などは使えない |
| prebuild | `app.json` と config plugin から `ios/`・`android/` を作ること。`ios/`・`android/` は手で作らない・直さない |
