# TestFlight で配る（develop に入ったら自動で）

LINCREA は TestFlight で配る。develop にプルリクエストをマージすると、GitHub Actions が Xcode で版を作り、TestFlight に出す。
使う人は、iPhone の TestFlight アプリから入れる。**デベロッパモードも、iPhone の登録（UDID）も要らない。**
版を作るのも送るのも GitHub の中だけで行う（Expo のクラウド・EAS は使わない。eas.json もない）。

## 流れ

```
作業ブランチ ──プルリクエスト（チェック。check.yml / 作れるかの確かめ。testflight.yml の build）──▶ develop にマージ
                                                    │
                  GitHub Actions「TestFlight に出す」の release（.github/workflows/testflight.yml。macOS 26・Xcode 26）
                                                    │ 0. いまの develop の先頭か確かめる（古い実行のやり直しでは送らない）
                                                    │ 1. チェック（型・lint・テスト）
                                                    │ 2. ビルド番号とコミットを決める（1970 年からの分。例 29412345・1a2b3c4）
                                                    │ 3. ios フォルダを作る（npx expo prebuild）→ CocoaPods
                                                    │ 4. Xcode で作る（署名は Xcode が API キーで自動で用意。キーは Environment「testflight」）
                                                    │ 5. App Store Connect に送る。JavaScript のソースマップを Actions に残す
                                                    │ 6. 4 で Xcode が作った開発用の証明書を、Apple から取り消す（増えすぎると 4 が止まる）
                                                    │ 7. Apple の処理（10〜30 分）を待ち、新しい版だけを配る（下の「いちばん新しい版だけを配る」）
                                                    ▼ 作るのに 20〜40 分、7 で 15〜45 分
                  App Store Connect → TestFlight（内部・外部のすべてのグループ）→ 使う人の iPhone
```

### いちばん新しい版だけを配る

内部テスト・外部テストで扱うのは、いちばん新しいビルド番号の版だけ（2026-12-16 に持ち主が決めた。「先行」で試してから「社内」に足す段階配布はやめた）。
送ったあと、release の最後で .github/testflight/latest-only.mjs が App Store Connect API で次をする:

1. Apple の処理が終わるのを待つ（30 分まで）
2. 「テストの内容」（外部テスターに見える）に、プルリクエストの題（マージでないときはコミットの 1 行目）を入れる
3. 内部のすべてのグループ（全部の版が自動で届くグループのほか）と、外部のグループに足す。
   処理し終わった直後は、版が「ない」（404）と返ることがあるので、足せなければ 30 秒おいて足し直す（6 回まで）
4. 外部のグループがあれば、外部テストの審査（ベータ版 App Review）に出し、通るのを待つ（15 分まで。同じバージョンの 2 回目からは数分で通ることが多い）
5. 古い版のテストを中止する（Expire。もう入れられず、入れた iPhone でも起動できなくなる）。
   新しい版がまだ審査に通っていなければ、外部テスターがいま使える古い版を 1 つだけ残し、次に版を送るとき（マージ・毎月 1 日）に中止する。
   App Store の版に使っている版は中止しない。
   3 で足せなかったグループがあれば、中止しない（そのグループのテスターが使える版がなくなるため。2026-12-18 に、外部のグループに足せないまま
   前の版を中止して、外部テスターに配る版がなくなった）。グループに手で足してから、古い版を手で中止する（次に版を送るときにも片づく）

うまくいかなくても、版は送れているので、警告（Actions の実行の「Annotations」）を出すだけで止めない。
そのときは App Store Connect の TestFlight で、グループに新しい版があるか・古い版が残っていないかを見て、手で直す。
Android は、Google Play のテストのトラック（内部テスト・クローズドテスト）に送るたびに、そのトラックの版が新しいものに置き換わる（docs/android-release.md）

- プルリクエストでは、同じ手順で、署名せずに作れるかだけを確かめる（build。送らない。API キーは読めない）。作れなくなる直しは、マージの前に分かる
  - ただし、署名・書き出し・Apple の受け付けの確かめ（使い道の説明・プライバシーの書類が足りないなど）はしないので、
    プルリクエストが通っても、送るときに断られることはある（下の「止まったとき」）
  - 新しく push したら、前の確かめはやめる（古いコードを作らない）
