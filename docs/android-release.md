# Android で配る（Google Play の内部テスト・クローズドテストで配る。一般には公開しない）

iPhone の TestFlight にあたるのは、Google Play の「テスト」のトラック。このアプリは次の2つで配る（2026-12-10 に持ち主が決めた）:

| トラック | API の名前 | 配れる人 | Google の審査 | 使い道 |
|---|---|---|---|---|
| 内部テスト | `internal` | 100 人まで（Play Console に書いたメール） | なし（数分で届く） | develop に入った版を、すぐ社内で試す |
| クローズドテスト | `alpha` | メールの一覧・Google グループで決めた人 | あり | 広く社内に配る |

テスターは、Play Console の「テスターを管理」の参加用リンクを開いて参加し、Play ストアからアプリを入れる（そのあとは自動で更新される）。

iOS と同じコード（src/）で動く。端末ごとの違いは、決まった1か所ずつに閉じ込めてある（AGENTS.md の Rules）。
Android のエミュレーター（Android 16・API 36）で、作って動かすところまでは確かめてある（下の「確かめたこと」）。
Google Play に出す前に、下の「Google Play に出す前にすること」と、実機での確かめをする。

## もうできているもの

- パッケージ名 `com.iam74k4.LincreaApp`（app.json の `android.package`。iOS のバンドル ID と同じ）。
  **Google Play に一度出すと変えられない**。小文字だけ（`com.iam74k4.lincreaapp` など）にするなら、最初に出す前に変える
- アイコン（adaptive icon。app.json の `android.adaptiveIcon`）、通知のアイコン（白と透明の画像。expo-notifications の `icon`）
- 要らない権限を外す（app.json の `android.blockedPermissions`。ほかのアプリの上に重ねる・古い保存場所・写真を読む。
  写真を読む権限は expo-screen-capture が足すが、このアプリは使わない。Google Play の審査で理由を聞かれる）。
  依存を足したら、`npx expo prebuild --platform android` で作った AndroidManifest.xml の権限を見直す。
  **スクリーンショットの検知（`DETECT_SCREEN_CAPTURE`）は外さない**: expo-screen-capture は、Android 14 以上では起動のときに必ず
  スクリーンショットの知らせを受ける登録をするので、この権限がないと起動してすぐ落ちる（エミュレーターで確かめた）。
  インストールのときに許される権限で、許可の画面は出ない
- 給与明細・住民税の通知書・健康診断の画面は、「最近使ったアプリ」に写らない（そのあいだはスクリーンショットも撮れない。src/platform/privacyScreen.ts）
- 通知のチャンネル（Android 13 以上で、通知の許可を尋ねるのに要る。src/attendance/attendanceReminder.ts）
- 生体認証: 強い生体認証（指紋・3D の顔）だけを使う。保存のときの確かめの画面は1回（src/auth/faceId.ts）
- PDF: 端末の PDF を開けるアプリで開く（iPhone は Quick Look。src/platform/files.ts）
- アイコン（src/platform/icons.tsx）
- ダークモード: Android のテーマは端末の明るさに合わせる（Expo のひな形の `DayNight`）。React Native の `useColorScheme` も端末に合わせる。
  `npx expo prebuild` が出す「userInterfaceStyle: Install expo-system-ui」の知らせは、明るさを**固定する**ときに要るというもので、
  このアプリ（`automatic`）は入れなくてよい（expo-system-ui は iPhone にも入り、起動のときに下地の色を固定するので入れていない）
- **歩数（ヘルスコネクト）**: modules/health に Android の部品（Kotlin。Health Connect の歩数を読むだけ）がある。iPhone と同じ3つの関数
  （isAvailable・requestStepsAccess・stepsOnDay）と、呼び名（`sourceName`「ヘルスコネクト」。歩数入力の知らせに出す）。
  - Android 9 以上で、ヘルスコネクトが使える端末だけ（Android 14 以上は端末に入っている。13 以下は Google Play の「ヘルスコネクト」のアプリが要る）。
    使えなければ、iPhone の Expo Go と同じく、歩数は手で打つ
  - 権限は `android.permission.health.READ_STEPS` だけ（modules/health/android/src/main/AndroidManifest.xml）。
    ヘルスコネクトの権限の画面から開く「使い道の説明」の画面も、その部品にある（HealthPermissionsRationaleActivity。決まりで要る）
  - 許可の求め方: Android 14 以上は、端末のふつうの権限として Expo の権限の仕組みで求める。
    ヘルスコネクトの contract（PermissionController）は Android 14 以上で requestPermissions になるが、Expo の activity result の
    仕組みは onActivityResult しか受けないので、答えが届かずに待ち続ける（エミュレーターで確かめた）。
    Android 13 までは、ヘルスコネクトのアプリの画面を開く contract を使う（こちらは onActivityResult で答えが届く）
  - 1日の歩数は、ヘルスコネクトの画面と同じく、スマートフォンと腕時計などの記録元を重ねずに足す（aggregate の COUNT_TOTAL）
