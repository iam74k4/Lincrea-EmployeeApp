// Cognito の部品（amazon-cognito-identity-js）の乱数を、端末の安全な乱数（expo-crypto）に差し替えていること。
// 差し替えは metro.config.js が、部品の中の「./getRandomValues」という読み込みを見つけて行う（src/shims/cognitoGetRandomValues.ts）。
// 部品を上げて、その読み込みの名前や置き場が変わると、差し替えは黙って効かなくなる（開発中は Math.random、本番はエラーになる）。
// そうなったら、ここで分かるようにする。
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..');
const COGNITO = join(ROOT, 'node_modules', 'amazon-cognito-identity-js');

test('部品は、React Native では「./getRandomValues」から乱数を読む（差し替えの目印が、いまの版にある）', () => {
  // React Native で使われる側（package.json の "react-native" と .native.js）
  const users = ['lib', 'es'].map((dir) => join(COGNITO, dir, 'utils', 'cryptoSecureRandomInt.native.js'));
  for (const file of users) {
    expect([file, existsSync(file)]).toEqual([file, true]);
    expect([file, /['"]\.\/getRandomValues['"]/.test(readFileSync(file, 'utf8'))]).toEqual([file, true]);
  }
});

test('metro.config.js は、部品の中の「./getRandomValues」だけを、アプリの差し替えのファイルにする', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const config = require('../../metro.config.js') as { resolver: { resolveRequest: (context: unknown, name: string, platform: string) => unknown } };
  const upstream = jest.fn(() => ({ type: 'sourceFile', filePath: 'upstream' }));
  const from = (originModulePath: string) => ({ originModulePath, resolveRequest: upstream });
  const inCognito = join(COGNITO, 'es', 'utils', 'cryptoSecureRandomInt.native.js');
  expect(config.resolver.resolveRequest(from(inCognito), './getRandomValues', 'ios')).toEqual({
    type: 'sourceFile',
    filePath: join(ROOT, 'src', 'shims', 'cognitoGetRandomValues.ts'),
  });
  expect(existsSync(join(ROOT, 'src', 'shims', 'cognitoGetRandomValues.ts'))).toBe(true);
  // ほかの読み込み・ほかの部品は、そのまま
  expect(config.resolver.resolveRequest(from(inCognito), './WordArray', 'ios')).toEqual({ type: 'sourceFile', filePath: 'upstream' });
  expect(config.resolver.resolveRequest(from(join(ROOT, 'src', 'auth', 'login.ts')), './getRandomValues', 'ios')).toEqual({ type: 'sourceFile', filePath: 'upstream' });
});