- 手順書・テスト・道具だけの変更（`docs/`・`*.md`・`src/__tests__/`・`scripts/`・`.claude/`・`LICENSE`・`.gitignore`）では、版を作らない。
  Android だけの道具（`.github/workflows/android.yml`・`.github/actions/prepare-android/`・`.github/android/`）の変更でも、iPhone の版は作らない（Android の版も、iPhone だけの道具の変更では作らない）
- 送るのは、develop と hotfix/… をまたいで1つずつ（ビルド番号が重ならないように）。続けてマージしたときは、前のが終わってから次を作る。**3つ以上を続けてマージすると、間のものは作られない**
  （GitHub は、待っている実行を1つしか持たない）。最後のものに、それまでの直しが全部入っているので、届く中身は同じ
- **毎月 1 日 9:00 にも、develop の版を作り直して送る**（TestFlight の版は 90 日で使えなくなるため。マージがない月も切らさない）
  - 毎月の版も、内部・外部のすべてのグループに届き、前の版は中止する（上の「いちばん新しい版だけを配る」）
  - GitHub は、公開リポジトリに 60 日なにも入らないと、この毎月の実行を止める（止めたら、メールが届く）。
    そのときは Actions →「TestFlight に出す」→「Enable workflow」で戻す
  - Environment「testflight」に Required reviewers を付けていると、毎月の実行も「Approve」を押すまで待つ
- 進み具合は GitHub の「Actions」、できあがりは App Store Connect の「TestFlight」で見る
- 手で始めることもできる（Actions →「TestFlight に出す」→「Run workflow」）
  - develop を選び「TestFlight に送る」をつけたまま → いつもと同じく出す
  - `hotfix/…` を選び「TestFlight に送る」をつけたまま → 急ぎの直しを出す（下の「直しを届ける」）
  - ほかのブランチ、または「TestFlight に送る」を外す → 署名せずに作れるかだけを確かめる（送らない）。Xcode を上げるときなどに使う
- 古い実行を「Re-run」しても、その実行のコミットが develop の先頭でなければ、送らずに止まる（前の版が、新しい番号で届かないように）。
  手順書だけのマージのあと（版は作らないが、develop の先頭は進む）なども同じ。出し直すときは「Run workflow」で develop を選ぶ（いまの先頭を送る）

## ブランチの役割（develop と main）

| ブランチ | 役割 | 入ると起きること |
| --- | --- | --- |
| `claude/…` などの作業ブランチ | 直しを作る場所 | プルリクエストを出すと、チェック（check.yml）が動く |
| **develop** | 直しをまとめる場所。**TestFlight の版の元** | マージするたびに、新しい版が TestFlight に出る（社内の人が使っている版） |
| **main** | **App Store に公開した版の記録**（いまはまだない） | develop をマージすると、版のタグが打たれ、そのコミットの版を作って送る。App Store に出すと決めたときに作る |

- いまは App Store には出していない。使う人には TestFlight で配っている（develop が、そのまま使われている版）
- App Store に公開するときは:
  1. TestFlight で確かめた develop を、main にマージする（Create a merge commit。main には直接 push しない）。
     Actions が版のタグを打ち、そのコミットから版を作って TestFlight に送る（下の「版のタグ」）
  2. App Store Connect で、1 の版（同じビルド番号）を選んで、審査に出す
- main は「お客さんに出した版」、develop は「社内で試している版」。直しは、いつも develop に入れてから main へ

## 使う人に入れてもらう（TestFlight）

1. iPhone に **TestFlight**（App Store にある Apple のアプリ）を入れる
2. 招待のメールか、公開リンクを開いて「インストール」
3. TestFlight アプリの LINCREA の画面で「自動アップデート」をオンにしておく（新しい版が出ると、勝手に入れ替わる）

| テスター | 人数 | 何が要るか |
| --- | --- | --- |
| 内部テスター | 100 人まで | App Store Connect のユーザーとして招く（「ユーザとアクセス」）。Apple の審査なし。版ができたらすぐ届く |
| 外部テスター | 10,000 人まで | メールか公開リンクで招く（App Store Connect のアカウントは要らない）。版ごとに Apple の簡単な審査（ふつう 1 日以内）。審査ではデモのアカウントを渡す（下の「外部テストの審査」） |

