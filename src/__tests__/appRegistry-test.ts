// アプリの登録簿がそろっていること。アプリを 1 つ足すときは、次の 4 か所に書く。どれかを忘れると、ここで分かる。
//   - src/myApps/knownApps.ts   名前・アイコン・並び順・開く画面（route）
//   - src/app/(app)/<route>     その画面のルート
//   - src/demo/demoApps.ts      審査用のデモの一覧（src/__tests__/demo-test.ts が、画面のあるアプリと同じことを確かめる）
//   - src/myApps/extraApps.ts   EZCraft のマイアプリに出ないアプリだけ（一覧に足す行と、どのシステムか）
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { EXTRA_APPS, systemOf } from '../myApps/extraApps';
import { KNOWN_APPS, knownApp } from '../myApps/knownApps';

const APP_ROUTES = join(__dirname, '..', 'app', '(app)');

test('知っているアプリの開く画面（route）には、どれもルートのファイルがある', () => {
  const missing = Object.entries(KNOWN_APPS)
    .filter(([, app]) => app.route)
    .filter(([, app]) => !existsSync(join(APP_ROUTES, `${app.route}.tsx`)) && !existsSync(join(APP_ROUTES, app.route!, 'index.tsx')))
    .map(([id, app]) => `${id}: ${app.route}`);
  expect(missing).toEqual([]);
});

test('ログイン後のルートのいちばん上は、マイアプリ（index）と、知っているアプリの画面だけ（一覧から開けない画面を置かない）', () => {
  const top = readdirSync(APP_ROUTES)
    .map((name) => name.replace(/\.tsx$/, ''))
    .filter((name) => name !== 'index' && name !== '_layout')
    .map((name) => `/${name}`)
    .sort();
  const routes = Object.values(KNOWN_APPS)
    .map((app) => app.route)
    .filter(Boolean)
    .sort();
  expect(top).toEqual(routes);
});

test('開く画面は、アプリごとに別（同じ画面を 2 つのアプリが指さない）', () => {
  const routes = Object.values(KNOWN_APPS).flatMap((app) => (app.route ? [app.route] : []));
  expect(new Set(routes).size).toBe(routes.length);
});

test('EZCraft の外のアプリは、どれも知っているアプリで、開く画面があり、EZCraft でないシステムの枠に入る', () => {
  for (const app of EXTRA_APPS) {
    expect([app.logicName, !!knownApp(app.logicName)?.route]).toEqual([app.logicName, true]);
    expect([app.logicName, systemOf(app) !== 'EZCraft']).toEqual([app.logicName, true]);
  }
  expect(new Set(EXTRA_APPS.map((a) => a.logicName)).size).toBe(EXTRA_APPS.length);
});
