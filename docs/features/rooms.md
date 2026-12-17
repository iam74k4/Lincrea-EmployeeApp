# 会議室予約（`rooms/`・CoCoToru）の決まりと作り

機能のフォルダ `src/rooms/` と、相手 `src/server/cocotoru/` の決まりと作り。
画面の項目・文言は [screens/rooms.md](../screens/rooms.md)、サインインと通信の流れは [data-flow.md](../data-flow.md#cocotoru会議室予約)。
破ってはいけない決まりは [AGENTS.md](../../AGENTS.md) の「Feature rules」にも並べてある。食い違ったら、AGENTS.md とコードが正。

## 守ること

- **見せない日・予約しない日**: CoCoToru の Web 版と同じく、`RoomRules.days` の外の日と日本の祝日は、見せないし予約もしない（`isRoomDay`。`rooms/roomRules.ts`）。
- **会議室ごと・人ごとの権限に従う**（`Room.access`）:
  - 見るだけの会議室（`permission` 1）は、見られるが予約できない。予約の入力の会議室の一覧にも出さない。
  - 予約を変える・取り消すのは、その会議室の権限が許すものだけ（自分の予約・自分の部署の予約・すべて。`editableBy`。`server/cocotoru/rooms.ts`）。
- **社員の一覧（`users/get_list`）は呼ばない**: メールアドレスと IC カードの番号まで返す。
- **サインインのあと、本人と確かめるまで何も読まない**: CoCoToru の `users/get_me` が、サインインに使ったメールアドレスの人であることを確かめる。
  確かめる前にシートを閉じたサインインは、次に読む前に確かめる。`get_me` がメールアドレスを返さなければ、何も読まない。
- **端末は人の手を渡る**（下の「ログアウトと別の人のログイン」）。クッキーを消すのは `session/linkedAccounts.ts` だけ。
- **Android のバックアップは切ってある**（`app.json` の `android.allowBackup: false`）: 30 日の SSO のクッキーを別の端末へ写さない。
- **API の呼び出しはリダイレクトを追わない**（リダイレクトは、ログインが切れた印）。入り直しは、`/login/request/` のリダイレクトを 1 つずつ、CoCoToru・SSO・Microsoft にだけ追う（`server/cocotoru/client.ts` の先頭のコメント）。

## 読み書き

- `rooms/roomsSource.ts` が CoCoToru を読み書きする（予約する・変える・取り消す。CoCoToru は取り消した予約を消す。残らない。チェックイン・利用確認は下の節）。
- 書き込みの入力は画面が先に確かめる（`draftProblem`。`rooms/roomRules.ts`）。重なりと期間の外は、CoCoToru も断る。
- 審査用のデモは、見本のデータだけを変える（`demo/` の会議室の見本）。
- 日付と時刻は日本時間（`core/clock.ts`）。

## チェックイン・利用確認

CoCoToru の管理者が有効にしていると、予約の前に利用確認（使うか）を、始まるころにチェックインを求め、答えないと決まった時間で予約を自動で取り消す
（CoCoToru の従業員マニュアルの 5 章。会社では会議室の端末に IC カードを当ててチェックインしている）。
Web 版の「リマインド・チェックイン一覧」（`/remind_checkin/list/`。スマホのブラウザーでも開ける）からも答えられ、アプリはその画面と同じ口を使う
（`server/cocotoru/checkin.ts` の先頭のコメント。2026-12-17 に Web 版の画面の JS で確かめた）。

- 読む: `GET remind_checkin_user/get_list_me`（いま答えられる自分の予約だけ。`event_actual_code` が 18 なら利用確認、ほかはチェックイン。本物のチェックインは 25 だった）。
- 答える: `POST remind_checkin_user/<checkin|confirm|cancel>/<ID>`（本文なし）。ID は一覧の ID で、予約の ID とは別。`cancel`（利用確認の「取消」）は予約を取り消す。
- 送る直前に一覧を読み直し、まだ一覧にあり、答えがその種類に合うときだけ送る（`checkinProblem`。`rooms/roomRules.ts`。受付時間を過ぎたもの・済んだものには送らない）。
- いつ一覧に出るか・答えないと何分で取り消されるかは、CoCoToru の管理者の設定で決まる。会社の設定（2026-12-17。Web 版のページの `settings`）では、チェックインは予約の開始の時刻に一覧に出て、自動キャンセル時間（`AUTO_CANCEL`）は 5 分。つまり、答えられるのは開始から 5 分のあいだ。「案内開始時間」（`ROOM_DEVICE_CAHNGE_VIEW_CHECK_IN_TIME`、15 分）は会議室の端末の表示のことで、一覧には効かない。アプリはこれらを読まない（画面の文は「自動で取り消されることがあります」のまま）。
- 予約一覧は、下に引かなくてもチェックインが出るように、アプリに戻ったとき（いつでも）と、開いたまま自分の予約が始まってから 5 分のあいだ（毎分。`checkinDue`・`CHECKIN_WATCH_MINUTES`）に一覧を読み直す（`useCheckinWatch`）。本物で試したとき、開始の時刻に予約一覧を開いても、下に引くまでチェックインが出なかったことがあったため。
- 審査用のデモは、初めて開いたときの、これからの自分の予約の 1 件目をチェックイン、2 件目を利用確認の見本にする（`demoCheckins`。いつ開いても出す）。
- 本物で確かめたこと（2026-12-17、iOS のシミュレーター）: 品川 会議室-1 に 19:45〜20:00 の予約を入れると、19:45 に一覧に出て、アプリの予約一覧にも「チェックイン」が出た。押すと 5〜7 秒で「チェックインしました。」になり、Web 版の一覧からも消え、19:50 を過ぎても予約は取り消されなかった（そのあとアプリから取り消した）。利用確認（「確定する」「取消」）は、本物ではまだ出たところを見ていない（[backlog.md](../backlog.md) の「本物で確かめていないこと」）。

## サインインのシート

- 読み書きにサインインが要るとき、`roomsSource` は `rooms/roomsSignIn.ts` にシートを頼み（`screens/rooms/RoomsSignInSheet.tsx`。`app/(app)/_layout.tsx` の `ReloginHost` の横に置く）、1 回だけやり直す。
- CoCoToru と L-Connec+ のシートは、どちらも `components/SignInSheet.tsx` の部品（枠・WebView・進み具合の表示）で作る。
  WebView が開いてよい行き先の決まりは `signInNavigation`（`components/webViewRules.ts`）。開くのはサインインのページだけ（`isSignInPage`）で、ほかのリンクはブラウザへ送る。
  新しいサインイン先を足すときは、`createSheetRequest`（`core/sheetRequest.ts`）を 1 つと、この部品で作ったシートを 1 つ足す。
- シートは、会社のメールアドレスを自分で送る（前に使ったもの。なければ TiMS の `email`）。Microsoft には `login_hint` で渡すので、人が打つのはパスワードだけ。
- シートは `onLoad` で閉じる（`onNavigationStateChange` は、ページを読み始めたときにも届くので使わない）。
- WebView のクッキー:
  - シートの WebView は、毎回新しいクッキーの置き場で開く（`cacheEnabled={false}`）。ただし iOS は `sharedCookiesEnabled` でアプリのクッキーを写し、Android はアプリと 1 つの置き場を分け合う。
    前の人のサインインをなくせるのは、クッキーを消すことだけ。
  - iOS では、WebView が受け取ったクッキー（SSO の印）は、`patches/react-native-webview+14.0.1.patch` が「ページを読み終えた」と知らせる前に写すから、アプリに届く。
- SSO の「ログイン情報を保存する」の印（30 日。使うたびに替わる）があれば、Microsoft の画面なしで、HTTP だけで入り直せる。

## ログアウトと別の人のログイン

- アプリからログアウトすると、CoCoToru と Microsoft からサインアウトし、そのあと端末のクッキーをすべて消す
  （`clearCookies`。`platform/cookies.ts`。React Native の Networking の部品で、`expo/fetch` とサインインの WebView が分け合うクッキーを消す）。
- 別の人がログインする前（`prepareLogin`。`session/SessionContext.tsx`。ログイン画面が呼ぶ）にも、前の人のクッキーを同じように消す。
- クッキーを消すのは `session/linkedAccounts.ts` だけ。つながっているサービスがすべてサインアウトしたあとで、1 回だけ消す。
  `roomsAccount`・`vouchersAccount` が、ログインの前・ログアウトのとき・クッキーが消えたあとにすることを言い、`app/_layout.tsx` がそれをつなぐ（`session/` は機能の名前を知らない）。
- クッキーを消せなかったときは、控え `rooms.account` を、サインアウトを確かめられるまで残す。それまで、`roomsSource` は新しい人のために何も読まない。

## 時間割の指の扱い

- 時間割（`screens/rooms/DayGrid.tsx`）の指の扱い（押して選ぶ・長押しで予約を持ち上げて移す・つまみで伸ばす・端で横へ送る）は、`rooms/gridGesture.ts` の `GridGesture`。
  寸法の計算は `rooms/gridGeometry.ts`（画面も同じものを使う）。震えは外から受け取るので、画面なしで試せる（`src/__tests__/gridGesture-test.ts`）。