- **アップロード鍵での署名**: plugins/withAndroidReleaseSigning.js が、作るたびに android/app/build.gradle に署名の設定を入れる
  （android フォルダは作り直すたびに消えるので、設定はここに置く）。鍵の場所とパスワードは環境変数で渡す:
  `ANDROID_UPLOAD_KEYSTORE`（鍵のファイルの場所）・`ANDROID_UPLOAD_KEYSTORE_PASSWORD`・`ANDROID_UPLOAD_KEY_ALIAS`・`ANDROID_UPLOAD_KEY_PASSWORD`。
  4つがそろっていなければ、Expo のひな形のデバッグ用の鍵で署名する（手元とプルリクエストでの確かめ用。Google Play は受け付けない）
- **versionCode**: Actions が、作った時の「1970 年からの分」（例 29412345）を app.json の `android.versionCode` に入れる
  （.github/actions/prepare-android。決めるのは scripts/version.sh で、iOS のビルド番号と同じ。Google Play の上限 2,100,000,000 には届かない）。
  app.json には書かない。アプリの下の版の名前には、この番号とコミットが出る（src/core/appVersion.ts）
- **Actions のワークフロー**（.github/workflows/android.yml。GitHub の ubuntu の実行環境）:
  - プルリクエスト: `build` … 作れるかだけを確かめる（デバッグ用の鍵。Secrets を使わない。10〜15 分ほど。控えがあれば短い）。
    develop に入ったときも、`ANDROID_PLAY_AUTO` が `true` でないあいだは `build` が動く。Gradle と node_modules の控え（キャッシュ）を
    develop に残すため（プルリクエストは自分のブランチと develop の控えしか使えない。develop に控えがないと、毎回すべての部品を取りに行き、
    遅いうえに、取れずに落ちることがある）
  - Gradle は .github/android/gradle-retry.sh から動かす。部品（プラグイン・ライブラリ）を取ってこられずに落ちたときだけ、60 秒待って
    やり直す（3 回まで）。コンパイルの誤りなど、ほかの理由で落ちたときはやり直さない
  - 手で始める（Actions →「Android の版を作る」→「Run workflow」で develop か hotfix/… を選ぶ）: `release` … チェック →
    アップロード鍵で署名した .aab を作る → デバッグ用の鍵・ちがう鍵で署名されていないかを確かめる → .aab を Actions の成果物（Artifacts）に 14 日残す
    （ソースマップと R8 の対応表は、別の成果物に 90 日）→ Google Play のテストのトラックに送る（送り先は「internal」「alpha」「none〔送らない〕」から選ぶ）
  - develop に入ったとき: リポジトリの変数 `ANDROID_PLAY_AUTO` が `true` なら、上の `release` が動いて内部テストに送る（iPhone の TestFlight と同じ）。
    `true` にするのは、下の「Google Play に出す前にすること」が済んでから
  - 送るのは .github/android/upload-to-play.mjs（Node の組み込みだけで Google Play Developer API を呼ぶ。よその Action を鍵のそばで動かさない）。
    テスターに見える版の説明は、コミットの1行目。Play Console でまだ一度も公開していないアプリは下書きしか置けないので、
    そのときは下書きに置いて警告を出す（Play Console の「テスト」で手で公開する）
  - リポジトリが Public のときは、成果物は GitHub にログインしただれでも落とせる（中身はこのリポジトリのコードから作れるもので、鍵は入っていない）

## Google Play に出す前にすること（持ち主がする）

1. **アップロード鍵を作る**（手元の Mac で。1回だけ。リポジトリの外に置く。`*.keystore` は .gitignore 済み）:

   ```bash
   keytool -genkeypair -v -storetype PKCS12 -keystore ~/lincrea-upload.keystore -alias upload -keyalg RSA -keysize 4096 -validity 10000
   ```

   鍵のファイルとパスワードは、パスワードの管理アプリなどに控える（なくすと、Google Play のサポートで鍵の差し替えを頼むことになる）。
