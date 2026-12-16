# データフロー

データが、画面から外部システムまでどう流れ、端末に何が残るかをまとめる。
層とフォルダは [architecture.md](architecture.md)、画面は [screens.md](screens.md) を見る。

> この文書は 2026-12-14 時点のコードから書いた。細かな決まりは、それぞれのファイルの先頭のコメントが正。

## 読み込みの流れ

どの画面も同じ形で読む: 画面 → `useServerData` → 機能の `*Source.ts` → `server/<相手>/` → `serverFetch`。

```mermaid
sequenceDiagram
  autonumber
  participant S as 画面（screens/）
  participant H as useServerData<br/>（components/ui/）
  participant W as withLogin<br/>（session/relogin.ts）
  participant Src as *Source.ts（機能）
  participant Srv as server/相手/
  participant X as 外部システム
  S->>H: useServerData(load, deps)
  H->>W: withSession(load)
  W->>Src: load(signal)
  alt 審査用のデモ
    Src-->>W: demo/ の見本
  else ふつう
    Src->>Srv: 使い道ごとの関数（例: fetchMonthRecords）
    Srv->>X: serverFetch（待つのは 20 秒まで）
    X-->>Srv: 返事
    Srv-->>Src: models/ の型
    Src-->>W: models/ の型（決まりで組み立てた物）
  end
  W-->>H: data
  H-->>S: { data, loading, refreshing, failure, reload, reloadIfStale, refresh, setData }
```

- **deps が変わったら**（月や絞り込みを変えた）前の結果を消して読む。前の月の数字を、新しい月の見出しの下に出さない。
- **`reload`**（書いたあとなど）と **`refresh`**（下に引いたとき）は、前の結果を出したまま読み直す。
  読み直しが失敗したら、前の結果を残したまま `failure` を出す。
- **画面に戻ったとき**（`useReloadOnFocus` に `reloadIfStale` を渡す）は、古くなっているときだけ読み直す:
  読んだあとで、この端末から何か書いた（`useWrite` が書くたびに `noteWrite` で数える。失敗した・書けたか分からない書き込みも数える）・
  読んでから 60 秒たった（`FRESH_MS`。ほかの人の申請・予約が入っているかもしれない）・前の読み込みが失敗した、のどれか（`needsReload`）。
  詳細を見て戻るだけでは読み直さない。
- 読み直すと、前の読み込みは止める（`AbortSignal`）。止めたものの結果は画面に出さない。
- 勤怠・会議室予約の下のタブのように、隠れている画面は読まない（`ScreenVisible`）。隠れているあいだに deps が変わったら（月を変えた）、
  前の結果を消すだけにして、見えたときに読む。見えたときの読み直しも、上の「古くなっているときだけ」。
- 読み込みの deps に入れる「今日」は、画面を開いた日にする（`useOpenedDay`）。入力のある画面で、日本の日付が変わったとたんに
  読み直して入力を消さないため（日の登録・残業の一括申請・新規申請・申請の詳細・健康診断の入力）。

### 失敗の種類と画面での出し方

| 投げられるもの | 起きたこと | 画面に出すもの |
| --- | --- | --- |
| `NetworkError`・`TimeoutError`（`server/http.ts`） | つながらない・20 秒待っても返事の頭が来ない | 「つながっていません」・その文・「読み直す」（`UnavailableView`。`failure.kind === 'offline'`） |
| `SessionExpiredError` | EZCraft のログインが切れた | その場で入り直す（下の「ログインが切れたとき」）。ログアウトしたときは何も出さない（ログイン画面へ戻る） |
| `Error(LOGIN_NEEDED)`・`Error(STILL_EXPIRED)` | 入り直しのシートを閉じた・入り直したのにまた切れていた | 「いま使えません」・その文・「読み直す」（もう一度読むと、また入り直しを聞く） |
| `ServerError`・`ShapeError`・`TooManyRowsError`（EZCraft）、`CoCoToruError`・`CoCoToruShapeError`、`LConnectError`・`LConnectShapeError` | サーバーが断った・返事の形が違った・件数の上限で切られた | 「いま使えません」・その文・「読み直す」（`failure.kind === 'server'`）。サーバーの文（SQL の誤りなど）は出さない |
| `SignInRequiredError`（CoCoToru）・`LConnectSignInRequiredError` | CoCoToru・L-Connec+ にサインインしていない | サインインのシートを出して待ち、できたら一度だけ読み直す（`roomsSource`・`vouchersSource` の中で受ける） |
| `SignInDeclinedError`（`server/http.ts`） | 読み込みの途中で出したサインインのシートを閉じた | 「サインインが必要です」と「サインイン」の押し手（`RoomsLoaded`・`VouchersLoaded`。`failure.kind === 'signIn'`。文の一致では見分けない） |
| `CanceledError` | 呼んだ側が止めた | 出さない |