- **新しい版は、内部・外部のすべてのグループに一度に届き、前の版は使えなくなる**（上の「いちばん新しい版だけを配る」）。
  「先行」で試してから「社内」に足す段階配布は、2026-12-16 にやめた。グループの「自動配信」の設定は、どちらでもよい（Actions が足す）。
  保存は本物の勤怠のデータに書き込むので、マージの前の確かめを念入りにする（まちがった版は全員に一度に届く。下の「まちがった版が届いたとき」）
  - 人を足すとき: App Store Connect の「ユーザとアクセス」で招く（役割は **Developer**、アクセスできるアプリは LINCREA だけ）→
    TestFlight の内部のグループ →「テスター」の＋で選ぶ（招待のメールが届く）。内部テスターは 100 人まで
- TestFlight の版は **90 日で使えなくなる**。毎月 1 日に自動で作り直して、すべてのグループに届く（上の「流れ」）
- 前の配り方（EAS のリンク・Ad Hoc。版10 まで）で入れていた人は、TestFlight から入れ直す（同じアプリなので上書きされ、ログインの情報も残る）

## 外部テストの審査（デモのアカウント）

外部テスターに配る版は、Apple が中を見て審査する。会社の EZCraft には審査用のアカウントを作れないので、
**決まったユーザー名とパスワードでログインすると、サーバーにつながずに見本のデータで動く「デモ」になる**（src/demo/）。
ログインがないと「中を確かめられない」（Guideline 2.1(a) Information Needed）で断られる（2026-11-24 に一度断られた）。

- ユーザー名 `appreview`、パスワード `LincreaDemo2026`（src/demo/demoAccount.ts。リポジトリは公開なので誰でも分かるが、見本のデータしか出ない）
- デモで見られるもの: マイアプリの一覧、勤怠 TiMS（勤務表・1日の登録・勤務表申請・各種申請と取り下げ・承認待ち）、
  給与・賞与明細（デモでは明細のパスワードを聞かない）、住民税の通知書、健康診断（予約・受診・配偶者の受診）、資格取得者の検索、
  Walk the Talk（歩数入力を開くと、ヘルスケアの歩数が今日までの欄に入る。目標歩数・ランキング）、
  会議室予約（空き状況の時間割・空いている所のタップで時間を選び、その場のシートで予約・取り消す・予約の箱を押して詳細のシート・時間割の上での変更〔枠の長押しで別の時間・会議室へ。下の帯から会議室を選び直せる〕と元に戻す・取消・予約一覧〔行を押して同じ詳細のシート。「変更」で、その会議室の 1 日の時間割の上で変える〕。CoCoToru にはつながず、サインインのシートも出ない）、
  金券（所有金券と履歴・金券をわたす・金券精算申請〔被配分者を所属でまとめて選び、配分金額は等級で自動で振り分け。領収書は写真を撮るか選ぶ〕・承認と判定。L-Connec+ にはつながず、写真も端末の中だけ）
- 登録・申請は、アプリのメモリの中の見本に入るだけ（アプリを閉じるか、ログアウトすると初めに戻る）。Face ID でのログインは、デモでは使わない
- マイアプリの上に「デモ: 見本のデータです」と出る（デモは、各機能の `*Source.ts` が src/demo/ の見本を返す。サーバーには一度も問い合わせない）

**App Store Connect に入れる**: TestFlight →「テスト情報」→「ベータ版 App Review 情報」→「サインインが必要」にチェック →
「ユーザ名」と「パスワード」に上のものを入れ、「メモ」に次を貼って「保存」。断られていたら、そのメッセージに返信する（英語でよい）。

```
LINCREA is an internal app for employees of our company (a mobile client for our
company portal). Accounts are issued by the company, so we cannot provide a real
account. Signing in with the credentials above opens a demo mode with sample data:
no company server is contacted and nothing is saved.

Things to try after signing in:
- My Apps: the list of portal apps
- Attendance (勤怠 TiMS): timesheet, register a day, overtime / paid leave
  requests and their status (cancel a pending request), approvals, leave balance
- Payslips (給与・賞与明細): payslips open without a password in demo mode
- Health check (健康診断): book a checkup and enter results
- Walk the Talk: open a week in 歩数の記録; steps up to today are filled in
  from HealthKit (read only; the app never writes to HealthKit)
- Meeting rooms (会議室予約): a day grid per room; tap a free slot to pick a
  time, then book it from the sheet that opens. Tap a booking to see its
  details; your own bookings can be changed on the grid (long-press the
  selected slot and drag it to another time or room) or cancelled. The
  予約一覧 tab lists your bookings and opens the same details sheet (sample
  data only; the real system is not contacted)
- Vouchers (金券): company vouchers. See your balance and history, give
  vouchers to coworkers, apply to be paid back (pick coworkers to share the
  amount with, attach receipt photos from the camera or photo library), and
  approve applications (sample data only; photos stay on the device)
- Face ID sign-in is available for real accounts only
```

