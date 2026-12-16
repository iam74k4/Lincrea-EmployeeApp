// フォルダの層の決まり（AGENTS.md の「Architecture」）を、import を読んで確かめる。
// 上の層は下の層を使ってよい。下の層は上の層を使わない（同じ層どうしはよい）。
//
//   7 app/          ルート（画面を出すだけ）
//   6 screens/      画面
//   5 components/   画面の部品
//   4 myApps/ attendance/ session/ demo/ employee/ health/ payslip/ walk/ qualifications/ apply/ approval/ rooms/ vouchers/
//                                                機能（相手の API に依存しない）
//   3 auth/                                      ログインの流れ
//   2 server/                                    サーバーとのやり取り（http.ts は共通。相手ごとに server/<相手>/。表と列の名前・SQL はここだけ）
//   1 models/ platform/ core/ shims/             相手に依存しない型 / 端末ごとの部品 / 設定・時計・テーマ
import { readdirSync, readFileSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';
import ts from 'typescript';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

const LAYERS: Record<string, number> = {
  app: 7,
  screens: 6,
  components: 5,
  myApps: 4,
  attendance: 4,
  session: 4,
  demo: 4,
  employee: 4,
  health: 4,
  payslip: 4,
  walk: 4,
  qualifications: 4,
  apply: 4,
  approval: 4,
  rooms: 4,
  vouchers: 4,
  auth: 3,
  server: 2,
  models: 1,
  platform: 1,
  core: 1,
  shims: 1,
};
/** 画面の側（外部 API の相手ごとのフォルダを、直接は使わない） */
const UI = new Set(['app', 'screens', 'components']);

type Import = { from: string; spec: string; target: string | null; typeOnly: boolean };

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== '__tests__') walk(p, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

function resolveFile(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    try {
      readFileSync(c);
      return c;
    } catch {
      // 次の候補
    }
  }
  return null;
}

const files = walk(SRC);
const imports: Import[] = files.flatMap((f) => {
  const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: Import[] = [];
  const add = (spec: string, typeOnly: boolean) => found.push({ from: f, spec, target: spec.startsWith('.') ? resolveFile(f, spec) : null, typeOnly });
  for (const st of sf.statements) {
    if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      add(st.moduleSpecifier.text, ts.isImportDeclaration(st) ? !!st.importClause?.isTypeOnly : st.isTypeOnly);
    }
  }
  // require('…') と import('…') も import と同じに数える（決まりを、書き方を変えてすり抜けない）。
  // 型の中の import('…')（typeof import('…') など）は、型だけの import として数える
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) add(node.arguments[0].text, false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      add(node.argument.literal.text, true);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
});

/** コードでないもの（画像など）の読み込みは、層の決まりの外 */
const isCode = (spec: string) => !/\.(png|jpe?g|gif|svg|json|ttf|otf|html)$/.test(spec);

const rel = (p: string) => relative(ROOT, p);
const layerOf = (p: string) => relative(SRC, p).split('/')[0];

test('src/ のファイルは、どれも決まった層のフォルダの中にある（直下や知らないフォルダに置かない）', () => {
  const stray = files.filter((f) => !(layerOf(f) in LAYERS)).map(rel);
  expect(stray).toEqual([]);
});

test('import の先が、どれも見つかる', () => {
  expect(imports.filter((i) => i.spec.startsWith('.') && isCode(i.spec) && !i.target).map((i) => `${rel(i.from)} -> ${i.spec}`)).toEqual([]);
});

test('下の層から、上の層を使わない', () => {
  const upward = imports
    .filter((i) => i.target && i.target.startsWith(SRC))
    .filter((i) => LAYERS[layerOf(i.target!)] > LAYERS[layerOf(i.from)])
    .map((i) => `${rel(i.from)} (${layerOf(i.from)}) -> ${rel(i.target!)} (${layerOf(i.target!)})`);
  expect(upward).toEqual([]);
});

/** 外部 API の相手ごとのフォルダ（src/server/<相手>/ の中）のファイルか */
const isProviderFile = (p: string) => {
  const r = relative(join(SRC, 'server'), p);
  return !r.startsWith('..') && r.includes('/');
};
/** 機能の「取り先」（機能のフォルダのすぐ下の *Source.ts） */
const isSource = (p: string) => LAYERS[layerOf(p)] === 4 && /^[^/]+\/[^/]+Source\.ts$/.test(relative(SRC, p));
/** 相手ごとのフォルダを直接使ってよいファイル: 外部 API そのもの・ログインの流れ・機能の「取り先」（*Source.ts） */
const mayUseProvider = (p: string) => ['server', 'auth'].includes(layerOf(p)) || isSource(p);