文は `describeError`（`server/http.ts`）がそろえる。英語の通信の誤り（「Network request failed」など）はそのまま出さない。
前の結果を出したまま読み直して失敗したときは、前の結果の上に「新しくできませんでした」・その文・「もう一度読み込む」を出す（`Loaded`。`components/ui/kit.tsx`）。

## 書き込みの流れ

登録・申請・取消などは `useWrite` でそろえる: 確かめる → 書く（ログインが切れていたら入り直して一度だけ）→ 知らせる。
書いた結果を知らせに使うとき（メールを送れたか・何件できたか）は、`run` の代わりに結果を返す `get` を使う（失敗は同じように知らせて `undefined`）。

```mermaid
sequenceDiagram
  autonumber
  actor U as 使う人
  participant S as 画面
  participant UW as useWrite
  participant Src as *Source.ts
  participant Srv as server/相手/
  participant X as 外部システム
  U->>S: 「登録する」を押す
  S->>UW: guard(flow)（二度押しを止める）
  UW->>U: confirm（はい・いいえ）
  U-->>UW: はい
  UW->>Src: run(題, work)（busy の間は押せない）
  Src->>Srv: models/ の書く形（DayEntry・NewApply など）
  Srv->>X: 書く（EZCraft はトランザクション）
  alt できた
    X-->>Srv: OK
    Srv-->>S: true → 読み直す・閉じる
  else 断られた
    X-->>Srv: 誤り
    Srv-->>UW: 理由の文
    UW->>U: notify(題, 理由)
  else 返事が来なかった
    Srv-->>UW: WriteUnknownError・LConnectUnsureError
    UW->>U: 「読み直して確かめてください」（送り直さない）
  end
```

- **送り直さない。** 送ったあとに通信が切れたら、相手が受け付けたか分からない。2 回書くおそれがあるので、送り直さずに読み直してもらう。
  - EZCraft: `commit` の返事が分からなければ（返事が来ない・サーバーの側の失敗・読めない返事）`WriteUnknownError`（`server/ezcraft/session/write.ts`）。
  - L-Connec+: 送り始めてから切れた・アプリの待ちすぎ・API Gateway の 504・L-Connec+ の断りの文がないサーバーの側の失敗（500・502・503 …）は `LConnectUnsureError`。
    受け付けた返事（2xx）は、本文が途中で切れても、JSON でなくても、書けたものとする（失敗にすると、送り直して二重になる）。