App Store に出すときの「App Review に関する情報」にも、同じものを入れる。

## 版の名前と番号

版・タグ・ビルド番号の決まりは、ほかのリポジトリと同じ。守るのは `scripts/version.sh`（どこでも同じ中身。設定は `scripts/version.conf`）。

- 表に出る版（1.0.0）は app.json の `version`。上げるときは package.json・package-lock.json も同じ版にして develop へ
  （`npm version 1.0.1 --no-git-tag-version` で後ろの2つが変わる。ずれていると「チェック」が止める）
  - **上げるのは審査に出すときだけ**。TestFlight で試すだけなら、変わるのはビルド番号だけ
  - **いつ上げるか**: App Store の審査に出したら、すぐ develop の `version` を次（1.0.0 → 1.0.1 や 1.1.0）に上げる。
    審査に通った版の番号のまま送ると、Apple に断られる（その番号の版はもう締め切られている。ITMS-90186・90062）
- **版のタグ**: 審査に出す版ごとに、`v1.0.0` の形で1回だけ打つ。develop を main へマージすると auto-release.yml が打つ
  （develop を通さずに main へ入れた直しは `./scripts/version.sh tag` で打つ）。連番だけ（v1.0.0 の次は v1.0.1・v1.1.0・v2.0.0 のどれか）で、
  打ち直さない。main に無い・連番でない・`version` とちがうタグは、Actions が送る前に止める
- ビルド番号は、Actions が作った時の「1970 年からの分」で決める（例 `29412345`。Android の versionCode と同じ）。app.json には書かない。
  2026-12-27 までは日本時間の「年月日.時分」（例 `261121.1830`）だった。いまの形のほうが必ず大きいので、続けて送れる。
  いつ作ったかは `TZ=Asia/Tokyo date -r $((29412345 * 60))`（Mac）で分かる
- 作ったコミットも、Actions が app.json の `extra.gitSha` に入れる（app.json には書かない）
- アプリのログイン画面とマイアプリのいちばん下に `v1.0.0（29412345・1a2b3c4）` と出る（ビルド番号と、コミットの先頭 7 文字）。
  問い合わせのときは、ここを見てもらう。コミットから、その版のコードを `git show 1a2b3c4` でたどれる

## 直しを届ける

直しは、いつも develop にマージして、TestFlight の新しい版で届ける（作り直さずに送る仕組み・eas update はやめた）。
マージから内部テスターの iPhone に届くまで、1 時間ほど（外部テスターは、外部テストの審査に通ってから）。

### まちがった版が届いたとき（戻す）

1. **それ以上広げない**: App Store Connect の TestFlight →「iOS」→ まちがった版 →「テストを中止」（Expire Build）。
   その版は、もう誰も入れられなくなる（入れた人の iPhone では起動できなくなる）
2. **前の版を出し直す**: 前の版は中止されている（いちばん新しい版だけを配るため。TestFlight アプリの「以前のビルド」からも入れられない）。
   前の版のコミット（版の名前のかっこの中）から `hotfix/…` のブランチを作り、下の「急ぎの直し」の 3 で送る（前の中身が、新しい番号の版で届く）
3. **直す**: `git revert` で、まちがったコミットを取り消すプルリクエストを作り、develop にマージする（新しい版が届く）

### 急ぎの直し（develop に、まだ出したくない直しが入っているとき）

1. App Store / TestFlight に出している版のコミット（版の名前のかっこの中）から、`hotfix/…` のブランチを作り、直しを入れる
2. その版がもう App Store の審査に通っていたら、`hotfix/…` の版を上げる（1.0.0 → 1.0.1。上の「版の名前と番号」の3つのファイル。同じ番号のままだと Apple に断られる）
3. Actions →「TestFlight に出す」→「Run workflow」→ ブランチに `hotfix/…` を選び、「TestFlight に送る」をつけて実行
4. 直しを develop にも入れる（`hotfix/…` から develop へのプルリクエスト。develop の `version` が hotfix より小さければ、合わせて上げる）
- `hotfix/…` から送れるのは、Environment「testflight」が `hotfix/*` を許しているから（下の「最初に一度だけ」）。
  書き込みのできる人なら誰でもこのブランチを作れるので、Required reviewers を付けておくと安全

