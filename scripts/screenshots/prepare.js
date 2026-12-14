// 画面の画像（docs/screens/images/）を撮る前の用意。アプリを Web（Chromium）で動かすために、
// react-native-web を package.json を変えずに入れ、Web では足りない所を node_modules の中だけで補う。
// アプリのコードと package.json・package-lock.json は変えない。撮り終えたら `npm ci` で node_modules を元に戻す。
//
// 使い方: node scripts/screenshots/prepare.js
//
// 補う所（どれも撮るときだけの都合。アプリは Web を出さない）:
// 1. react-native-web の AccessibilityInfo に、アプリが聞く isReduceTransparencyEnabled などがない（描く途中で止まる）。
//    読み上げはいつも「使っている」と答えるので「使っていない」にする（読み上げ用の出し方にならないように）
// 2. react-native-web の onLayout の知らせに currentTarget がない（会議室予約の時間割が measureInWindow で止まる）
// 3. react-native-web の Alert は何も出さず、ボタンも押さない（確かめ・知らせの先へ進めない）。
//    出した Alert を window.__alerts に残し、取消でない最後のボタンを押す（window.__alertPick で選び直せる）
// 4. expo-notifications の useLastNotificationResponse が、Web にない関数を呼んで止まる
/* global __dirname */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '../..');
const mod = (p) => path.join(root, 'node_modules', p);
const MARK = '/* screenshots */';

function patch(file, pairs) {
  const p = mod(file);
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes(MARK)) return console.log(`済み  ${file}`);
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error(`${file} に、直す所が見つかりません（版が変わった？）: ${from.slice(0, 60)}`);
    s = s.replace(from, to);
  }
  fs.writeFileSync(p, `${MARK}\n${s}`);
  console.log(`直した ${file}`);
}

// react-native-web を、いまの Expo SDK に合う版で入れる（package.json は変えない）。
// 錠（package-lock.json）に入らないので、範囲（~0.21.4）ではなくその版ちょうどにし、入れるときのスクリプトは走らせない
const bundled = JSON.parse(fs.readFileSync(mod('expo/bundledNativeModules.json'), 'utf8'));
const webVersion = bundled['react-native-web'].replace(/^[~^]/, '');
if (!fs.existsSync(mod('react-native-web/package.json'))) {
  execFileSync('npm', ['install', '--no-save', '--ignore-scripts', `react-native-web@${webVersion}`], { cwd: root, stdio: 'inherit' });
}

for (const dir of ['dist/exports', 'dist/cjs/exports']) {
  patch(`react-native-web/${dir}/AccessibilityInfo/index.js`, [
    ['resolve(true);\n  });\n}\nvar prefersReducedMotionMedia', 'resolve(false);\n  });\n}\nvar prefersReducedMotionMedia'],
    [
      '  isReduceMotionEnabled,\n',
      '  isReduceMotionEnabled,\n' +
        ['isReduceTransparencyEnabled', 'isBoldTextEnabled', 'isGrayscaleEnabled', 'isInvertColorsEnabled', 'isDarkerSystemColorsEnabled', 'isHighTextContrastEnabled']
          .map((name) => `  ${name}: () => Promise.resolve(false),\n`)
          .join(''),
    ],
  ]);
  patch(`react-native-web/${dir}/Alert/index.js`, [
    [
      'class Alert {\n  static alert() {}\n}',
      `class Alert {
  static alert(title, message, buttons, options) {
    var list = buttons && buttons.length ? buttons : [{ text: 'OK' }];
    var texts = list.map(function (b) { return b.text; });
    (window.__alerts = window.__alerts || []).push({ title: title, message: message, buttons: texts });
    var pick = window.__alertPick ? window.__alertPick(title, message, texts) : null;
    var target = pick != null ? list.find(function (b) { return b.text === pick; }) : list.slice().reverse().find(function (b) { return b.style !== 'cancel'; }) || list[list.length - 1];
    setTimeout(function () { if (target && target.onPress) target.onPress(); else if (options && options.onDismiss) options.onDismiss(); }, 50);
  }
}`,
    ],
  ]);
}
for (const dir of ['dist/modules', 'dist/cjs/modules']) {
  patch(`react-native-web/${dir}/useElementLayout/index.js`, [
    [
      "              Object.defineProperty(event.nativeEvent, 'target', {",
      "              Object.defineProperty(event, 'currentTarget', {\n                enumerable: true,\n                get: () => entry.target\n              });\n              Object.defineProperty(event.nativeEvent, 'target', {",
    ],
  ]);
}
patch('expo-notifications/build/useLastNotificationResponse.js', [
  ['const response = getLastNotificationResponse();', 'let response = null; try { response = getLastNotificationResponse(); } catch (e) {}'],
]);

console.log('\n用意ができました。別の端末で `npx expo start --web --port 8081` を動かしてから、`node scripts/screenshots/capture.js` で撮ります。');
