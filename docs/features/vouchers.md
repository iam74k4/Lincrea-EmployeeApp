# 金券（`vouchers/`・L-Connec+）の決まりと作り

機能のフォルダ `src/vouchers/` と、相手 `src/server/lconnect/` の決まりと作り。社内の金券を、見る・わたす・精算を申請する・ほかの人の申請を判定する。
画面の項目・文言は [screens/vouchers.md](../screens/vouchers.md)、サインインと通信の流れは [data-flow.md](../data-flow.md#l-connec金券)。
破ってはいけない決まりは [AGENTS.md](../../AGENTS.md) の「Feature rules」にも並べてある。食い違ったら、AGENTS.md とコードが正。

## 守ること

- **Web 版と同じものを送る**: 読み書きの口・本文・コードは、L-Connec+ の Web 版と同じ（`server/lconnect/vouchers.ts`）。入力の確かめ・その順・文言も Web 版に合わせる（`vouchers/voucherRules.ts`）。
- **ほかの人の等級は、配分の振り分けのほかに読まない**: 等級（`SC3` など）は、本人と、選んだ被配分者の分だけを読む。
  Web 版は本人の等級しか読まない。選んだ被配分者の等級をこの使い道のために読むことは、所有者が人事総務の了承を得た（2026-12-14）。
- **書けたか分からない書き込みは、送り直さない**: アプリの時間切れ・送り始めたあとで切れた通信・API Gateway の 504・L-Connec+ の断りの文のないそのほかの 5xx は、
  「読み直して確かめてください」と知らせる（`LConnectUnsureError`）。2xx は、本文を読めなくても JSON でなくても、書けたものとする。
- **サインインは、本人と確かめてから残す**: L-Connec+ の `/users/me` のメールアドレスが、ログインしている人の TiMS の `email` であることを確かめる（両方が分かるとき）。
  TiMS を読めなければ、確かめないまま残さず、サインインを取り消す。残すのは更新用のトークンだけで、だれのものかと一緒に、この端末だけのキーチェーンに置く（`server/lconnect/client.ts` の先頭のコメント）。
- **端末は人の手を渡る**: アプリからログアウト（人が押したとき）すると、L-Connec+ のサインインを取り消して消す。
  別の人がログインする前（`prepareLogin`）には、ほかの人のサインインを取り消し、端末のクッキーをすべて消す（どちらも `session/linkedAccounts.ts` を通す）。
- **同僚の金額・等級の出る画面は、アプリの切り替え画面に写さない**（`usePrivacyScreen`）。
- **領収書を端末に置くときの名前は決まった名前**（`openReceiptFile`）。サーバーの id を名前にしない。
- **申請の本文にメールアドレスを入れるのは申請者だけ**（Web 版と同じ）。

## 読み書き

- `vouchers/vouchersSource.ts` が L-Connec+ を読み書きする（持っている金券・履歴・申請・自分が判定する申請 / わたす・申請する・判定する）。
- 相手は L-Connec+ の API Gateway。Web 版と同じく、Cognito の ID トークンを `Authorization` に付ける（`server/lconnect/client.ts`）。
- 審査用のデモは、見本のデータだけを変える（`demo/demoVouchers.ts`）。
- 入力の確かめは画面が先に呼んで文を出す。わたす（`transferProblem`）と判定（`judgmentProblem`）は、`vouchersSource` でも送る前に同じ確かめをする。
  精算申請の入力の誤りは、Web 版の順で、まとめて出す（`applyProblems`）。
- 申請の詳細には、自分の分を出す（自分が判定する段 `myStep`、被配分者としての自分の取り分 `myShare`）。
- 読むのにサインインが要るときは、`vouchers/vouchersSignIn.ts` にシートを頼み（`screens/vouchers/VouchersSignInSheet.tsx`。`app/(app)/_layout.tsx` で CoCoToru のシートの横に置く）、1 回だけやり直す（`rooms/` と同じ。シートの作りは [rooms.md](rooms.md#サインインのシート)）。

## 承認者

- はじめに、L-Connec+ の承認の経路を入れておく。Web 版と同じく、どの承認者も別の人に替えられる。
- 第１承認者は前に足せる。第１承認の段は 3 人まで（経路の第１承認者も数える。`MAX_FIRST_APPROVERS`）。最終承認者は外せない。

## 人を探す・まとめて選ぶ

- 人（わたす相手・被配分者・承認者）は、名前・かな・社員番号・部署で探す。自分の部署の人を先に、かな順で出し、自分と、もう選んだ人は出さない
  （`vouchers/peopleSearch.ts`。デモも同じ）。人ごとの比べる字は一度だけ作って覚える（かながあとから届いたら作り直す）。
- 被配分者は、1 つの探すシートで何人もまとめて選べる（`SearchField` の `onPickMany`。`components/ui/pickers/search.tsx`）。
- 本部・ブロック・チームをまるごと選ぶこともできる。シートは、自分のチーム・ブロック・本部を先に並べる（名前を打った組織も出す）。
  組織の行（`members` を持つ `Found`）は、その組織の人のうち L-Connec+ にいる人をすべて選ぶ。自分と、もう選んだ人は除く（`searchUnits`。`vouchers/peopleSearch.ts`）。
- 組織は、EZCraft の TiMS の組織の木（`TMS_Dept`。階層 3 本部・4 ブロック・5 チーム）と、その日の社員ごとの部署から作る
  （`server/ezcraft/tims/orgUnits.ts`。TiMS の申請のページが読むのと同じ表）。組織には、その部署の人と、その下のすべての部署の人が入る。
- 人の一覧は、入力の画面を開いたときに読む。探すのはシートの中で、iOS ではシートの上に L-Connec+ のサインインのシートを出せないため
  （サインインが要る検索は、聞かずに失敗する）。
- L-Connec+ の `/users` には、かなもメールアドレスもない。かなは、EZCraft の社員の表から社員番号で引く（`server/ezcraft/tims/readings.ts`。どちらのシステムも同じ社員番号）。
  かなは少しだけ待つ。かなを読めなかったときは、数分のあいだ読み直さない。

## 等級で自動振り分け

Web 版にはない、アプリだけの助け（「等級で自動振り分け」）。

- 金額か被配分者が変わるたびに計算し直す。金額を手で打ったら、そこで止まる。スイッチを入れ直すと、計算し直す。
- 申請の金額を、自分と被配分者に `rankWeight` の重みで分ける（`splitByWeights`。`vouchers/voucherRules.ts`）。
  - 重み: 等級が 1 つ上がるごとに +0.5（AW→OD→SC→SI→SP→SA→IA）、等級の中の数字 1 つごとに +0.1。ほかは 1.0。
  - 被配分者の金額は 1,000 円（`SPLIT_UNIT`）に切り捨て、残りは自分に付ける。
  - 0 円になる被配分者には、自分の取り分から 1,000 円ずつ回す（重い人から。自分の取り分が続くかぎり）。
  - 自分の取り分は、自分の残高までにする（`ownMax`）。超える分は、取り分にいちばん足りていない被配分者へ 1,000 円ずつ回す。
- 被配分者は 1 人 1 行（名前・部署・等級・金額。`PersonAmountRow`）。左になぞって外すか、まとめて外す。「申請する」は、等級を読み終えるまで待つ。
- 等級は今日のもの。EZCraft の給与の等級の表（`server/ezcraft/ranks.ts`。`TM_RANK`・`TM_RANK_EMP_R`）から、本人と、選んだ被配分者の分だけを読み、行に出す（`SC3`）。

## 領収書

- 領収書は、撮るか選んだ写真（`platform/photos.ts`。expo-image-picker。JPEG）。長い辺が 2000 ピクセルを超える写真は、縦横の比のまま縮める（expo-image-manipulator。縮められなければ、そのまま送る）。選んだらすぐ、L-Connec+ の S3 のバケットに置く。
  名前は Web 版と同じ `public/<英数字 16 字>.jpg`。申請には、その名前だけを入れる。
- S3 には、Cognito の Identity Pool から受け取る短い期限の AWS の鍵と、自前の SigV4 の署名でつなぐ（`server/lconnect/receipts.ts`。AWS が公開している例で試してある）。
- 領収書の画像は、15 分の署名付き URL で出す。同じ URL を 10 分使い回す（端末の画像のキャッシュが効くように）。URL は、AWS の鍵と一緒に忘れる。
- 領収書（画像・PDF）は、端末のプレビューで開いて拡大できる。端末には決まった名前で置く（`openReceiptFile`）。

## 一覧の続き

- 履歴と承認の一覧は、下まで送ると続きを読む（`useMoreItems`。`components/ui/useMoreItems.ts`）。0 件が返ったら終わり。
- 続きの位置（`offset`）は、L-Connec+ の一覧での位置。行ごとに「次の位置」（`next`）を持たせ、出している行のいちばん先から読む（`nextOffset`）。
  Web 版は出している件数を使うが、アプリは出さない行（知らない種別の履歴など）があるので、件数だと同じ所を読み直し続ける。
- 1 回ぶんに出せる行が 1 つもなければ、その先を続けて読む（5 回まで。`readPage`。`server/lconnect/vouchers.ts`）。

## 配り方

- マイアプリには、どのビルドでも出す（`EXTRA_APPS`。`myApps/extraApps.ts`）。
  2026-12-14 に所有者が、本物の書き込み（わたす・申請・判定）を送って確かめる前に、TestFlight へ出すと決めた。