## 落ちた・おかしいと言われたとき（調べる）

- まず版の名前（`v1.0.0（29412345・1a2b3c4）`）を聞く。どのコードの版かが分かる
- **落ちた**: App Store Connect の TestFlight →「クラッシュ」に、使う人が送ったクラッシュの記録と感想が届く（Xcode の Organizer でも見られる）。
  ネイティブ（Swift・Objective-C）の場所は、送った記号の情報（ExportOptions.plist の uploadSymbols）で読める
- **画面を描けなかった**: アプリは落ちずに「表示できませんでした」と、エラーの文と版の名前を出す（src/components/AppErrorScreen.tsx）。
  そのスクリーンショットを送ってもらう
- **JavaScript の場所**: その版の Actions の実行の「Artifacts」に `sourcemap-<ビルド番号>-<コミット>`（JavaScript のソースマップ）が 90 日残る。
  エラーの場所（main.jsbundle の行と列）を、ソースマップでコードの場所に直して読む。
  **App Store の審査に出した版は、90 日より長く使われるので、そのソースマップをダウンロードして、別の場所に残しておく**
  （残し忘れたときは、同じコミットから作り直すと、ふつうは同じソースマップになる。部品の版が同じなら）
- いまは、落ちたこと・エラーを自動で知らせる仕組み（Sentry など）は入れていない。使う人が増えたら入れる（Expo のプラグインがある。アカウントと DSN が要る）

## 止まったとき

- GitHub の「Actions」→ 赤くなった実行 → 赤い段のログを見る
- 「TestFlight に送る」で Apple に断られたときは、ログに `code = 90683` のような番号と、理由の文が出る
  - **90683（Missing purpose string）**: Info.plist に、使い道の説明（`NS…UsageDescription`）が足りない。
    使っていない機能でも、部品が触れていれば要る（例: ヘルスケアは読むだけだが、書く説明 `NSHealthUpdateUsageDescription` も要った）。
    app.json の `ios.infoPlist` に足して、develop へ
  - **91053（Missing API declaration）**: プライバシーの書類（PrivacyInfo）に、使っている API の理由が足りない。app.json の `ios.privacyManifests` に足す
- **証明書が増えすぎて送れない**（「作る（署名して archive）」が `Choose a certificate to revoke. Your account has reached the maximum number of certificates.` で止まる）:
  署名は、Actions の実行ごとに Apple に用意してもらう。archive のとき Xcode が開発用の証明書を1つ作るが、秘密鍵は実行環境といっしょに消えるので、二度と使えない。
  そのため、実行の最後の「開発用の証明書を取り消す」が、その実行で作ったものを取り消す（.github/testflight/revoke-dev-certs.mjs）。
  これが入る前（2026-11-24 まで）は取り消していなかったので、10 回ほど送ったところで上限に達して止まった
  - 止まったら: Apple Developer（developer.apple.com）→「Certificates, Identifiers & Profiles」→「Certificates」で、
    種類が「Development」のものを開いて「Revoke」で取り消し、Actions の「Run workflow」で develop を出し直す。
    自分の Mac で使っている証明書（Xcode →「設定」→「Accounts」→「Manage Certificates」に出るもの）は残す。
    取り消しても、Xcode が次に要るときに作り直すだけ。「Distribution」の証明書には触れない
  - 「開発用の証明書を取り消す」が黄色の警告（取り消せなかった）を出していたら、上と同じく手で取り消す
- **「新しい版だけを配る」が黄色の警告を出した**: 送った版は App Store Connect にある。TestFlight で、新しい版が内部・外部のグループに入っているか、
  古い版が残っていないかを見て、足りない所を手で直す（グループの「ビルド」の＋・版の「テストを中止」）。外部テストの審査に通らなかったときは、
  断られた理由に答えて出し直す（通るまで、外部テスターには前の版が残る。その版は、次に送るときに中止される）
- **「TestFlight に送る」が `Account credentials have expired` で止まる**: Apple 側で、ときどき起きる（2026-11-21・12-09）。
  Actions の「Run workflow」で develop を出し直す（ビルド番号は作り直すので、そのまま送れる）
