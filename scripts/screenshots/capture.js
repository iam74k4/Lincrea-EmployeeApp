// 画面の画像を撮る（docs/screens/images/ の元）。審査用のデモでログインし、shots.js の画面を順に撮る。
// iPhone の大きさ（393×852、2 倍）で、Web（Chromium）に描いたものを撮る。端末の見た目とは少し違う（docs/screens.md の「画面ごとの仕様」）。
//
// 使い方（手順は scripts/screenshots/README.md）:
//   node scripts/screenshots/capture.js [画像の名前 ...]     名前を並べたら、その画像だけを撮る
//   OUT=フォルダ で撮った画像の置き場を変える（初めは一時フォルダの lincrea-screens）
//
// Playwright と Chromium が要る（このリポジトリの依存には入れない。どこからでも require('playwright') できる所で動かす）。
/* global __dirname */
/* eslint import/no-unresolved: ["error", { "ignore": ["^playwright$"] }] */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const shots = require('./shots');

const BASE = process.env.BASE_URL || 'http://localhost:8081';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'lincrea-screens');
const only = process.argv.slice(2);
const want = (name) => only.length === 0 || only.includes(name);

// デモのユーザー名とパスワードは、アプリと同じもの（src/demo/demoAccount.ts）を読む
const account = fs.readFileSync(path.resolve(__dirname, '../../src/demo/demoAccount.ts'), 'utf8');
const demo = (name) => account.match(new RegExp(`${name} = '([^']+)'`))[1];

const DEVICE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' };

// Web の入力欄は決まった幅（20 字ぶん）を持ち、端末のように中身の幅にならない。数字や「入力」の字が切れないように、中身に合わせる
async function newContext(browser, storageState) {
  const ctx = await browser.newContext({ ...DEVICE, storageState });
  await ctx.addInitScript(() => {
    const add = () => {
      const style = document.createElement('style');
      style.textContent = 'input,textarea{field-sizing:content}';
      document.head.appendChild(style);
    };
    if (document.head) add();
    else document.addEventListener('DOMContentLoaded', add);
  });
  return ctx;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  let failed = 0;

  // ログインの画面を撮ってから、デモでログインする（ログインの印は、ブラウザーの保存場所に残る）
  const first = await newContext(browser);
  const login = await first.newPage();
  await login.goto(`${BASE}/login`, { waitUntil: 'load', timeout: 300000 });
  await login.waitForTimeout(4000);
  if (want('login')) {
    await login.screenshot({ path: path.join(OUT, 'login.png') });
    console.log('撮った login');
  }
  await login.getByPlaceholder('ユーザー名').fill(demo('DEMO_USERNAME'));
  await login.getByPlaceholder('パスワード').fill(demo('DEMO_PASSWORD'));
  await login.getByLabel('ログイン', { exact: true }).click();
  await login.waitForTimeout(5000);
  const state = await first.storageState();
  await first.close();

  // 画面ごとに新しいページで、マイアプリから始める（デモの見本は、ページを開くたびに初めに戻る）
  const ctx = await newContext(browser, state);
  for (const shot of shots) {
    const names = shot.shot === false ? null : [shot.name];
    const page = await ctx.newPage();
    const snap = async (name) => {
      await page.waitForTimeout(1200);
      if (want(name)) {
        await page.screenshot({ path: path.join(OUT, `${name}.png`) });
        console.log(`撮った ${name}`);
      }
    };
    // 撮りたい画像がこの手順に入っていなければ飛ばす（snap で撮るものは、名前が分からないので、いつも動かす）
    if (names && !names.some(want)) {
      await page.close();
      continue;
    }
    try {
      await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 120000 });
      await page.waitForTimeout(2500);
      await shot.steps(page, snap);
      if (names) await snap(shot.name);
    } catch (e) {
      failed += 1;
      console.log(`撮れなかった ${shot.name}: ${e.message.split('\n')[0]}`);
    }
    await page.close();
  }
  await browser.close();
  console.log(`\n${OUT} に置きました。docs に入れるには: python3 scripts/screenshots/shrink.py ${OUT}`);
  process.exit(failed ? 1 : 0);
})();
