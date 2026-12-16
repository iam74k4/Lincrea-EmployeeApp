// マイアプリの一覧を、どの外部 API から取るか。画面はここだけを使い、相手（いまは EZCraft）を知らない。
// 別の API（社内の API など）から取るようにするときは、src/server/<相手>/ に一覧を取る関数を作り、
// ここで差し替える（どの相手でも、アプリの形 MyApp（src/models/myApp.ts）にして返す）。
// EZCraft の一覧にないアプリ（会議室予約など。src/myApps/extraApps.ts）は、ここで足す。
// 審査用のデモは、サーバーに聞かずに見本の一覧（src/demo/demoApps.ts）を返す（ほかの *Source.ts と同じく、分かれ道はここに置く）。
import type { Session } from '../auth/login';
import { DEMO_APPS } from '../demo/demoApps';
import type { MyApp } from '../models/myApp';
import { fetchMyApps as fetchEzcraftApps } from '../server/ezcraft/myApps';
import { withExtraApps } from './extraApps';

export async function fetchMyApps(session: Session): Promise<MyApp[]> {
  if (session.demo) return DEMO_APPS;
  return withExtraApps(await fetchEzcraftApps());
}
