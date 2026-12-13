// EZCraft のマイアプリには出てこないが、一覧に並べるアプリ（ほかのシステムを、このアプリの画面で使うもの）と、
// マイアプリの一覧の枠（どのシステムのアプリか。システムごとに見出しを付けて分ける）。
// 名前・アイコン・開く画面は、ほかのアプリと同じく src/myApps/knownApps.ts で決める（ここのアプリケーション ID で引く）。
import type { MyApp } from '../models/myApp';

const extra = (logicName: string, name: string, description: string): MyApp => ({
  id: `extra-${logicName}`,
  name,
  logicName,
  formName: '',
  description,
  icon: { name: 'desktop', color: '#FFFFFF', background: '#1C6EF2' },
  isAvailable: true,
  isDeveloping: false,
  releasedAt: null,
  releaseId: '',
  releaseNotes: '',
});

/** CoCoToru（会議室予約）。ログインは Microsoft のシングルサインオン（EZCraft とは別） */
export const ROOMS_APP: MyApp = extra('CoCoToru', '会議室予約', 'CoCoToru の会議室予約');

/** L-Connec+（社内の金券）。ログインは Microsoft のシングルサインオン（EZCraft とは別） */
export const VOUCHERS_APP: MyApp = extra('LConnecPlus', '金券', 'L-Connec+ の金券');

/**
 * 金券を一覧に出すか。L-Connec+ は読むだけつないだ（わたす・申請・判定は、まだ見本〔審査用のデモ〕だけ）ので、
 * 開発中のビルド（シミュレーターなど）だけに出す。TestFlight・Google Play のビルドでは出さない。書き込みもつないだら、どのビルドにも出す
 */
export const VOUCHERS_LISTED = __DEV__;

export const EXTRA_APPS: readonly MyApp[] = VOUCHERS_LISTED ? [ROOMS_APP, VOUCHERS_APP] : [ROOMS_APP];

/** EZCraft の一覧に、ここのアプリを足す（同じ ID が EZCraft にあれば、EZCraft のほうを使う） */
export function withExtraApps(apps: readonly MyApp[]): MyApp[] {
  return [...apps, ...EXTRA_APPS.filter((e) => !apps.some((a) => a.logicName === e.logicName))];
}

/** マイアプリの一覧の枠。見出しにシステムの名前を出し、この順に並べる（ログインも別々のシステム） */
export const APP_SYSTEMS = ['EZCraft', 'CoCoToru', 'L-Connec+'] as const;
export type AppSystem = (typeof APP_SYSTEMS)[number];

/** EZCraft でないアプリの、システム（アプリケーション ID で引く。Map なので constructor などの名前にも当たらない） */
const SYSTEM_OF = new Map<string, AppSystem>([
  [ROOMS_APP.logicName, 'CoCoToru'],
  [VOUCHERS_APP.logicName, 'L-Connec+'],
]);

/** そのアプリのシステム（ここで決めていないものは、EZCraft のマイアプリのアプリ） */
export function systemOf(app: MyApp): AppSystem {
  return SYSTEM_OF.get(app.logicName) ?? 'EZCraft';
}

/** 一覧をシステムごとの枠に分ける（APP_SYSTEMS の順。枠の中は渡した順のまま。アプリのない枠は出さない） */
export function appsBySystem(apps: readonly MyApp[]): { system: AppSystem; apps: MyApp[] }[] {
  return APP_SYSTEMS.map((system) => ({ system, apps: apps.filter((app) => systemOf(app) === system) })).filter((group) => group.apps.length > 0);
}
