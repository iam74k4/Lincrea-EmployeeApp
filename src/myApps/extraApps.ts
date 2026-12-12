// EZCraft のマイアプリには出てこないが、一覧に並べるアプリ（ほかのシステムを、このアプリの画面で使うもの）。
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

export const EXTRA_APPS: readonly MyApp[] = [ROOMS_APP];

/** EZCraft の一覧に、ここのアプリを足す（同じ ID が EZCraft にあれば、EZCraft のほうを使う） */
export function withExtraApps(apps: readonly MyApp[]): MyApp[] {
  return [...apps, ...EXTRA_APPS.filter((e) => !apps.some((a) => a.logicName === e.logicName))];
}