2. **GitHub に預ける**: Settings → Environments →「New environment」で `google-play` を作り、「Deployment branches and tags」を
   「Selected branches and tags」にして `develop` と `hotfix/*` を足す。Environment secrets に4つを入れる:
   - `ANDROID_UPLOAD_KEYSTORE_BASE64` … `base64 -i ~/lincrea-upload.keystore | pbcopy` で写したもの
   - `ANDROID_UPLOAD_KEYSTORE_PASSWORD`・`ANDROID_UPLOAD_KEY_ALIAS`（上の例では `upload`）・`ANDROID_UPLOAD_KEY_PASSWORD`

   リポジトリの変数（Settings → Secrets and variables → Actions → Variables）に `ANDROID_UPLOAD_CERT_SHA256` も入れる
   （ちがう鍵の Secrets で作ったら、Actions が止める）。値は次の「SHA256:」の行:

   ```bash
   keytool -list -v -keystore ~/lincrea-upload.keystore -alias upload
   ```
3. **Play Console の開発者アカウントを作る**（https://play.google.com/console 。登録料 25 ドル。本人確認がある）
4. **.aab を作る**: Actions →「Android の版を作る」→「Run workflow」で develop を選び、送り先を **none** にする。終わったら、実行のページの Artifacts から
   `android-<versionCode>-<コミット>` を落とす（中身が app-release.aab）
5. **Play Console に入れる**: アプリを作り（パッケージ名は上のもの）、「Play App Signing」を使う（Google が配る鍵を預かり、上の鍵はアップロード用になる）。
   「テスト」→「内部テスト」で、テスターのメール（または Google グループ）を足し、最初の .aab を手で入れて公開する
   （Google Play は、最初の1回を Play Console から入れる決まり。API ではアプリを作れない）
6. **送るのを自動にする**（2回目から）:
   1. Google Cloud のプロジェクトで「Google Play Android Developer API」を有効にし、サービスアカウントを作って、鍵（JSON）を作る
   2. Play Console の「ユーザーと権限」でサービスアカウントのメールを招き、このアプリだけに「テスト トラックへのリリース」
      （と、クローズドテストに送るなら同じくクローズドテストの）権限を付ける。本番への公開の権限は付けない
   3. JSON の中身を、GitHub の Environment `google-play` の Secret `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` に入れる（ファイルはそのあと消す）
   4. Actions →「Android の版を作る」→「Run workflow」で、送り先 internal で1回送って、Play Console に届くのを確かめる
   5. develop に入るたびに送るなら、リポジトリの変数（Settings → Secrets and variables → Actions → Variables）に `ANDROID_PLAY_AUTO` = `true` を入れる
7. **クローズドテスト**: Play Console の「クローズドテスト」でトラック（はじめからある「Alpha」）にテスターを足す。送るときは「Run workflow」で送り先 alpha を選ぶ
   （クローズドテストの版は Google の審査を通ってから届く）

### Google Play の決まり

- 内部テスト・クローズドテストは、Play Console で決めた人にだけ届く（一般の Play ストアには出ない）
- 内部テストは 100 人まで。それより多い人に配るときは、クローズドテストにする（テスターは Google グループでまとめると楽）
- 個人の開発者アカウントで本番（一般）に公開するには、12 人以上・14 日以上の「クローズドテスト」が先に要る（いまは本番に出す予定はない）
- 会社の端末の管理（MDM）で配るなら、Managed Google Play の「限定公開アプリ（private app）」もある
- 「データ セーフティ」の回答: 歩数（「健康とフィットネス」）を会社のサーバーに送る（Walk the Talk）。名前と結びつく。アプリの機能のため。
  プライバシーポリシーの URL も要る
- **ヘルスコネクトの「プライバシー ポリシー」の画面**: ヘルスコネクトの許可の画面の「privacy policy」は、アプリの
  HealthPermissionsRationaleActivity を開く。いまは歩数の扱い（読むもの・使い道・送り先・アプリに残さないこと・やめ方）を書いてある。
  プライバシーポリシーの URL ができたら、この画面にそのリンク（または全文）を足す（Google Play の審査は、ここにポリシーがあるかを見る）
- **ヘルスコネクトの申告**: Play Console の「アプリのコンテンツ」→「健康に関するアプリ」で、歩数を読む理由（Walk the Talk の歩数の登録）を答える。
  答えて通るまで、ヘルスコネクトの権限は Google Play の版では使えないことがある

## 手元で作る（確かめる）