- **ログインの切れで送り直すのはよい。** EZCraft・CoCoToru・L-Connec+（API Gateway の 401）は、ログインが切れているとき最初の通信で断り、何も書かないので、入り直してから一度だけ送り直す。
- 入力の確かめの順と文は、Web 版のページと同じ（`apply/applyRules.ts`・`vouchers/voucherRules.ts`・`rooms/roomRules.ts` など）。
- 書きかけの画面を閉じようとしたら確かめる（`useUnsavedGuard`。[screens.md](screens.md#共通の決まり)）。

## EZCraft

### ログイン

Web 版のログイン（`/js/cmn/util/cognito.js`）と同じ順で進める（[src/auth/login.ts](../src/auth/login.ts)）。

```mermaid
sequenceDiagram
  autonumber
  participant L as ログイン画面
  participant A as auth/login.ts
  participant E as EZCraft
  participant C as AWS Cognito
  L->>L: prepareLogin（前の人の CoCoToru・L-Connec+ のサインインを消す）
  L->>A: login(ユーザー名, パスワード, ユーザー名を保持するか)
  A->>E: GET /login?r=/main/
  E-->>A: HTML（Cognito のユーザープール ID とクライアント ID）
  A->>C: SRP で本人確認（amazon-cognito-identity-js）
  C-->>A: ID トークン・更新用の鍵
  A->>E: GET /auth/cognito?identifier=ID トークン（redirect: manual）
  E-->>A: 302 とセッションのクッキー
  A->>E: GET /main/
  E-->>A: HTML（CSRF の札 _t・envlabel・_ver）
  A-->>L: session（ユーザー名）・更新用の鍵
  L->>L: Face ID を使うなら、更新用の鍵を Face ID 付きでキーチェーンへ
```

- ログインできたかは、最後に `/main/` を開いてログイン画面に戻されないかで決める（fetch はリダイレクトをたどるので、戻されても 200 になる）。
- 3 の `/auth/cognito` だけは、リダイレクトを自分でたどる（iOS が古いクッキーのまま次へ進み、ログインが消えたため）。
- 新しいパスワードの設定・多要素認証が要るアカウントは、アプリではログインできない（Web 版でログインしてもらう）。
- **Face ID でのログイン**は、2 をパスワードの代わりに更新用の鍵で行う（`loginWithRefreshToken`）。鍵は Face ID 付きでキーチェーンに置き、読むときに iOS が Face ID を求める（[src/auth/faceId.ts](../src/auth/faceId.ts)）。
- Cognito の部品が使う保存場所は、トークンをメモリにだけ置く物に差し替える（[src/auth/cognitoStorage.ts](../src/auth/cognitoStorage.ts)）。端末を覚える登録（`deviceKey` など）だけはキーチェーンに残す。

### 起動したとき

```mermaid
flowchart TD
  start(["起動"]) --> demo{"前回は審査用のデモ？"}
  demo -->|はい| demoOn["サーバーに聞かずにデモで始める"]
  demo -->|いいえ| check["GET /main/（10 秒まで）"]
  check -->|"ログインが有効・前の人がいる"| valid["その人でマイアプリへ"]
  check -->|"ログインは有効だが、アプリでは誰もいない"| stale["/logout してログイン画面へ<br/>（共用の端末で前の人として入らない）"]
  check -->|"つながらない・500 番台"| offline["前の人のマイアプリを出す<br/>一覧は「つながっていません」"]
  check -->|"ログイン画面に戻された"| faceid{"その人の Face ID の鍵がある？"}
  faceid -->|はい| fid["Face ID で入り直す"]
  faceid -->|いいえ・失敗| login["ログイン画面"]
  fid -->|できた| valid
  fid -->|できない| login
```

確かめているあいだ（`restoring`）は、画面の上に待ちの表示をかぶせる（[src/app/\_layout.tsx](../src/app/_layout.tsx)）。

### ログインが切れたとき（入り直し）

使っているあいだに EZCraft のログインが切れたら、いまの画面のまま入り直す。書きかけの画面はシートの下にそのまま残る。

```mermaid
sequenceDiagram
  autonumber
  participant S as 画面（いくつでも）
  participant W as withLogin
  participant Ctx as SessionContext.reauthenticate
  participant F as Face ID
  participant R as 入り直しのシート（ReloginSheet）
  S->>W: work()
  W-->>W: SessionExpiredError
  W->>Ctx: reauthenticate()（同時に来ても 1 回にまとめる）
  Ctx->>F: いまの人の鍵でだけ入り直す
  alt 入れた
    F-->>Ctx: ok
  else つながらない
    F-->>Ctx: offline → NetworkError（ログアウトはしない）
  else 使っていない・やめた・鍵が切れた
    Ctx->>R: シートを出す（パスワード、または Face ID）
    R-->>Ctx: ok / cancel / signOut
  end
  Ctx-->>W: ok / offline / cancelled / signedOut
  W->>S: ok なら work() をもう一度だけ
```

入り直すのは、いまの人だけ（別の人で入ると、画面の人とサーバーにログインした人が食い違う）。
シートのログアウトは、ログインが切れて戻るのと同じ扱い（覚えた明細のパスワードは消さない。CoCoToru・L-Connec+ からは出る）。

### 内部の口の頼み方

アプリは、ページが使うのと同じ内部の口を、ログインのセッションで直に呼ぶ（[src/server/ezcraft/session/client.ts](../src/server/ezcraft/session/client.ts)。
調べた経緯は [native-architecture.md](native-architecture.md) の「内部の口」）。

| 用途 | 口 |
| --- | --- |
| 読む | `POST /procedure/BigData/getData/` |
| 書く | `POST /procedure/BigData/{insert,update,upsert,delete}/`（`delIns` は消してから入れる） |
| トランザクション | `GET /procedure/BigData/{beginTrans,commit,rollBack}/` |
| 表の定義・ログインした人 | `POST /tblCmn/execSql/` |
| 知らせのメール | ページと同じメールの口（`sendMail`） |

```mermaid
flowchart LR
  sql["sql`...`<br/>値を逃がして組む<br/>（sql.ts）"] --> deflate["raw deflate"] --> b64["base64"] --> chunk["1 MiB ごとに切る"] --> aes["AES-256-CBC<br/>CryptoJS と同じ形"] --> json["JSON の配列"] --> post["kei の欄で POST<br/>X-CSRF-Token・Referer・authAccess=00"]
```

- **合言葉**は、ページの `<html>` の `envlabel` と `_ver` から PBKDF2（25 万回）で作る。ページから誰でも同じに作れる値で、人ごとの秘密ではない。
  EZCraft の版が変わるまで同じなので、端末に覚えて使い回す（`passphrase.ts`）。重い計算は自前の部品 `modules/ezcraft-cipher` で行う。
- **`Referer`** には、その読み取りをするアプリの実行画面（`/runapp/<アプリ>/<画面>/`）を付ける。ないとサーバーは 500 を返す。
  どの読み取りにどの画面を付けるかは [src/server/ezcraft/screens.ts](../src/server/ezcraft/screens.ts) で決める。
- **返事**は暗号なしの JSON `{ status, meta, data }`。`meta.hasNext` はサーバーの件数の上限で切られた印で、ふつうは `TooManyRowsError` にして止める（一覧や検索のように一部でよい読み取りだけ通す）。
- 使う人の打った字を SQL に入れるときは、`sql` のタグで値として入れる（字をつないで組まない）。

### 書き込みとトランザクション

```mermaid
sequenceDiagram
  autonumber
  participant Src as *Source.ts
  participant T as inTransaction（write.ts）
  participant E as EZCraft
  Src->>T: inTransaction(画面, 表の一覧, work)
  T->>E: execSql: ログインした人（#ezc_user_info）
  T->>E: execSql: 表の定義（ez_table・ez_column）を並べて読む
  T->>E: beginTrans
  E-->>T: transId
  T->>E: insert / update / upsert / delete（tbl_obj を添える）
  alt work が投げた
    T->>E: rollBack
  else
    T->>E: commit
    Src->>E: 知らせのメール（申請・承認など。書き込みが済んでから）
  end
```

- 書く行は、表の定義にある列だけに絞って送る（ページの Db と同じ）。where のない更新・削除は投げる（全部の行を書き換えない）。
- 1 つの操作は 1 つのトランザクションにまとめる（ページはまとめていない所がある）。
- 知らせのメールは、どの操作も、書き込みが済んでから（commit のあとで）送る。宛先と文はトランザクションの中で作り（宛先のメールアドレスが分からなければ、そこで止めて書き込みを戻す）、送るのはあとにする。
  ページは commit の前に送る所があり、そこで commit が失敗すると、ない申請のメールが届く。アプリはそうしない。
  - 送れなくても、書き込みは戻さない。取り先は投げずに「送れたか」を返し（`mailed`・`unsentMails`）、画面が「…しました。ただし、…メールを送れませんでした。」と知らせる。
    送るところで投げない理由: 書き込みはもう戻せず、ログインの切れなどを投げると、入り直した画面が同じ書き込みをもう一度してしまう（`sendAfterCommit`。`apply/applySource.ts`）。
  - 勤怠の各種申請（7 種類）とその承認・却下・取消（`apply/applySource.ts`）、勤務表の承認・却下・一括承認（`approval/approvalSource.ts`）、勤務表の申請（`attendance/timsSource.ts`）が、この形。
  - 健康診断: メールが送れなくても登録は済んだものとする（ページと同じ。`health/healthSource.ts`）。
- 申請を 1 段承認する書き込み（承認の列・振休なら勤務表の直し）は、1 件ずつの承認と一括承認で同じ関数を使う（`approveStep`。`apply/applySource.ts`）。
- 書く物（表・順・行・条件）とメールは [src/\_\_tests\_\_/timsWrites-test.ts](../src/__tests__/timsWrites-test.ts) のスナップショットで見張る。

### 給与・賞与明細と住民税の通知書

```mermaid
flowchart TD
  open["明細の一覧を開く"] --> pw{"閲覧パスワードを確かめた？<br/>（一覧を閉じるまでメモリだけ）"}
  pw -->|まだ| ask["パスワードのシート<br/>Face ID で覚えたパスワードも使える"]
  ask --> check["ページと同じ口で確かめる"]
  check --> unlock["unlockPayslips"]
  pw -->|済み| list
  unlock --> list["一覧を読む<br/>社員番号を Blowfish で暗号にして引く"]
  list --> detail["明細を読む → 値を復号して組に並べる"]
  detail --> pdf["「PDF を保存」: 見えない Web 画面で明細のページを開き、<br/>ページが作る公式の帳票を受け取る（HiddenWebPage）"]
  pdf --> preview["端末のプレビューで開く（共有から保存・印刷）"]
```

- 明細の値と社員番号は、DB の中で Blowfish の暗号になっている。鍵と、閲覧パスワードの確かめ先は、ページの JS（画面の定義）にあるので、
  ログインのあとにページと同じ道で読み、取り出した値だけを端末のキーチェーンに覚える（[src/server/ezcraft/payslip/pageSecrets.ts](../src/server/ezcraft/payslip/pageSecrets.ts)）。repo・CI・配るアプリには入れない。
- 見た記録（`LP_ope_log`）は、ページと同じく一覧と明細を開いたときに書く。開発中とデモは書かない。
- 住民税の通知書は、添付の置き場から分けて読み、つなげた JSON からファイル（PDF・ZIP）を取り出して、アプリのキャッシュに置いてから端末のプレビューで開く。
  置いたファイルは 10 分たったら・アプリが裏に回ったら・ログアウトで消す（[src/platform/files.ts](../src/platform/files.ts)）。

## CoCoToru（会議室予約）

CoCoToru の API は、クッキーのセッション（`PHPSESSID`）だけで通る JSON。セッションは SAML のシングルサインオン（SSO → Microsoft）で始まる
（[src/server/cocotoru/client.ts](../src/server/cocotoru/client.ts) の先頭のコメント）。

### サインイン

```mermaid
sequenceDiagram
  autonumber
  participant S as 会議室予約の画面
  participant Src as roomsSource.ts
  participant Sheet as RoomsSignInSheet<br/>（(app)/_layout.tsx に 1 つ）
  participant WV as WebView
  participant CC as CoCoToru
  participant SSO as SSO
  participant MS as Microsoft
  S->>Src: loadSiteDay など
  Src->>CC: API（401 = サインインしていない）
  Src->>CC: GET /login/request/ をリダイレクトを 1 つずつたどる
  CC-->>Src: SSO のログイン画面に着いた（印がない）→ SignInRequiredError
  Src->>Sheet: requestRoomsSignIn()（同時の頼みは 1 枚にまとめる）
  Sheet->>SSO: ユーザー名（前に使ったメールアドレス、なければ TiMS の email）と「ログイン情報を保存する」
  Sheet->>WV: Microsoft の画面を login_hint 付きで開く
  WV->>MS: パスワード（と多要素認証）
  MS-->>WV: SAML → SSO（印 ttk_sso_user_key）→ CoCoToru
  WV-->>Sheet: CoCoToru の画面を読み終えた（onLoad）
  Sheet->>CC: users/get_me（アプリの通信で）
  CC-->>Sheet: 入ったのがそのメールアドレスの人か
  Sheet-->>Src: ok（違う人ならログアウトして WrongAccountError）
  Src->>CC: もう一度だけ読む
```

- **SSO の印**（30 日。使うたびに替わり、期限が延びる）があれば、`/login/request/` のリダイレクトをたどるだけで入り直せる（シートは出ない）。
  印は使うたびに替わるので、入り直しは同時に 1 つだけ（`signInAgain`）。
- リダイレクトは 1 回ずつ自分でたどり、CoCoToru・SSO・Microsoft の外へは送らない（iOS が別のホストへのリダイレクトにも最初のクッキーを付けてしまうため）。
- iOS で WebView が受け取ったクッキー（SSO の印）は、[patches/react-native-webview+14.0.1.patch](../patches/react-native-webview+14.0.1.patch) で、
  画面を読み終えたと知らせる前にアプリの通信へ写す。シートを閉じるのは `onLoad` のときだけ（読み始めで閉じると写らない）。
- WebView は CoCoToru・SSO・Microsoft のサインインの画面だけを開く（`isSignInPage`。ほかのリンクは端末のブラウザーで開く）。API はリダイレクトをたどらない（ログインが切れた印）。
- 社員の一覧（`users/get_list`）は、メールアドレスや IC カードの番号まで返すので呼ばない。

### 本人の確かめと端末の持ち主

端末の CoCoToru のサインインが、だれの（どの EZCraft のログインの人の）ものかを `rooms.account`（AsyncStorage）に覚える。

- 読み書きの前に、サインインがいまの人のものか確かめる（`ensureOwner`）。別の人のもの・ログアウト待ちのものなら、CoCoToru からログアウトしてから読む。
  ログアウトを確かめられなければ、読まない・書かない。
- サインインを始めたが本人と確かめる前にシートを閉じたもの（`pending`）は、次に読む前に確かめる。`get_me` がメールアドレスを返さなければ読まない。

## L-Connec+（金券）

L-Connec+ の API は、`Authorization` に Cognito の ID トークンをそのまま付けた JSON（Web 版と同じ）。サインインは Cognito の認可コード＋PKCE で、
Cognito の画面から会社の Microsoft（IdP `AzureAD-SAML`）へ送られる（[src/server/lconnect/client.ts](../src/server/lconnect/client.ts) の先頭のコメント）。

### サインイン

```mermaid
sequenceDiagram
  autonumber
  participant Src as vouchersSource.ts
  participant Sheet as VouchersSignInSheet
  participant WV as WebView
  participant Cog as L-Connec+ の Cognito
  participant MS as Microsoft
  participant API as L-Connec+ API
  participant EZ as EZCraft（TiMS）
  Src->>Sheet: requestVouchersSignIn()
  Sheet->>Sheet: startSignIn: code_verifier・state を作る（メモリだけ）
  Sheet->>WV: /oauth2/authorize（identity_provider・PKCE）
  WV->>Cog: 開く
  Cog-->>WV: Microsoft の SAML の入口へ
  Sheet->>WV: 入口に login_hint（TiMS の email）を付けて開き直す
  WV->>MS: パスワード（と多要素認証）
  MS-->>Cog: SAML
  Cog-->>WV: Web 版の /idpcallback?code=…&state=…
  WV-->>Sheet: 戻り先へ移る瞬間に止める（開かない）
  Sheet->>Cog: POST /oauth2/token（code と code_verifier）
  Cog-->>Sheet: ID トークン・更新用のトークン（まだメモリだけ）
  Sheet->>API: /users/me
  Sheet->>EZ: TiMS の自分の email
  Sheet->>Sheet: 同じ人なら keepSignIn（更新用のトークンをキーチェーンへ）
  Sheet-->>Src: ok → もう一度だけ読む
```

- 戻り先は Web 版の `/idpcallback` だけが登録されているので、WebView はそこへ移る瞬間に止め、コードはアプリが自分でトークンに替える。
- **本人と確かめるまで端末に残さない。** `/users/me` のメールアドレスと TiMS の `email` が両方分かって違えば断る。TiMS を読めなければ、確かめずに残さず、サインインを取り消す。
- 端末に残すのは、更新用のトークンと、だれの（EZCraft のログインの人の）ものかだけ（キーチェーンの、この端末だけの所）。ID トークンはメモリだけで、切れる 1 分前に替える。
- 更新用のトークンが使えなくなったら（400・401）消して、もう一度シートを出す。

### 読み書き

- 読む（GET）・書く（POST・PUT）は、401 なら一度だけ ID トークンを替えて送り直す（401 は API Gateway が手前で断ったもので、L-Connec+ はまだ何もしていない）。
- L-Connec+ が断ったときは、Web 版と同じく返事の文を出す（日本語のときだけ）。
- 書き込みの口と本文は Web 版と同じ（`POST /money-ticket/transfer`・`POST /money-ticket/apply`・`PUT /money-ticket/apply/<id>/judgment`。本文の組み立ては [src/server/lconnect/vouchers.ts](../src/server/lconnect/vouchers.ts) の `transferBodyOf`・`applyBodyOf`）。
- 履歴と承認の一覧は、下まで送ると続きを読む（`useMoreItems`）。続きの位置（`offset`）は、出している行のいちばん先の、L-Connec+ の一覧での位置（行の `next`。アプリが出さない行も数える）。[features/vouchers.md](features/vouchers.md#一覧の続き)

### 領収書（S3）

```mermaid
sequenceDiagram
  autonumber
  participant S as 精算申請の画面
  participant P as platform/photos.ts
  participant R as server/lconnect/receipts.ts
  participant ID as Cognito ID プール
  participant S3 as S3（領収書の置き場）
  S->>P: 写真を撮る・選ぶ（JPEG にして受け取り、大きければ縮める）
  S->>R: putReceipt(バイト列)
  R->>ID: ID トークン → 一時的な AWS の鍵（メモリだけ。切れる前にもらい直す）
  R->>S3: PUT public/<英数字 16 字>.jpg（SigV4 の署名）
  S3-->>R: 200
  R-->>S: 置いた名前（申請にはこの名前だけを送る）
  Note over S,S3: 見るときは 15 分だけ使える署名付き URL を作る（10 分は同じ URL を使い回す）。<br/>開くときは決まった名前（領収書.jpg など）で端末のプレビューへ
```

SigV4 の署名は自前で書き、AWS の説明の例と RFC 4231 でテストしている（`src/__tests__/lconnect-write-test.ts`）。

### EZCraft から読むもの

L-Connec+ の社員の一覧（`/users`）には、かなもメールアドレスもない。金券の画面で人を探す・まとめて選ぶ・配分を振り分けるために、EZCraft からも読む。

| 読むもの | どこから | 使い道 |
| --- | --- | --- |
| かな | TiMS の社員の表（社員番号で引く。`server/ezcraft/tims/readings.ts`） | 人を名前・かなで探す。少しだけ待ち、読めなければ数分は読み直さない |
| 本部・ブロック・チームと所属 | TiMS の組織の木（`TMS_Dept` の 3・4・5 段）とその日の所属（`server/ezcraft/tims/orgUnits.ts`） | 被配分者をまとめて選ぶ |
| 等級 | 給与の等級の表（`TM_RANK`・`TM_RANK_EMP_R`。`server/ezcraft/ranks.ts`） | 配分を等級で振り分ける。**本人と選んだ被配分者の今日の分だけ**。ほかの用途では読まない |

社員の一覧は、入力の画面を開くときに読む（探す欄はシートの中にあり、iOS はシートの上にサインインのシートを出せないため）。

## 審査用のデモ

App Review と TestFlight の外部テストのために、EZCraft のアカウントなしで中を見られるようにしている（[distribution.md](distribution.md)）。

```mermaid
flowchart LR
  login["ログイン画面で<br/>DEMO_USERNAME / DEMO_PASSWORD"] --> session["session.demo = true<br/>（demo.active を覚える）"]
  session --> apps["マイアプリ = DEMO_APPS<br/>（myAppsSource.ts が返す）"]
  apps --> src["各 *Source.ts"]
  src -->|"if (session.demo)"| demo["src/demo/ の見本<br/>（書き込みは見本だけを変える）"]
  src -.->|"呼ばない"| server["server/"]
```

- デモのあいだは、ログイン・一覧・読み・書き・ログアウトのどれもサーバーに送らない。起動したときも、サーバーに確かめずにデモで始める。
  マイアプリの一覧（`myApps/myAppsSource.ts`）とログアウト（`session/sessionSource.ts` の `endServerLogin`）も、ほかの機能と同じく、取り先がデモかどうかで分ける（画面は分けない）。
- ログインが切れることはない（`reauthenticate` はすぐ `ok`）。明細のパスワードは聞かない。見た記録は書かない。
- 金券の精算申請の領収書は、写真を聞かずに、描いた見本の領収書を足す（金額は金券使用額より少し多い額。S3 には送らない）。
- 新しい画面を足したら、その `*Source.ts` もデモのときに見本を返すようにする。
  `src/__tests__/demo-test.ts` は、デモのマイアプリに RN の画面のあるアプリがすべて出ること（審査で全部の画面を見られること）を確かめる。
  `src/__tests__/demoNoServer-test.ts` は、`*Source.ts` の、`session` を受け取る公開の関数をすべて（型の解析で拾う）デモのセッションで呼び、
  `server/` の関数を一つも呼ばないことを確かめる（デモの分かれ道を書き忘れると、呼んだ関数の名前と一緒に落ちる）。
  画面からはたどり着かないサインインの関数（`startRoomsSignIn`・`confirmRoomsSignIn`・`finishVouchersSignIn`）も、デモなら何も送らずに失敗する。

## 端末に残すもの

| 置き場 | 名前 | 中身 | 消すとき |
| --- | --- | --- | --- |
| 端末の通信のクッキー | — | EZCraft のセッション、CoCoToru・SSO（30 日の印）・Microsoft・L-Connec+ の Cognito のサインイン | ログアウト（使う人が押したとき）・別の人のログインの前に、すべて消す（`clearCookies`） |
| キーチェーン（Face ID 付き） | `myapp.faceid` / `refreshToken` | EZCraft の Cognito の更新用の鍵（Face ID でログインするため） | 顔を登録し直すと iOS が使えなくする。ログアウトでは消さない（次も Face ID で入れるように） |
| キーチェーン（Face ID 付き） | `myapp.payslip` / `password` | 明細の閲覧パスワード（使う人が覚えさせたときだけ） | 使う人のログアウト |
| キーチェーン（この端末だけ） | `myapp.cognito` / `cognitoDevice` | EZCraft の Cognito の端末の登録（`deviceKey` など）。これだけではログインできない | — |
| キーチェーン（この端末だけ） | `myapp.lconnect` / `lconnect.account` | L-Connec+ の更新用のトークンと、だれのものか | 使う人のログアウト・別の人のログインの前（取り消してから消す） |
| キーチェーン（この端末だけ） | `myapp.payslipPage` | 明細・住民税のページから取り出した Blowfish の鍵と確かめ先（EZCraft の版ごと） | 版が変わったら読み直す |
| AsyncStorage | `session.username` | 前にログインしていた人のユーザー名 | ログアウト |
| AsyncStorage | `login.rememberedUsername` | ログイン画面の「ユーザー名を保持する」のユーザー名 | 保持をやめてログインしたとき |
| AsyncStorage | `faceid.username`・`payslip.username`・`payslip.declined` | Face ID の鍵・明細のパスワードがだれのものか、明細の Face ID を「使わない」と答えた人 | それぞれの鍵・パスワードと一緒に |
| AsyncStorage | `ezcraft.sessionPassphrase.v1` | 内部の口の合言葉（ページから誰でも作れる値。人ごとの秘密ではない） | EZCraft の版が変わったら作り直す |
| AsyncStorage | `myApps.cache` | マイアプリの一覧の控え（アプリの記録をそのまま。名前・アイコン・説明・リリースノートなどで、個人のデータはない。30 日まで） | ログアウト |
| AsyncStorage | `myapp.attendanceDays`・`myapp.attendanceOwner` | 勤怠登録の通知のための、月ごとの日の状態（3 か月）とだれのものか | ログアウト・別の人のログイン |
| AsyncStorage | `rooms.account` | 端末の CoCoToru のサインインがだれのものか（秘密ではない） | CoCoToru からのログアウトを確かめたとき |
| AsyncStorage | `rooms.recentTitles` | 会議室予約で最近使った件名 | 使う人のログアウト |
| AsyncStorage | `tims.kosuView` | 工数の見方（日ごと・プロジェクトごと） | — |
| AsyncStorage | `demo.active` | 前回が審査用のデモだったか | ログアウト |
| アプリのキャッシュ | — | 住民税の通知書・明細の PDF・領収書のファイル | 10 分たったら・裏に回ったら・ログアウト |
| メモリだけ | — | EZCraft の Cognito のトークン、L-Connec+ の ID トークン、AWS の一時的な鍵、CSRF の札、表の定義、明細を開いた印、L-Connec+ の社員の一覧 | アプリを閉じたら・ログアウト |

- パスワードは保存しない（明細の閲覧パスワードを、使う人が Face ID 付きで覚えさせたときだけ例外）。
- Android はバックアップを切っている（`app.json` の `android.allowBackup: false`。30 日の SSO の印をほかの端末に写さない）。
- キーチェーンの「この端末だけ」（`WHEN_UNLOCKED_THIS_DEVICE_ONLY`）は、バックアップや機種変更でほかの端末に移らない。

## ログアウトと別の人のログイン

端末は人の手を渡ることがある。前の人のサインインで、次の人が読んだり書いたりしないようにする。

```mermaid
flowchart TD
  subgraph out["使う人がログアウトを押す（SessionContext.signOut byUser → linkedAccounts.signOutAccounts）"]
    o1["メモリのトークン・CSRF の札・表の定義を捨てる"] --> o2["明細を閉じる・受け取ったファイルを消す"]
    o2 --> o3["勤怠登録の通知の予約と控え・マイアプリの控えを消す"]
    o3 --> o4["明細のパスワードを消す（Face ID のログインの鍵は残す）"]
    o4 --> o5["CoCoToru・Microsoft からログアウトし、確かめる"]
    o5 --> o6["L-Connec+ の更新用のトークンを取り消して消す"]
    o6 --> o7["両方が済んだら、端末のクッキーをすべて消す（1 回だけ）"]
    o7 --> o8["ログイン画面へ"]
  end
  subgraph pre["次の人がログインする前（prepareLogin → linkedAccounts.prepareAccounts）"]
    p1{"CoCoToru・L-Connec+ のサインインが<br/>別の人のもの？"} -->|はい| p2["取り消して、端末のクッキーをすべて消す（1 回だけ）"]
    p1 -->|いいえ| p3["そのまま"]
    p2 --> p4["ログインを始める"]
    p3 --> p4
  end
```

- ログインが切れて戻るとき（使う人が押していない）は、明細のパスワードも CoCoToru・L-Connec+ のサインインも残す
  （入り直しのシートの「ログアウト」は例外で、CoCoToru・L-Connec+ からは出る）。
- 端末のクッキーを消すのは [src/session/linkedAccounts.ts](../src/session/linkedAccounts.ts) だけ。会議室予約（`roomsAccount`）と金券（`vouchersAccount`）は、
  ログインの前・ログアウトのときにすることと、クッキーが消えたときにすることを渡すだけで、クッキーは消さない。つなぐのは `app/_layout.tsx`
  （`session/` は、どの機能があるかを知らない）。ログアウトのあとは、各サービスのサインアウトとクッキーの消去が済むまで、次の人のログインと CoCoToru の読み込みを待たせる。
- クッキーを消せなかったときは、`rooms.account` を残し、CoCoToru からのログアウトを確かめるまで、新しい人のために CoCoToru を読まない。
- サーバー側の EZCraft のログインは、Web 版と同じ `GET /logout` で終わらせる（電波がなくても待たせない。5 秒まで。CoCoToru・Microsoft・L-Connec+ のサインアウトも同じ長さで、`core/config.ts` の `SIGN_OUT_TIMEOUT_MS`）。

## 端末の中だけで動くもの

### 勤怠登録の通知

サーバーからは送らず、端末の中で予約する（[src/attendance/attendanceReminder.ts](../src/attendance/attendanceReminder.ts)）。

```mermaid
flowchart LR
  sheet["勤務表の画面<br/>（見ている月の日の状態）"] --> store["myapp.attendanceDays<br/>（3 か月・その人の分）"]
  store --> plan["これからの水曜 12:00 ごとに<br/>未登録の勤務日を見込む<br/>（attendanceSchedule.ts）"]
  plan -->|"3 日以上"| schedule["通知を予約（先の 4 週分。前の予約は入れ替え）"]
  schedule --> tap["押す → 勤務表を開く"]
```

アプリを開くたびに、覚えている状態から予約し直す。パソコンで登録した分は、次に勤務表を見るまで分からない。

### 歩数（Walk the Talk）

端末の歩数の記録（iPhone はヘルスケア、Android はヘルスコネクト）から 1 日の歩数を読み、週の歩数の入力に入れる。書き込みはしない。
歩数の「1 日」は、ほかと違い端末の日（ヘルスケアと同じ）。部品がないとき（Expo Go）は手で打つ（[src/platform/health.ts](../src/platform/health.ts)）。

## ログに出さないもの

どの層でも、パスワード・トークン・クッキー・SQL・行・合言葉・名前・金額・予約の中身・URL のクエリは、ログにも画面にも出さない。
開発中（`__DEV__`）だけ、通信のパス・状態・時間と件数を Metro に出す（`[通信:アプリ]`・`[内部の口]`・`[login]`）。
