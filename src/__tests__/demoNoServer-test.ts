// 審査用のデモ（AGENTS.md の Demo mode）: デモのセッションでは、機能の取り先（*Source.ts）のどの関数も、サーバーとのやり取り
// （src/server/ の関数）を一つも呼ばないこと。
//
// 取り先のファイルを型の解析で読み、session を受け取る公開の関数をすべて拾って、デモのセッションで呼ぶ。そのあいだに
// src/server/ のどれかの関数が呼ばれたら（SQL を組み立てただけでも）、その関数の名前と一緒に落とす。
// 新しい読み書きを足して、デモの分かれ道（session.demo）を書き忘れると、ここで分かる。
//
// session のほかの引数は、何を読んでも何を呼んでも止まらない「なんでも」の値を渡す（デモの見本は、それで落ちてもよい。
// 見るのは、サーバーの関数を呼んだかどうかだけ）。
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
// 本物のセッションで確かめるところでも、通信はしない（つながらないことにする）
jest.mock('expo/fetch', () => ({ fetch: jest.fn(() => Promise.reject(new TypeError('Network request failed'))) }));

const SRC = join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** test ファイルからの、拡張子なしの相対の名前（jest.doMock・require に渡す） */
const specOf = (file: string) => `./${relative(__dirname, file).replace(/\.tsx?$/, '')}`;

/** 呼ばれたサーバーの関数（「ファイル: 関数」） */
const serverCalls: string[] = [];

// src/server/ の関数を、呼ばれたら書き留めてから本物を呼ぶものに替える（エラーの型・定数は、そのまま）
for (const file of walk(join(SRC, 'server'))) {
  const spec = specOf(file);
  const where = relative(SRC, file);
  jest.doMock(spec, () => {
    const actual = jest.requireActual(spec) as Record<string, unknown>;
    const wrapped: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(actual)) {
      // 大文字で始まるのは、エラーの型と定数（instanceof で見分けるので、替えない）
      wrapped[name] =
        typeof value === 'function' && !/^[A-Z]/.test(name)
          ? (...args: unknown[]) => {
              serverCalls.push(`${where}: ${name}`);
              return (value as (...a: unknown[]) => unknown)(...args);
            }
          : value;
    }
    return wrapped;
  });
}

/** 取り先のファイルの、session を最初に受け取る公開の関数の名前 */
function sessionFunctions(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  for (const st of sf.statements) {
    if (!ts.isFunctionDeclaration(st) || !st.name) continue;
    if (!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const first = st.parameters[0];
    if (first && ts.isIdentifier(first.name) && first.type?.getText(sf) === 'Session') names.push(st.name.text);
  }
  return names;
}

/** 何を読んでも、呼んでも、数や字にしても止まらない値（then は持たない: await で待ち続けないように） */
function anything(): unknown {
  return new Proxy(function () {}, {
    get(_target, key) {
      if (key === 'then') return undefined;
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return function* () {};
      if (key === Symbol.asyncIterator) return async function* () {};
      if (key === 'length') return 0;
      return anything();
    },
    apply: () => anything(),
    construct: () => anything() as object,
    has: () => false,
  });
}

/** 呼んで、終わるか落ちるか、少し待つまで待つ（シートの答えを待ち続けるものもあるので） */
async function settle(value: unknown): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.resolve(value).catch(() => undefined),
    new Promise((resolve) => {
      timer = setTimeout(resolve, 200);
    }),
  ]);
  clearTimeout(timer);
}

const sourceFiles = walk(SRC).filter((f) => /Source\.ts$/.test(f) && !f.includes('__tests__'));
const cases = sourceFiles.flatMap((file) => sessionFunctions(file).map((name) => [relative(SRC, file), name, file] as const));

test('取り先のファイルを見つけ、session を受け取る関数を拾えている（拾い方が壊れていない）', () => {
  expect(sourceFiles.length).toBeGreaterThanOrEqual(9);
  expect(cases.length).toBeGreaterThan(80);
  expect(cases.map(([, name]) => name)).toEqual(expect.arrayContaining(['loadVoucherHome', 'loadSiteDay', 'saveDay', 'loadPayslipList']));
});

test.each(cases)('デモのセッションでは、%s の %s がサーバーの関数を呼ばない', async (_where, name, file) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DEMO_SESSION } = require('../demo/demoAccount') as typeof import('../demo/demoAccount');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fn = (require(specOf(file)) as Record<string, (...args: unknown[]) => unknown>)[name];
  expect(typeof fn).toBe('function');
  const args = Array.from({ length: Math.max(fn.length, 6) }, (_, i) => (i === 0 ? DEMO_SESSION : anything()));
  serverCalls.length = 0;
  try {
    await settle(fn(...args));
  } catch {
    // デモの見本が「なんでも」の値で落ちてもよい（見るのは、サーバーの関数を呼んだかだけ）
  }
  expect(serverCalls).toEqual([]);
});

test('本物のセッションなら、同じしかけでサーバーの関数を呼んだと分かる（このテストが本当に見張れている）', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { loadRoomsBase } = require('../rooms/roomsSource') as typeof import('../rooms/roomsSource');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { loadTimsMe } = require('../employee/employeeSource') as typeof import('../employee/employeeSource');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { loadVoucherHome } = require('../vouchers/vouchersSource') as typeof import('../vouchers/vouchersSource');
  for (const run of [
    () => loadRoomsBase({ username: 'someone' }),
    () => loadTimsMe({ username: 'someone' }, '2026-12-14'),
    () => loadVoucherHome({ username: 'someone' }),
  ]) {
    serverCalls.length = 0;
    await settle(run());
    expect(serverCalls.length).toBeGreaterThan(0);
  }
});