- **Mac の実行環境が割り当てられない**（`The job was not acquired by Runner of type hosted`）: GitHub の macOS の実行環境の混雑（2026-12-07〜09 に続いた）。
  時間をおいて、プルリクエストに push し直すか、「Run workflow」で出し直す
- **Xcode を上げる時期**: 2027 年 4 月からは iOS 27 SDK（Xcode 27）で作った版しか送れない（いまは Xcode 26。Apple の警告）。
  それまでに testflight.yml の `runs-on` を Xcode 27 の環境にし、「送る」を外した手動の実行で作れるかを確かめてから切り替える。
  実行環境の Xcode は、GitHub が macOS の環境を新しくしたときに変わることがある（ログの「CocoaPods の控えの鍵を決める」の先頭に、使った Xcode の版が出る。
  Xcode が変わったら、CocoaPods の控えも作り直す）

## 最初に一度だけ

1. **App Store Connect にアプリを作る**
   - App Store Connect →「アプリ」→「＋」→「新規アプリ」。プラットフォーム iOS、名前 LINCREA、言語 日本語、
     バンドル ID `com.iam74k4.LincreaApp`、SKU は自由（`lincrea` など）
2. **App Store Connect の API キーを作って、GitHub に預ける**（署名の用意と、送るのと、グループへの配布・外部テストの審査・古い版の中止に使う）
   - App Store Connect →「ユーザとアクセス」→「統合」→「App Store Connect API」→「チームキー」→「＋」。アクセスは **Admin**
     （Xcode が配布用の証明書を用意するのに要る）。キーのファイル（AuthKey_XXXX.p8）は一度しかダウンロードできない
   - **キーは、GitHub の Environment「testflight」にだけ置く**（リポジトリ全体の Secrets には置かない）
     1. GitHub の Lincrea-EmployeeApp →「Settings」→「Environments」→「New environment」→ 名前 `testflight`
     2. 「Deployment branches and tags」→「Selected branches and tags」→ `develop` と `hotfix/*` を足す
        （ほかのブランチ・プルリクエストの Actions からは、キーを読めない）。
        App Store に出すときは、`main` も足す（タグは足さない。どのコミットにも打てるため）。
        あわせて「Settings」→「Rules」で、`v*` のタグの付け替えと削除を禁止する
     3. （できれば）「Required reviewers」に自分を入れる（送る前に、Actions の画面で「Approve」を押すまで待つ。
        依存の部品が乗っ取られても、知らないうちにキーを使われないように）
     4. 同じ画面の「Environment secrets」→「Add environment secret」で、3つ入れる
        | 名前 | 中身 |
        | --- | --- |
        | `ASC_KEY_ID` | キー ID（10 文字） |
        | `ASC_ISSUER_ID` | 発行者 ID（App Store Connect の同じ画面の上に出る） |
        | `ASC_KEY_P8` | AuthKey_XXXX.p8 の中身（`-----BEGIN PRIVATE KEY-----` から最後の行まで） |
     5. 前にリポジトリの Secrets（「Secrets and variables」→「Actions」→「Repository secrets」）に入れていたら、3つとも消す
        （残っていると、どのブランチの Actions からも読める。同じブランチの中なら、プルリクエストでも読めてしまう）
     - **1〜5 は、この仕組み（Environment を使う testflight.yml）を develop に入れる前に済ませる**。Environment がないまま動くと、
       GitHub が決まりのない Environment を自動で作り、リポジトリの Secrets を使って動いてしまう（守りにならないのに、何も警告しない）
   - （任意）使う Xcode を決めておくなら、「Secrets and variables」→「Actions」→「Variables」に `XCODE_APP`（例 `/Applications/Xcode_26.2.app`）を入れる。
     入れなければ、実行環境の決まりの Xcode を使う（GitHub が環境を新しくすると変わる）
   - リポジトリは Public だが、Secrets は外から見えない（よそからのプルリクエスト（fork）の Actions には渡らない）
   - キーは Admin なので、送るときに動く部品（npm・CocoaPods の部品）すべてが、そのあいだキーに触れうる。
     上の 3（Required reviewers）と、依存を増やすときの確かめ（AGENTS.md）で守る