JDK 17 と Android SDK（Homebrew の `openjdk@17` と `android-commandlinetools`）が要る。

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
```

```bash
npx expo prebuild --platform android --clean --no-install && (cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a)
```

できた android/app/build/outputs/apk/release/app-release.apk を、エミュレーターに `adb install -r` で入れる。

## 確かめたこと（エミュレーター。2026-11-21）

Android 16（API 36）・Pixel 7 のエミュレーターに、Release の版（arm64-v8a）を入れて確かめた。
ここに書いたのは、画面が WebView だった版での記録。画面を React Native に作り替えた版（2026-12）は、Android ではまだ確かめていない
（端末の部品の歩数・生体認証・通知・切り替え画面の隠しは変えていない）。

- 起動して、ログインの画面が出る（ライト・ダーク。アプリを開いたまま端末をダークにしても追いつく。上の時刻の文字の色も変わる）
- 電波がないときにログインすると「通信できませんでした。通信環境の良い場所で再度お試しください。」が出る
- 歩数: `isAvailable` は true、呼び名は「ヘルスコネクト」。初めてのときにヘルスコネクトの許可の画面が出て（歩数を読むだけ）、
  そこの「privacy policy」から使い道の説明の画面が開く。「許可」でも「許可しない」でも答えが返る（歩数の記録のないエミュレーターなので 0）
- 見つけて直したもの: 上の「スクリーンショットの検知」の権限で起動してすぐ落ちる／Android 14 以上で許可の答えが届かない／
  使い道の説明の画面の文字が上の時刻に重なる（Android 15 からは画面の端まで描くので、そのぶん空けた）／ダークでスイッチの「切」の地が見えない

ログインしたあと（持ち主がエミュレーターでログイン。保存・申請はしていない）:

- 近道「勤務表」「残業申請」で目的の画面が開く
- 勤務表を開くと、勤怠登録の通知の許可を聞かれ、許すと知らせが予約される
- Walk the Talk の歩数入力: アプリが歩数を読み、知らせ「ヘルスコネクトに、この週の歩数がありませんでした」が出る
  （歩数を読むのを断った状態でも、待ち続けずに答えが返る）
- 給与・賞与明細: 画面が開き、スクリーンショットも「最近使ったアプリ」の絵も黒くなる。明細を閉じると元に戻る
- 歩数が欄に入る（2026-11-22）: 確かめ用の版（確かめたあとに消した）で、ヘルスコネクトに試しの歩数（11/16〜11/21）を書き、
  本物の版で歩数入力を開くと、6 日ぶんがその数で欄に入り、EZCraft が週の合計を出し直した（今日は記録がないので 0 のまま）。
  「保存」は押さず、閉じて登録がないことを確かめ、試しの歩数はヘルスコネクトから消した。
  試すときの注意: 書いたアプリから書く権限を外すと、ヘルスコネクトの「データソースと優先度」が作り直されるまで、合計（aggregate）が 0 になることがある
  （ヘルスコネクトの設定の「データソースと優先度」を開くと作り直される）。ふつうの記録元（スマートフォン・腕時計のアプリ）は書く権限を持ち続けるので起きない

Android 13（API 33）のエミュレーターでも、起動を確かめた。
ヘルスコネクトのアプリが入っていない端末なので、歩数は「使えない」になり（手で打つ）、落ちない。

Android 13（Play ストアつきのエミュレーター。持ち主が Google でログインし、Google Play からヘルスコネクトのアプリ 2026.10.01 を入れた。2026-11-22）:

- `isAvailable` は true、呼び名は「ヘルスコネクト」。許可を求めると、ヘルスコネクトのアプリの画面が開く（Android 13 までの道。答えは onActivityResult で届く）
- その画面の「privacy policy」から、アプリの「LINCREA の歩数の扱い」の画面が開く
- 「許可しない」: 答えが返り（許された権限なし）、歩数は 0。待ち続けない
- 「許可」: 答えが返り、確かめ用の版（確かめたあとに消した）で書いた試しの歩数（11/16〜11/21）を、そのとおりの数で読めた。試しの歩数は消した
- 本物の版を入れて、起動してログインの画面が出る

確かめていないもの: 実機（配る前に、社内のだれかの Android で「実機で確かめること」を確かめる）

## 実機で確かめること

- ログイン（パスワード・指紋 / 顔）、ログアウト、次の起動でログインしたままか
- 日の登録・申請の画面で、保存せずに戻る（Android の戻る）と、捨ててよいかを聞かれるか
- 給与明細のパスワードを指紋で入れられるか、明細・住民税の PDF が開くか、明細の画面が「最近使ったアプリ」に写らないか
- 勤怠登録の通知が届くか（通知の許可の画面が出るか）
- 電波がないとき・機内モードで、「インターネットにつながっていません」が出るか
- Walk the Talk の歩数入力で、ヘルスコネクトの許可の画面が出て、歩数が入るか（ヘルスコネクトに歩数のある端末で）

## まだないもの（iPhone も同じ）

- **ログアウトで Cookie を消す**: ログアウトの通信が届かなかったとき、サーバーのログインが端末に残る（次の起動で気づいて終わらせる。
  src/auth/savedSession.ts）。Cookie を消すネイティブの部品が要る（いまは入れていない）
