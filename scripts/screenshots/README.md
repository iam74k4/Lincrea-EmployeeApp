# 画面の画像を撮る道具

[docs/screens/](../../docs/screens/) の画面ごとの仕様に載せる画像（`docs/screens/images/`）を撮る。
審査用のデモ（見本のデータ。本物の社員のデータは写らない）でログインし、アプリを Web（Chromium）で動かして、iPhone の大きさで撮る。

アプリは Web を出していない。ここで Web に描くのは、シミュレーターや端末なしで（Linux でも）同じ画面を撮り直せるようにするためだけ。
そのため、見出しの戻る矢印・アイコン（Web は Android と同じ Material Symbols）・シートの形・Liquid Glass は、iPhone・Android の見た目と少し違う。

## 撮り方

```bash
node scripts/screenshots/prepare.js                 # 1. react-native-web を入れ、Web で足りない所を node_modules の中で補う（package.json は変えない）
npx expo start --web --port 8081                    # 2. 別の端末で動かしたままにする
node scripts/screenshots/capture.js                 # 3. 全部を撮る（名前を並べると、その画像だけ。例: capture.js tims-day walk）
python3 scripts/screenshots/shrink.py "$TMPDIR/lincrea-screens"   # 4. 256 色にして docs/screens/images/ に置く（置き場は capture.js が最後に出す）
npm ci                                              # 5. node_modules を元に戻す（2 を止めてから）
```

- 要るもの: Node（プロジェクトと同じ）、Playwright と Chromium（依存には入れない。どこからでも `require('playwright')` できる所で動かす。例: `npm i -g playwright && npx playwright install chromium`）、Python と Pillow（`pip install pillow`）。
- 撮る画面と、そこへたどる操作は [shots.js](shots.js)。画像の名前は docs/screens/*.md の `<img src="images/….png">` と同じにする。
- 画面の文言・行の並びを変えたら、shots.js の押す字も直す。撮れなかった画面は「撮れなかった」と出る。
- デモの見本は今日の日付から作る。shots.js の日付の字（「12/09(水)」など）は 2026-12-14 に撮ったときのもの。別の日に撮るなら、見本の日に合わせて直す。
- 時刻で変わる画面がある（会議室予約の今の時刻の線、今日の過ぎた時間）。

## 気をつけること

- リポジトリは公開なので、画像に本物のデータを入れない。撮るのはデモだけ（capture.js はデモのユーザー名とパスワードを `src/demo/demoAccount.ts` から読んでログインする）。本物のアカウントでログインして撮らない。
- react-native-web は package-lock.json に入らないので、prepare.js は Expo が合わせる版ちょうど（`~0.21.4` なら `0.21.4`）で、入れるときのスクリプトを走らせずに（`--ignore-scripts`）入れる。
- 撮り終えたら `npm ci` で node_modules を戻す。補ったままの node_modules で端末向けに作らない。GitHub Actions のビルドは、runner の上で package-lock.json から `npm ci` で作った node_modules（または、そうして作って控えたもの）を使うので、ここで補ったものは配るビルドに入らない。

## prepare.js が補う所

どれも撮るときだけの都合で、node_modules の中だけを直す（`npm ci` で元に戻る）。

| 所 | 補うこと |
| --- | --- |
| react-native-web の `AccessibilityInfo` | アプリが聞く `isReduceTransparencyEnabled` などを足す。読み上げを「使っていない」と答える |
| react-native-web の `onLayout` | 知らせに `currentTarget` を付ける（会議室予約の時間割が `measureInWindow` を使う） |
| react-native-web の `Alert` | Web では何も出さないので、出した Alert を `window.__alerts` に残し、取消でない最後のボタンを押す（確かめ・知らせの先へ進むため） |
| expo-notifications の `useLastNotificationResponse` | Web にない関数を呼んで止まるので、止まらないようにする |