3. **Apple の契約**: App Store Connect の上に契約の知らせが出ているときは、アカウント保持者が「ビジネス」で同意する（同意していないと、送れないことがある）

## App Store に出す前に（審査の準備。まだ出していない）

社内の人だけが使うアプリは、ふつうに App Store に出すと、審査で断られることが多い（ガイドライン 3.2。決まった会社の人だけが使うもの）。
出すと決めたら、まず配り方を決め、次のものを用意する。

- **配り方**: Apple Business Manager の「カスタム App」（決まった会社にだけ配る）か、「非表示（unlisted）」の配布を申し込む。
  ふつうの公開は、会社の外の人も使えるようにするときだけ
- **審査用のアカウント**: デモのアカウント（上の「外部テストの審査」）を、App Store Connect の「App Review に関する情報」に入れる
- **プライバシーポリシーとサポートの URL**: ヘルスケアを使うアプリは、プライバシーポリシーが要る
- **App のプライバシー**（App Store Connect の「App のプライバシー」）: 歩数（ヘルスケア → 「健康とフィットネス」の「フィットネス」）を、
  名前と結びつけて会社のサーバーに送っている（Walk the Talk）。アプリの機能のため・追跡には使わない、と答える。
  アプリの中のプライバシーの書類（app.json の `ios.privacyManifests`）にも、同じことを書いてある。
  ほかに、ログインのユーザー名（「識別子」の「ユーザ ID」。アプリの機能のため・名前と結びつく）も答えるかを、審査に出す前に決める
  （決めたら、app.json の `ios.privacyManifests` にも同じものを足す）
- **会社のメールアドレス（会議室予約）**: CoCoToru へのサインインで、会社のメールアドレス（前に使ったもの、なければ TiMS の社員の表のもの）を
  会社の SSO（sso.ttksv.com）へ送り、Microsoft のサインインの画面に `login_hint` として渡す。次のサインインのために、端末にも覚える
  （AsyncStorage の `rooms.account`。秘密ではない）。サインインの印（SSO の 30 日のクッキー）は端末のクッキーに残る。
  アプリからログアウトしたときと、別の人がログインする前に、端末のクッキーをすべて消す。Android は端末のバックアップを止めている
  （app.json の `android.allowBackup: false`。印を新しい端末へ写さない）。iPhone のバックアップには入る（暗号化され、同じ Apple ID でしか戻せない）。
  「App のプライバシー」の「連絡先情報」の「メールアドレス」（アプリの機能のため・名前と結びつく）を答えるかも、審査に出す前に決める
- **金券（L-Connec+）**: サインインは会議室予約と同じく Microsoft（会社のメールアドレスを `login_hint` に渡す）。端末に残すのは更新用のトークンとだれのものかだけ（この端末のキーチェーン）。
  精算申請の領収書は、撮った・選んだ写真を会社の L-Connec+ の置き場（S3）へ送る。「App のプライバシー」の「写真またはビデオ」（アプリの機能のため・名前と結びつく）を答えるかも、審査に出す前に決める
- **輸出の規制**（暗号）: 通信の暗号（HTTPS）とログインだけなので「使っていない」（app.json の `usesNonExemptEncryption: false`）
- **アカウントの削除**: アプリの中でアカウントを作らない（会社が作る）ので、削除の仕組みは要らない
- 審査に出したら、すぐ develop の `version` を上げる（上の「版の名前と番号」）

## Android で配る（まだ配っていない）

Android の版を出すときの手順と、まだないものは docs/android-release.md。

### もう使わないもの

- 版を作る・送るのに、Expo のクラウド（EAS）は使わなくなった。2026-11-21 に片づけた:
  - GitHub の Secret `EXPO_TOKEN` … 消した
  - EAS に預けていた App Store Connect の API キー（[Expo] EAS Submit …）… App Store Connect で無効にした
  - 前のプロジェクト @iam74k4/login-demo … 残っていれば、Expo の Settings →「Advanced」→「Delete project」で消してよい
- Expo のプロジェクト @iam74k4/lincrea（app.json の `owner`・`extra.eas.projectId`）は、Expo Go を外のネットワーク
  （Tailscale・トンネル）から開くときだけ使う（docs/device-testing.md）。それも使わないなら、プロジェクトと app.json の2つを消してよい
- Expo の仕組み（Expo SDK・Expo Router・`npx expo prebuild` など）は、アプリの土台なので、そのまま使う
