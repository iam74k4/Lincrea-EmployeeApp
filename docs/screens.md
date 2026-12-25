# 画面設計

画面の組み立て・行き来・あらましと、どの画面にも共通する部品と決まりをまとめる。
画面ごとの項目・操作・イベントと画面の画像は、アプリごとの文書（[下の「画面ごとの仕様」](#画面ごとの仕様)）に書く。
全体の形は [architecture.md](architecture.md)、データの流れは [data-flow.md](data-flow.md) を見る。

> この文書は 2026-12-14 時点のコードから書いた。画面の文言はコードからそのまま写した（「」の中）。
> 文言や流れを変えたら、この文書の表も直す。食い違ったらコードが正。

## 画面の組み立て

```mermaid
flowchart TB
  root["ルートの Stack（src/app/_layout.tsx）<br/>見出しなし。Stack.Protected で切り替える"]
  root -->|"session が null"| login["/login ログイン"]
  root -->|"session がある"| appStack["ログイン後の Stack（src/app/(app)/_layout.tsx）"]
  appStack --> my["/ マイアプリ<br/>いちばん下。戻る操作はない"]
  my --> tops["各アプリの最初の画面<br/>/tims ・ /rooms ・ /payslip ・ /tax-notice ・ /health ・ /qualifications ・ /walk ・ /vouchers"]
  tops --> more["その先の画面（押し出しで重ねる）"]
  appStack -.- hosts["シートの置き場（Stack の横に 1 つずつ）<br/>ReloginHost ・ RoomsSignInHost ・ VouchersSignInHost"]
```

- ログインした・ログアウトした瞬間に、`Stack.Protected` が画面の組を替える。画面は「次にどこへ行くか」を自分で決めない。
- 起動したときに前のログインを確かめているあいだは、画面の上に待ちの表示をかぶせる（[data-flow.md](data-flow.md#ezcraft) の「起動したとき」）。
- 画面を描く途中の思わぬ誤りは `ErrorBoundary` が受け、「表示できませんでした」と「もう一度試す」と版の名前を出す（`AppErrorScreen`）。
- iOS はシート（Modal）を出しているあいだ、その下から別のシートを出せない。そのため、どの画面からでも出る入り直し・サインインのシートは、
  ログイン後の Stack の横に 1 つずつ置く。選ぶ・探すシートと承認者の確認のシート（`ApproverSheet`）の中にも `ReloginHost` を置き、いちばん上のものだけが出す。

### 出し方の種類

| 種類 | 使う所 | 中身 |
| --- | --- | --- |
| 押し出し（push） | すべてのルート | ログイン後の Stack に重ねる。`presentation` は指定しない。戻るボタンは矢印だけ（`headerBackButtonDisplayMode: 'minimal'`） |
| 下のタブ | 勤怠 TiMS（`/tims`）・会議室予約（`/rooms`） | 1 つのルートの中で、パラメータ `tab` で替える。開いたタブは隠して残し、見えたときに、古くなっていれば読み直す（隠れているあいだに月が変わったら、見えたときに読む）。下のバーは浮いたガラスのバー（`TabBar`）で、押すほか、なぞっても替えられる。キーボードが出ているあいだは隠す |
| シート（全面） | 選ぶ・探す・サインイン・入り直し・承認者・閲覧パスワード | RN の `Modal`（`pageSheet`）。見出し・×（「閉じる」）・右の操作 |
| シート（小） | 日付・時刻、会議室の予約・選択・予約の詳細 | 下から出る透明の `Modal`（`Sheet compact`）。外を押すと閉じる |
| 下のバー | 選んでいるあいだの操作（一括コピー・残業の一括申請・会議室の時間の選択） | 画面の下に固定。押し手と選んだ数 |
| 確かめ・知らせ | 書き込みの前後 | `Alert`（`confirm`・`choose`・`notify`。下の「共通の決まり」） |

### 外からの入口

- **外からのリンク**（`lincrea://…` など）は中身を見ない（[src/app/+native-intent.tsx](../src/app/+native-intent.tsx)）。起動したリンクならいつもの最初の画面から始め、開いているときに来たリンクは何もしない。
  リンク 1 つで画面を開いて入力させたり押させたりできないようにするため。
- **勤怠登録の通知**を押すと勤務表を開く。勤務表を見ていれば勤務表のタブにし、勤怠のほかの画面にいれば勤務表まで戻し、ほかなら重ねて開く。

## 画面ごとの仕様

画面ごとに、画像・開き方・読み書きするもの・項目（表示・入力・ボタン）・操作とイベント（開いたとき・押したとき・戻ったときなど）・入力の確かめを書いた。

| 文書 | 画面 |
| --- | --- |
| [screens/login.md](screens/login.md) | ログイン・マイアプリ |
| [screens/tims.md](screens/tims.md) | 勤怠 TiMS（勤務表・工数・各種申請・承認待ち・勤怠実績登録・申請・残業一括申請・勤務表の承認と、そのシート） |
| [screens/payslip.md](screens/payslip.md) | 給与・賞与明細・明細・閲覧パスワードのシート・住民税の通知書 |
| [screens/health.md](screens/health.md) | 健康診断・予約登録・受診登録・配偶者受診登録 |
| [screens/qualifications.md](screens/qualifications.md) | 資格取得者の検索 |
| [screens/walk.md](screens/walk.md) | Walk the Talk・歩数の記録・歩数入力・目標歩数の設定・ランキング |
| [screens/rooms.md](screens/rooms.md) | 会議室予約（空き状況・予約一覧・会議室の 1 日・新規予約・予約の変更と、そのシート） |
| [screens/vouchers.md](screens/vouchers.md) | 金券（トップ・わたす・受け取り/受け渡しの詳細・精算申請・申請の詳細・承認・判定・領収書） |
| [screens/sheets.md](screens/sheets.md) | 画面をまたいで出るシート（入り直し・サインイン・人を探す・一覧から選ぶ・日付・時刻） |

画像は審査用のデモ（見本のデータ。[data-flow.md](data-flow.md#審査用のデモ)）を Web で描いて撮ったもので、本物の社員のデータは写っていない。
iPhone・Android の見た目とは、見出しの戻る矢印・アイコン（Web は Android と同じ Material Symbols）・シートの形・Liquid Glass が少し違う。
デモで出せない画面（承認者だけの承認待ち・勤務表の承認・チームの有休取得日数、閲覧パスワード、サインイン・入り直し）は画像がない。
画面を変えたら、[scripts/screenshots/](../scripts/screenshots/README.md) で撮り直す。

## 画面一覧

目隠し = アプリの切り替え画面に中身を写さない（`usePrivacyScreen`）。書きかけ = 入力の途中で戻ろうとしたら確かめる（`useUnsavedGuard`）。

| URL（パラメータ） | 見出し | 画面（`src/screens/`） | 目隠し | 書きかけ | 仕様 |
| --- | --- | --- | --- | --- | --- |
| `/login` | （なし） | `LoginScreen.tsx` | | | [ログイン](screens/login.md) |
| `/` | マイアプリ | `MyAppsScreen.tsx` | | | [ログイン](screens/login.md) |
| `/tims`（`tab`・`month`） | 勤務表・工数・各種申請・承認待ち | `tims/TimsTabs.tsx` → `AttendanceScreen`・`KosuScreen`・`ApplyHomeScreen`・`ApprovalScreen` | | | [勤怠](screens/tims.md) |
| `/tims/day`（`date`・`emp`） | 勤怠実績登録 | `tims/DayScreen.tsx` | | ✓ | [勤怠](screens/tims.md) |
| `/tims/member`（`emp`・`month`・`applyNo`） | 勤務表の承認 | `tims/AttendanceScreen.tsx` | | | [勤怠](screens/tims.md) |
| `/tims/team-leave` | チームの有休取得日数 | `tims/TeamLeaveScreen.tsx` | | | [勤怠](screens/tims.md) |
| `/tims/apply/new`（`form`・`date`） | 申請の種類（例: 残業申請） | `tims/ApplyScreens.tsx` の `NewApplyScreen` | | ✓ | [勤怠](screens/tims.md) |
| `/tims/apply/over`（`dates`） | 残業一括申請 | `tims/OverApplyScreen.tsx` | | ✓ | [勤怠](screens/tims.md) |
| `/tims/apply/[no]` | 申請の詳細 | `tims/ApplyScreens.tsx` の `ApplyDetailScreen` | | | [勤怠](screens/tims.md) |
| `/tims/apply`・`/tims/approval` | — | `/tims` の各種申請・承認待ちのタブへ送るだけ | | | [勤怠](screens/tims.md) |
| `/payslip` | 給与・賞与明細 | `payslip/PayslipListScreen.tsx` | ✓ | | [給与](screens/payslip.md) |
| `/payslip/detail`（`kind`・`date`・`raw`・`title`・`year`） | 給与明細・賞与明細・SAP賞与明細・源泉徴収票 | `payslip/PayslipDetailScreen.tsx` | ✓ | | [給与](screens/payslip.md) |
| `/tax-notice` | 住民税の通知書 | `payslip/TaxNoticeScreen.tsx` | ✓ | | [給与](screens/payslip.md) |
| `/health` | 健康診断 | `health/HealthScreen.tsx` | ✓ | | [健康](screens/health.md) |
| `/health/reserve`（`year`） | 予約登録 | `health/CheckupFormScreens.tsx` の `ReservationScreen` | ✓ | ✓ | [健康](screens/health.md) |
| `/health/result`（`year`） | 受診登録 | 同 `ResultScreen` | ✓ | ✓ | [健康](screens/health.md) |
| `/health/spouse`（`year`） | 配偶者受診登録 | 同 `SpouseScreen` | ✓ | ✓ | [健康](screens/health.md) |
| `/qualifications` | 資格取得者の検索 | `qualifications/QualificationsScreen.tsx` | | | [資格](screens/qualifications.md) |
| `/walk` | Walk the Talk | `walk/WalkHomeScreen.tsx` | | | [Walk](screens/walk.md) |
| `/walk/steps` | 歩数の記録 | `walk/WalkCalendarScreen.tsx` | | | [Walk](screens/walk.md) |
| `/walk/week`（`week`） | 歩数入力 | `walk/WalkWeekScreen.tsx` | | ✓ | [Walk](screens/walk.md) |
| `/walk/goal` | 目標歩数の設定 | `walk/WalkGoalScreen.tsx` | | ✓ | [Walk](screens/walk.md) |
| `/walk/ranking` | ランキング | `walk/WalkRankingScreen.tsx` | | | [Walk](screens/walk.md) |
| `/rooms`（`tab`） | 空き状況・予約一覧 | `rooms/RoomsTabs.tsx` → `AvailabilityScreen`・`MyReservationsScreen` | | | [会議室](screens/rooms.md) |
| `/rooms/room`（`roomId`・`date`・`change`） | 拠点と会議室の名前 | `rooms/RoomDayScreen.tsx` | | | [会議室](screens/rooms.md) |
| `/rooms/new`（`roomId`・`date`・`start`・`end`・`title`・`kindId`） | 新規予約 | `rooms/ReservationFormScreen.tsx` | | ✓ | [会議室](screens/rooms.md) |
| `/rooms/edit`（`id`・`roomId`・`start`・`end`・`title`・`kindId`。`date` はない） | 予約の変更 | 同 | | ✓ | [会議室](screens/rooms.md) |
| `/vouchers` | 金券 | `vouchers/VouchersScreen.tsx` | | | [金券](screens/vouchers.md) |
| `/vouchers/give` | 金券をわたす | `vouchers/GiveScreen.tsx` | | ✓ | [金券](screens/vouchers.md) |
| `/vouchers/transfer`（`id`・`direction`） | 受け取りの詳細・受け渡しの詳細 | `vouchers/TransferScreen.tsx` | | | [金券](screens/vouchers.md) |
| `/vouchers/apply`（`id`） | 申請の詳細 | `vouchers/ApplyScreen.tsx` | ✓ | | [金券](screens/vouchers.md) |
| `/vouchers/new` | 金券精算申請 | `vouchers/NewApplyScreen.tsx` | ✓ | ✓ | [金券](screens/vouchers.md) |
| `/vouchers/approvals` | 承認 | `vouchers/ApprovalsScreen.tsx` | | | [金券](screens/vouchers.md) |
| `/vouchers/judge`（`id`） | 申請の判定 | `vouchers/JudgeScreen.tsx` | ✓ | ✓ | [金券](screens/vouchers.md) |
| `/vouchers/receipt`（`applyId`・`index`） | 領収書（i / n）。1 枚なら「領収書」 | `vouchers/ReceiptScreen.tsx` | ✓ | | [金券](screens/vouchers.md) |

ルートのファイルは URL と同じ場所にある（例: `/tims/day` → `src/app/(app)/tims/day.tsx`。`/login` だけ `src/app/login.tsx`）。
ルートはパラメータを確かめ、見出しを付け、画面を出すだけ。パラメータが正しくなければ、何も出さないか「…一覧から開き直してください」と出す。

## ログインとマイアプリ

画面ごとの項目・操作・イベントと画像: [screens/login.md](screens/login.md)

```mermaid
flowchart LR
  login["/login"] -->|"パスワード・Face ID・デモ"| my["/ マイアプリ"]
  my -->|"RN の画面があるアプリ"| app["各アプリの最初の画面"]
  my -->|"画面がないアプリ"| web["「パソコンの EZCraft（Web）で使ってください」"]
  my -->|"止まっているアプリ"| stop["「起動できません」"]
  my -->|"ログアウト"| login
```

### ログイン（`/login`）

上から: 会社のロゴ → 「ユーザー名」「パスワード」（目のボタンで見せる・隠す） → 「ユーザー名を保持する」 →
「次から Face ID でログイン」（生体認証が使えるときだけ。名前は端末で替わる） → 誤りの文 → 「ログイン」 →
「Face ID でログイン」（この端末に鍵があるときだけ） → 「パスワードをお忘れの方はこちら」「ログイン方法がご不明な方はこちら」 → 版の名前。

- 審査用のデモの ID とパスワードなら、サーバーにつながずにデモで入る（[data-flow.md](data-flow.md#審査用のデモ)）。
- ログインの前に `prepareLogin` で、前の人の CoCoToru・L-Connec+ のサインインを消す。
- 「パスワードをお忘れの方」「ログイン方法」は、説明の Alert から Web 版のログイン画面をブラウザで開く。
- 誤りは、Cognito の答えを日本語にして出す（「ユーザー名またはパスワードが違います。」など）。通信の誤りは「通信できませんでした。…」。

### マイアプリ（`/`）

- 大きな見出し「マイアプリ」。右上にログアウト。アプリが 8 つより多いときだけ、見出しの下に「アプリを検索」。
- 一覧はシステムごとの見出し（「EZCraft」→「CoCoToru」→「L-Connec+」）で分け、中は `knownApps.ts` の順（よく使うものを上）。
- 行はアイコン・名前・止まっていれば「停止中」と矢印（`MyAppRow`）。続けて押しても 0.8 秒は 1 回にする。
- 前回の一覧の控えをすぐ出し、サーバーの答えで入れ替える。読めなかったら控えを引っ込めて「もう一度読み込む」を出す
  （一覧を出したあとなら、上に「一覧を新しくできませんでした」）。画面に戻るたび・アプリが表に戻るたびに読み直す。
- ログアウトは「{ユーザー名} からログアウトしますか？」で確かめる（[data-flow.md](data-flow.md#ログアウトと別の人のログイン)）。
- 下に版の名前（`v1.0.0（ビルド番号・コミット）`）。デモのときは上に黄色の「デモ: 見本のデータです。…」。

## 勤怠 TiMS

画面ごとの項目・操作・イベントと画像: [screens/tims.md](screens/tims.md)

```mermaid
flowchart LR
  my["マイアプリ"] --> tabs
  notice["勤怠登録の通知"] --> tabs
  subgraph tabs["/tims 下のタブ"]
    sheet["勤務表"]
    kosu["工数"]
    applyTab["各種申請"]
    approvalTab["承認待ち<br/>承認者だけ"]
  end
  sheet -->|"日を押す"| day["/tims/day<br/>勤怠実績登録"]
  kosu -->|"日ごとの行"| day
  sheet -->|"右へなぞる・＋"| kinds["新規申請のシート<br/>7 種類"]
  day -->|"＋ 申請"| kinds
  kinds --> applyNew["/tims/apply/new<br/>申請の入力"]
  day -->|"残業申請・休暇の申請"| applyNew
  sheet -->|"未申請の残業 → 次へ"| over["/tims/apply/over<br/>残業一括申請"]
  applyNew -->|"次へ"| approver["承認者の確認のシート"]
  over -->|"次へ"| approver
  sheet -->|"勤務表を申請"| approver
  applyTab -->|"申請の行"| detail["/tims/apply/[no]<br/>申請の詳細"]
  approvalTab -->|"申請の行"| detail
  day -->|"申請の行"| detail
  applyTab -->|"勤務表の行"| member["/tims/member<br/>勤務表の承認"]
  approvalTab -->|"勤務表の行"| member
  approvalTab -->|"チームの有休取得日数"| teamLeave["/tims/team-leave<br/>チームの有休取得日数"]
  member -->|"日を押す"| day
```

### 下のタブ（`/tims`）

| タブ | 見出し | 中身 |
| --- | --- | --- |
| 勤務表 | 勤務表 | 月の日ごとの登録と、申請・承認の状態 |
| 工数 | 工数 | 月のプロジェクトごと・日ごとの工数（見るだけ） |
| 申請 | 各種申請 | 自分の申請の一覧 |
| 承認 | 承認待ち | 承認する申請の一覧。**承認者だけ**に出し、承認待ちの数を札に出す（デモの人は承認者でないので出ない） |

勤務表と工数は同じ月を使う。勤務表のタブでは日の行を左右になぞるので、戻る操作は画面の左の端からだけにする。

### 勤務表（タブ）

- 上から: 月の切り替え（‹ `YYYY年M月` と状態の札 ›） → お知らせ（勤務表の締め日・会社のお知らせ） → 合計
  （「未登録」「出勤」「総労働」「時間外」、有休の残り・健康管理時間、却下の理由） →
  「未申請の残業が N 日あります」（押すと残業の一括申請を選ぶ） → 「日ごと」の行 → 「勤務表を申請」。
- 日の行: 日付・時刻・テレワーク・勤務の種類・申請の状態。過去の未登録の日は「未登録」の札。休日は低い行にする。今日は色を付ける。
- 右上: 「一括コピー」（コピー元を選び、コピー先を選んで「登録」）と「新規申請」。
- 日の行を左になぞると「削除」、右になぞると「申請」（その日の新規申請）。
- 「勤務表を申請」は承認者の確認のシート（第1承認者は必須、第2承認者はなくてよい）を出して申請する。

### 勤怠実績登録（`/tims/day`）

- 上から: 前の日・次の日の矢印と日付 → 見るだけのときの知らせ → 「申請」（その日の申請と「＋ 申請」） →
  「勤務」（出勤・退勤、休憩 4 つまで、休暇。「別の日からコピー」） → 「工数」（プロジェクト・作業内訳・時間・テレワーク・メモ。6 つまで。
  合計と勤務の時間が合っているか） → 「備考」 → 下に「削除」「登録」。
- 休暇は申請済みの日だけ選べる。1 日の休暇なら、勤務と工数なしで登録する。
- 見るだけになるのは、月の勤務表が申請中・承認済みのとき、見る人の雇用区分が「一般」でほかの人の日（`emp`）のとき、システムの利用開始日より前の日（上に理由を出す）。
- 「登録」は確かめを出さずに書く（休憩がなく 6 時間を超えるときだけ「確認」を出す）。下に引くと読み直す（入れている内容は残す）。

### 申請（`/tims/apply/new`・`/tims/apply/over`・`/tims/apply/[no]`）

- 申請の入力: 種類ごとに日付・時刻・理由（必須）・備考。休暇の申請では休暇の残りも出す。有給は「期間指定」と「日付指定」（日ごとに 1 件）。
  残業は勤務の実績から時刻を入れておく。「次へ」で承認者の確認のシートを出す。
- 残業一括申請: 選んだ日ごとの残業の時刻と、共通の理由・備考・承認者。日ごとに 1 件ずつ申請し、できなかった日を知らせる（`screens/tims/bulkApply.ts`）。
- 申請の詳細: 申請の中身と承認の状況。自分の番の承認者（申請者でない）には「承認」「却下」、申請者には「取消」、自分が自分の承認者なら「承認」「取消」を出す。その月の勤務表が承認済みなら「取消」は出さない。却下・取消は理由が要る。
- 申請の入力・残業一括申請・勤務表の申請は、承認者の確認のシートの「申請」でそのまま出す（もう一度は確かめない）。

### 承認待ち（タブ）と勤務表の承認（`/tims/member`）

- 承認待ち: 「氏名」「申請の種別」「承認状況」（どれも選ぶ欄。重ねると全部に合うもの）。承認状況は、はじめは「承認待ち」（自分の番のもの）。左の丸で選んで「承認（N件）」（一括の却下はない。却下は 1 件ずつ理由を書く）。
- チームの有休取得日数（`/tims/team-leave`）: 承認待ちのいちばん上の行から開く。自分が第1か第2の承認者になっているメンバーの、年度ごとの取得日数（今日まで。取得の少ない順）。
- 勤務表の承認: 相手の勤務表（見るだけ）と、下に「承認」のコメントと「却下」「承認」。

## 給与・賞与明細と住民税の通知書

画面ごとの項目・操作・イベントと画像: [screens/payslip.md](screens/payslip.md)

```mermaid
flowchart LR
  my["マイアプリ"] --> list["/payslip<br/>給与・賞与明細"]
  list -->|"明細を押す（まだ確かめていない）"| pw["閲覧パスワードのシート"]
  pw -->|"確かめた"| detail["/payslip/detail"]
  list -->|"明細を押す（確かめ済み）"| detail
  detail -->|"PDF を保存"| preview["端末のプレビュー<br/>共有から保存・印刷"]
  my --> tax["/tax-notice<br/>住民税の通知書"]
  tax -->|"ファイルを押す"| preview
```

- **一覧**: 「年」（今年から 2022 年まで）と「明細」の行（支給日と、「賞与」「SAP賞与」「源泉徴収票」の札。給与と、名前にその字が入っているものには札を出さない）。
- **閲覧パスワードのシート**: 「パスワード」（「イントラと同じパスワードです。」）・「開く」・「Face ID で開く」（覚えさせていれば、開いたらすぐ試す）。
  手で入れて開けたら、まだ覚えさせておらず、前に「使わない」と答えていない人にだけ、閉じたあとに「次から Face ID で開きますか？」と聞く。一度開けたら、一覧を閉じるまでは聞かない。
- **明細**: 名前・所属・支給日と差引支給額のカード → 組ごとの項目（給与は勤怠・支給・控除・合計・年間の累計。源泉徴収票は受給者・支払と税額 ほか） →
  「PDF を保存」（見えない Web 画面で会社の帳票を作る。デモにはない）。
- **住民税の通知書**: 年度（6 月より前は前の年）のファイルの行。押すと端末のプレビュー（開けない種類は共有）で開く。閲覧パスワードは聞かない。
- 3 つとも目隠しをする。

## 健康診断

画面ごとの項目・操作・イベントと画像: [screens/health.md](screens/health.md)

```mermaid
flowchart LR
  my["マイアプリ"] --> home["/health<br/>健康診断"]
  home --> reserve["/health/reserve<br/>予約登録"]
  home --> result["/health/result<br/>受診登録"]
  home -->|"配偶者がいると確かめたら"| spouse["/health/spouse<br/>配偶者受診登録"]
  result -->|"未予約: 予約登録へ（置き換え）"| reserve
```

- **トップ**: 受診年度（2 年以上あるときだけ選ぶ） → 「予約登録」「受診登録」「配偶者受診登録」 → 精算と結果票の注意 → 「お知らせ」（新しい 5 件を読み、1 年より前のものを除いて 3 件まで）。
- **予約登録**: 受診者・所属 → 「予約情報」（状態・健診種別・健診予定日・健診機関種別・健診機関名）。下に「登録」、予約済みなら「取消」「更新」。受診済み、または社内精算・結果票の提出が済んでいれば変えられない。
- **受診登録**: 予約情報（見るだけ） → 「受診情報」（状態・受診日・健診機関）。未予約なら「予約登録へ」。結果票を提出済みなら変えられない。
- **配偶者受診登録**: 配偶者の名前・受診日・健診機関。精算済みなら変えられない。
- 4 つとも目隠しをする。予約の登録・更新・取消と、受診の取消のあとに知らせのメールを送る。受診の登録は、受診日か健診機関名が変わったときだけ送る。配偶者は送らない。
- 3 つの入力の画面は、下に引くと読み直す（健診の行が変わっていなければ入力は残す）。

## 資格取得者の検索

画面ごとの項目・操作・イベントと画像: [screens/qualifications.md](screens/qualifications.md)

- 「条件」（取得年度・「春・秋」・資格名・姓・名） → 「クリア」「検索」 → 結果（件数と、名前・試験・年度の行）。
- 条件を選ぶ前は「条件を選んで「検索」を押してください。」、当てはまらなければ「該当する人はいません。」。

## Walk the Talk

画面ごとの項目・操作・イベントと画像: [screens/walk.md](screens/walk.md)

```mermaid
flowchart LR
  my["マイアプリ"] --> home["/walk"]
  home -->|"歩数を入力（期間中）"| week["/walk/week<br/>歩数入力"]
  home -->|"歩数の記録"| steps["/walk/steps<br/>歩数の記録"]
  home -->|"目標歩数の設定"| goal["/walk/goal"]
  home -->|"ランキング（発表のあいだは押せない）"| ranking["/walk/ranking"]
  steps -->|"この週の歩数を入力"| week
  steps -->|"目標歩数の設定"| goal
```

- **トップ**: 「WTT 基本ポイント」 → 1 日の目標・累計・社員の平均 → いまいる場所の写真と、次の場所までの歩数 → 「歩数を入力」（期間外は「記録を見る」） → 記録・目標・ランキングの行。
- **歩数の記録**: 今週の合計・累計・平均・目標と進み具合 → 週ごとの 7 日のます（目標に届いた日は緑）。
- **歩数入力**: 7 日の歩数の欄。打てる週では、ヘルスケア（ヘルスコネクト）の今日までの歩数が欄の数より多い日にだけ入れる（打っている欄は変えない）。期限を過ぎた週は見るだけ。
- **目標歩数の設定**: 週ごとの 1 日の目標（変更の期限まで）と、基準の目標と係数の表。どれかの週が 0 歩か空（期限を過ぎて未設定の週も）なら登録できない。
- **ランキング**: 「個人」「団体」・絞り込み・自分の順位・更新の時点。1〜3 位はメダルの色。

## 会議室予約

画面ごとの項目・操作・イベントと画像: [screens/rooms.md](screens/rooms.md)

```mermaid
flowchart LR
  my["マイアプリ"] --> tabs
  subgraph tabs["/rooms 下のタブ"]
    free["空き状況<br/>拠点の全会議室の時間割"]
    mine["予約一覧<br/>今後・過去"]
  end
  free -->|"会議室の名前"| room["/rooms/room<br/>会議室の 1 日"]
  free -->|"空きを押して枠を作る → 予約"| quick["予約のシート<br/>件名・種別"]
  room -->|"同じ"| quick
  quick -->|"詳細も入力"| newForm["/rooms/new<br/>新規予約"]
  free -->|"予約を押す"| rsheet["予約の詳細のシート"]
  room -->|"予約を押す"| rsheet
  mine -->|"行を押す"| rsheet
  rsheet -->|"変更: 時間割で動かせる"| move["時間割の上で枠を動かす"]
  rsheet -->|"変更: 動かせない"| edit["/rooms/edit<br/>予約の変更"]
  mine -->|"時間割を見る・変更"| room
```

### 空き状況（タブ）と会議室の 1 日（`/rooms/room`）

- 上から: 拠点（2 つ以上のとき） → 日の切り替え（前・次の営業日、日付を押すと暦、「今日」） → 使い方の一言 → 時間割 → 下のバー。
- 時間割は、会議室を列、時刻を行にした格子（`DayGrid.tsx`、寸法は `rooms/gridGeometry.ts`、指の扱いは `rooms/gridGesture.ts`）。過去の時間は薄く、いまの時刻に赤い線。
  - 空きを押す: 1 時間の枠（次の予約まで）を作る。長押しで枠を作って持ち上げる。
  - 枠を長押しして動かす: 縦は刻みごと、横は指の下の会議室の列へ（隣の列に 12pt 入ってから）。端に寄せると横に送る。
    持ち上げた枠は大きく影を付け、元の位置に点線の「元の位置」、上の名前の帯で移る先を光らせ、札に時刻と会議室を出す。
  - 枠の上下のつまみで、始め・終わりを変える（となりの予約で止まる）。
  - 見るだけの会議室（`permission` 1）の列では枠を灰色の点線「閲覧のみ」にし、離すと最後に置けた所へ戻す。
- 下のバー（枠を選んでいるとき）: 日付・会議室（押すと「会議室を選択」のシート。空き・重複あり・閲覧のみ）・前後にずらす・長さ（30分〜2時間）・「予約」。
- 予約のシート: 件名（必須。最近使った件名の札）・種別・「詳細も入力」・「予約」。確かめは出さず、できたら下に「予約しました」と「取り消す」を 8 秒出す。
- 予約を押すと予約の詳細のシート（日時・会議室・主催者・参加者・詳細）。変えられる予約で、まだ終わっていなければ「取消」「変更」。
- 空き状況と会議室の 1 日では、戻る操作を画面の左の端からだけにする（時間割を右へなぞる指で、前の画面へ戻らないように）。

### 予約一覧（タブ）・新規予約・予約の変更

- 予約一覧: 「今後の予約」「過去の予約」・件数・行（日時・会議室・件名）。押すと予約の詳細のシート。
- 新規予約・予約の変更: 「場所」（拠点・会議室） → 「日時」（日付・時間） → 「空き状況」（その会議室のその日の予約と重なり） → 「内容」（件名・種別） → 「詳細」。
  確かめてから書き、できたら知らせて戻る。
- 日付は `RoomRules.days` と祝日の外を選ばせない（`isRoomDay`）。見るだけの会議室は予約の会議室に出さない。

## 金券

画面ごとの項目・操作・イベントと画像: [screens/vouchers.md](screens/vouchers.md)

```mermaid
flowchart LR
  my["マイアプリ"] --> home["/vouchers<br/>金券"]
  home -->|"わたす"| give["/vouchers/give"]
  home -->|"精算申請"| newApply["/vouchers/new<br/>金券精算申請"]
  home -->|"判定待ち"| approvals["/vouchers/approvals<br/>承認"]
  home -->|"履歴: 受け取り・受け渡し"| transfer["/vouchers/transfer"]
  home -->|"履歴: 精算申請・インセンティブ"| applyDetail["/vouchers/apply<br/>申請の詳細"]
  approvals -->|"未判定"| judge["/vouchers/judge<br/>申請の判定"]
  approvals -->|"判定済み"| applyDetail
  applyDetail -->|"判定（自分の番）"| judge
  applyDetail -->|"領収書"| receipt["/vouchers/receipt"]
  judge -->|"領収書"| receipt
```

- **トップ**: 「所有金券」（合計と有効期限ごと。期限が近いものに札） → 「わたす」「精算申請」 → 「承認」の判定待ちの数 → 「履歴」（下まで送ると続きを読む）。
- **金券をわたす**: 所有金券（わたしたあとの残り） → 相手ごとに有効期限ごとの金額 → 「相手を選択」（選んだあとは「相手を追加」。探すシートで何人でも） → メッセージ。下に「N円をわたす」（合計が 0 円のあいだは「わたす」で押せない）。
- **金券精算申請**: 申請種別 → 基本情報（金券使用額・振込先口座・利用区分・使用日・人数） → リアル/オンライン → 摘要・理由・備考 →
  領収書（写真を撮る・選ぶ。20 枚まで）と合計金額 → 被配分者（1 人 1 行。左へなぞると外す。「等級で自動振り分け」） → 承認者（変えられる。第１承認者は承認ルートから入った人も含めて 3 人まで。最終承認者は外せない）。
  入力の誤りは Web 版と同じ順・同じ文でまとめて出す。自動振り分けが入っていて被配分者がいるあいだは、等級を読み込むまで「申請」を押せない（読めなかったら押せて、金額は手で打つ）。
- **承認**: 「未判定」「判定済み」と、申請者・日付・利用区分・金額・状態の行（下まで送ると続きを読む）。
- **申請の詳細・申請の判定**: 金券使用額と状態 → 「あなたの判定」「あなたへの配分」 → 申請の中身・領収書・被配分者・承認状況。判定は「判定コメント」と「差し戻し」「承認」。
- **領収書**: 画像は押すと端末のプレビューで拡大、PDF は「PDF を開く」。2 枚以上なら「前へ」「次へ」。
- 精算申請・申請の詳細・判定・領収書は目隠しをする（承認の一覧と、受け取り・受け渡しの詳細はしない）。

### 人を探すシート

項目・操作・イベントと画像は [screens/sheets.md](screens/sheets.md)。

わたす相手・被配分者・承認者は、探すシート（`SearchField`）で選ぶ。

- 名前・かな・社員番号・部署で探し、同じ部署の人を先に、かな順で出す（50 人まで）。自分と、もう選んだ人は出さない。打つのが止まって 0.25 秒で探す。
- 何人でも選べるもの（わたす相手・被配分者）は行に印を付け、見出しの右の「追加（N）」でまとめて入れる。承認者は 1 人を押すと閉じる。
- 被配分者は、本部・ブロック・チームでもまとめて選べる（何も打たないときは自分の所属を「所属でまとめて選ぶ」に出す。10 件まで）。
- シートの中からはサインインのシートを出せないので、サインインが要るときは「入力画面を開き直してください」と出す。

## サインイン・入り直しのシート

画面ごとの項目・操作・イベントと画像: [screens/sheets.md](screens/sheets.md)

| シート | 出るとき | 中身 |
| --- | --- | --- |
| ログインし直す（`ReloginSheet`） | EZCraft のログインが切れ、Face ID で入り直せなかった | 「ログインの有効期限が切れました。ログインし直すと、入力中の内容はそのままで続けられます。」・Face ID でログイン・ユーザー名（変えられない）・パスワード・「ログイン」・「ログアウト」（「ログアウトすると、入力中の内容は消えます。」） |
| CoCoToru にサインイン（`RoomsSignInSheet`） | 会議室予約で CoCoToru のサインインが要る | メールアドレスは自動で送り、Microsoft の画面だけを出す。自動で進めないときだけ「メールアドレス」の欄。「最後に使ってから 30 日間は、サインインを省略できます。」 |
| L-Connec+ にサインイン（`VouchersSignInSheet`） | 金券で L-Connec+ のサインインが要る | Microsoft の画面だけを出す（メールアドレスは login_hint で渡す）。失敗したら「もう一度サインイン」 |

閉じると、止まっていた読み込みは「サインインが必要です」と「サインイン」の押し手（入り直しは「いま使えません」と「読み直す」）になる。

CoCoToru と L-Connec+ のシートは、同じ部品でできている（`src/components/SignInSheet.tsx`）: 枠（`SignInSheetFrame`。見出し・閉じる押し手、閉じ終えてから答えを返す）、
WebView（`SignInWebView`。開いてよい画面と枠は相手ごとに渡し、ほかの https の画面は端末のブラウザーで開く。決まりは `src/components/webViewRules.ts` の `signInNavigation`）、
読み込み中の表示（`SignInProgress`）。シートを出す頼みは、相手ごとに `src/core/sheetRequest.ts` の `createSheetRequest` で 1 つ作る（同時の頼みは 1 枚にまとめる）。
会議室予約の書き込みの途中でサインインのシートを閉じたときは「CoCoToru にサインインしていないため、処理できませんでした。」と出す。

## 共通の部品

`src/components/ui/` に置く。画面は、なるべくこれらを組み合わせて作る。

| 部品 | ファイル | 使い道 |
| --- | --- | --- |
| `Screen` | `kit.tsx` | 縦に送る画面。下に引いて読み直し（`onRefresh` があるとき）。下に固定の押し手（`footer`。使えるときはガラス）。キーボードをよける |
| `CardList` | `kit.tsx` | 長い一覧（1 枚のカードに並べる）。`header`・`title`・下まで送ったら続きを読む（`onEndReached`） |
| `Loaded` | `kit.tsx` | 読み込み中・失敗・前の結果の上の知らせを、どの画面も同じに出す。`signIn` の文を渡すと、サインインのシートを閉じて読めなかったときに「サインインが必要です」と押し手を出す（会議室予約・金券） |
| `Section`・`Row`・`Field`・`TextArea`・`SwitchRow`・`Segmented`・`Badge`・`Button`・`Empty`・`Note` | `kit.tsx` | 設定アプリの形の組（灰色の見出し・白いカード・下の注）と、その中の行・入力・札・押し手 |
| `Sheet`・`PickerRow`・`DateField`・`MultiDateField`・`TimeField`・`TimeRange`・`SelectField`・`SearchField` | `pickers.tsx`（入口。中身は `pickers/` に種類ごと） | 選ぶ・探すシートと、その入口の行 |
| `SwipeToDelete`・`SwipeGroup` | `swipe.tsx` | 左へなぞって「削除」（半分より先で消す）、右へなぞって別の操作。開くのは 1 行だけ |
| `TabBar`・`TabScreens` | `tabBar.tsx` | 浮いたガラスの下のタブと、タブの画面の入れ物（一度開いたタブは消さずに隠す。勤怠・会議室予約） |
| `useServerData`・`useReloadOnFocus`・`useWithSession` | `useServerData.ts` | 読み込み（[data-flow.md](data-flow.md#読み込みの流れ)） |
| `useWrite`・`confirm`・`choose`・`notify` | `useWrite.ts` | 書き込みと確かめ・知らせ（[data-flow.md](data-flow.md#書き込みの流れ)） |
| `useUnsavedGuard` | `useUnsavedGuard.ts` | 書きかけで戻ろうとしたら確かめる |
| `usePrivacyScreen` | `usePrivacyScreen.ts` | アプリの切り替え画面の目隠し |
| `useKeyboardOverlap`・`revealFocusedInput` | `useKeyboard.ts` | キーボードに隠れる入力欄を見える所へ送る |

`src/components/` の直下には、ほかの部品を置く: `UnavailableView`（つながらない・使えない）・`AppErrorScreen`・`ReloginSheet`・`SignInSheet`（CoCoToru・L-Connec+ のサインインのシートの部品）・`MyAppRow`・`AppIcon`・
`GlassButton`（Liquid Glass。使えない・透明度を下げる設定なら塗りの押し手）・`HiddenWebPage`（見えない Web 画面。明細の PDF だけ。上の枠は開いたページと同じホストの https だけを読み、知らせもそのホストからだけ受け取る。読まない先は端末でも開かない。`components/webViewRules.ts`）。

## 共通の決まり

### 読み込みの見せ方

| 様子 | 見せ方 |
| --- | --- |
| まだ何もない | くるくる（読み上げは「読み込み中」） |
| 何もないまま失敗 | `UnavailableView`: 「つながっていません」か「いま使えません」・その文・「読み直す」 |
| 前の結果を出したまま読み直して失敗 | 前の結果の上に「新しくできませんでした」・その文・「もう一度読み込む」 |
| サインインが要る（会議室予約・金券） | 「サインインが必要です」・説明・「サインイン」 |
| 中身がない | `Empty`（「申請はありません」「今後の予約はありません」など） |
| デモ | 会議室予約・金券は「サンプルデータです。…」（金券の領収書の画面は出さない。わたす・精算申請は読み込んだあと）、勤務表は「お知らせ」に「これはデモです。…」（月の初めの 2 営業日と最後の営業日は締め日のお知らせ）、マイアプリは黄色の知らせ |

下に引くと読み直す画面が多い。入力の画面でも、勤怠実績登録と健康診断の 3 つは引いて読み直せる（入力は残す）。どの画面かはアプリごとの文書の「操作とイベント」。画面に戻ったときは、登録・申請などを書いたあとと、読んでから 60 秒たったときだけ読み直す（`useReloadOnFocus` と `reloadIfStale`。[data-flow.md](data-flow.md#読み込みの流れ)）。

### 書き込みの確かめと知らせ

- 押し手 → `confirm`（「いいえ」と操作の名前。消す操作は赤） → 書く → `notify`（「OK」だけ）で結果。終わるまで二度押しは効かない（`guard`）。
- 確かめの題は操作の名前（「勤怠実績登録」「会議室予約」「金券精算申請」など）、文は「…します。よろしいですか？」「以下の内容で…しますか？」。
- 入力の誤りは題を「入力項目エラー」にし、Web 版と同じ文を出す。金券の精算申請は誤りをまとめて「・」で並べる。
  確かめる関数は機能のフォルダにあり（`timsRules.ts`・`applyRules.ts`・`roomRules.ts`・`voucherRules.ts`）、画面が先に呼んで文を出す。勤怠の日の登録・勤怠の申請・金券の受け渡しと判定は、取り先（`*Source.ts`）でも書く前に同じ確かめをする。
- 知らせのメールを送る書き込み（勤怠の申請・承認など）は、書けたがメールを送れなかったときに「…しました。ただし、…メールを送れませんでした。」と出す（書き込みは戻さない。[data-flow.md](data-flow.md#書き込みとトランザクション)）。
- 書けたか分からないときは「…読み直して、…確かめてください。」と出し、送り直さない。
- 確かめを出さない書き込み: 会議室の予約のシート（下の知らせから「取り消す」「元に戻す」）、勤怠実績登録の「登録」、勤怠の申請（承認者の確認のシートが確かめを兼ねる）、Walk の歩数の「保存」。勤務表の行を左になぞる「削除」は、できても知らせない。

### 書きかけ

入力のある画面は `useUnsavedGuard(書きかけか)` を使う。戻るボタン・端からなぞる・Android の戻るで
「入力を捨てて戻りますか？」（「入力を続ける」「戻る」）と聞く。書き終えたら `leave()` で聞かずに戻る。
勤怠実績登録で前・次の日へ移るときは「入力を捨てて移りますか？」と聞く。

### 目隠し

給与・賞与明細・住民税の通知書・健康診断・金券の精算申請・詳細・判定・領収書は、アプリの切り替え画面に中身を写さない
（iPhone はぼかし、Android は `FLAG_SECURE` でスクリーンショットも止まる。[src/platform/privacyScreen.ts](../src/platform/privacyScreen.ts)）。
同僚の金額・等級や個人の健康・給与を出す画面を足したら、`usePrivacyScreen('名前')` を付ける。

### 見た目

- 色と寸法は [src/core/theme.ts](../src/core/theme.ts) の 1 か所。画面のコードに色を直接書かない（`useColors()` で受け取る）。
- ライトとダークは端末の設定に合わせる。iOS 26 に合わせ、灰色の地に白いカード（ダークは黒い地に濃い灰色）。
- ガラス（Liquid Glass）は浮かせる操作（押し手・下のバー・タブ）だけ。一覧や入力欄はガラスにしない（読みやすさのため）。
- アイコンは意味の名前（`close`・`share` など）で書き、iPhone の SF Symbols と Android の Material Symbols の名前は [src/platform/icons.tsx](../src/platform/icons.tsx) だけに書く。
- 会社のデータの半角カナ・全角英数は、見せるときだけ読みやすい字にそろえる（[src/core/text.ts](../src/core/text.ts)）。
- 版の名前（ログイン・マイアプリ・誤りの画面）で、問い合わせのときにどの版かを見分ける。

### 戻る操作

- 下のタブの上では戻る操作を受けない（`gestureResponseDistance`）。
- 行を左右になぞる勤務表のタブは、画面の端からだけ戻る。時間割を動かす空き状況と会議室の 1 日は、iOS 26 の画面のどこからでも戻る操作を切る（`fullScreenGestureEnabled: false`）。
- マイアプリはいちばん下なので、戻る操作はない。

### 読み上げ

アイコンだけの押し手には読み上げの名前を付ける（「前の月」「次の営業日」「ログアウト」「閉じる」など）。時間割の空きは押し手として読み上げ、何が起きるかを添える。