test('外部 API の相手ごとのフォルダ（src/server/<相手>/）は、決まったところからしか使わない（画面・機能は *Source.ts を通す）', () => {
  const direct = imports
    .filter((i) => i.target && isProviderFile(i.target) && !mayUseProvider(i.from))
    .map((i) => `${rel(i.from)} -> ${rel(i.target!)}`);
  expect(direct).toEqual([]);
});

test('*Source.ts は、機能のフォルダのすぐ下にだけ置く（画面の側や、下の層・フォルダの奥に置いて、相手ごとのフォルダを使う口を増やさない）', () => {
  expect(files.filter((f) => /Source\.tsx?$/.test(f) && !isSource(f)).map(rel)).toEqual([]);
  expect(files.filter((f) => UI.has(layerOf(f)) && /Source\.tsx?$/.test(f)).map(rel)).toEqual([]);
});

// 機能（層 4）どうしは同じ層なので、上の決まりでは向きを見ない。どの機能がどの機能を使うかは、ここに書いたものだけにする
// （新しい組み合わせは、ここに足して決める。いつのまにか絡み合わないように）。
//   - demo は、どの機能の取り先（*Source.ts）からも使う。demo は、見本を作るために機能の型と決まりを使う
//   - session は、ログアウトの始末のために、控えを持つ機能を使う。会議室・金券の始末は app/_layout.tsx がつなぐ（session は名前を知らない）
const FEATURE_USES: Record<string, readonly string[]> = {
  myApps: ['demo'],
  attendance: ['apply', 'demo', 'employee'],
  apply: ['attendance', 'demo', 'employee'],
  approval: ['apply', 'demo'],
  employee: ['demo'],
  health: ['demo'],
  payslip: ['demo'],
  walk: ['demo'],
  qualifications: ['demo'],
  rooms: ['demo', 'employee', 'session'],
  vouchers: ['demo', 'employee', 'session'],
  session: ['attendance', 'demo', 'myApps', 'payslip'],
  demo: ['apply', 'attendance', 'rooms', 'vouchers', 'walk'],
};

test('機能（層 4）どうしの使い方は、決めた組み合わせだけ（型だけの import も数える）', () => {
  const features = Object.keys(LAYERS).filter((name) => LAYERS[name] === 4);
  expect(Object.keys(FEATURE_USES).sort()).toEqual([...features].sort());
  const used = new Map<string, Set<string>>(features.map((name) => [name, new Set<string>()]));
  for (const i of imports) {
    if (!i.target || !i.target.startsWith(SRC)) continue;
    const [from, to] = [layerOf(i.from), layerOf(i.target)];
    if (LAYERS[from] === 4 && LAYERS[to] === 4 && from !== to) used.get(from)!.add(to);
  }
  // 書いていない組み合わせを使っていない。使わなくなった組み合わせも、ここから消す
  expect(Object.fromEntries(features.map((name) => [name, [...used.get(name)!].sort()]))).toEqual(
    Object.fromEntries(features.map((name) => [name, [...FEATURE_USES[name]].sort()])),
  );
});

test('実行時に読み込み合う（循環する）ファイルがない（型だけの import は数えない）', () => {
  const graph = new Map<string, string[]>();
  for (const i of imports) {
    if (!i.target || i.typeOnly || !i.target.startsWith(SRC)) continue;
    graph.set(i.from, [...(graph.get(i.from) ?? []), i.target]);
  }
  const state = new Map<string, 'open' | 'done'>();
  const cycles: string[] = [];
  const stack: string[] = [];
  const visit = (f: string) => {
    state.set(f, 'open');
    stack.push(f);
    for (const t of graph.get(f) ?? []) {
      if (state.get(t) === 'open') cycles.push([...stack.slice(stack.indexOf(t)), t].map(rel).join(' -> '));
      else if (!state.has(t)) visit(t);
    }
    stack.pop();
    state.set(f, 'done');
  };
  for (const f of files) if (!state.has(f)) visit(f);
  expect(cycles).toEqual([]);
});

test('表と列の名前は server/ の外に出さない（書く行の型 WriteRow を使わない・t_ m_ TMS_ TM_ で始まる表の名前を書かない）', () => {
  const outside = files.filter((f) => layerOf(f) !== 'server');
  const rowType = imports.filter((i) => layerOf(i.from) !== 'server' && /\bWriteRow\b/.test(readFileSync(i.from, 'utf8'))).map((i) => rel(i.from));
  // 表の名前だけの文字列と、SQL の中（from・join・into・update のあと）の表の名前
  const TABLE = '(?:[tm]_[a-z][a-z0-9_]*|TMS?_[A-Za-z][A-Za-z0-9_]*)';
  const named = new RegExp(`['"\`]${TABLE}['"\`]|\\b(?:from|join|into|update)\\s+${TABLE}\\b`);
  const tableNames = outside.filter((f) => named.test(readFileSync(f, 'utf8'))).map(rel);
  expect([...new Set(rowType)]).toEqual([]);
  expect(tableNames).toEqual([]);
});
