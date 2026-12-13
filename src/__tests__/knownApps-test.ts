import type { MyApp } from '../models/myApp';
import { DEMO_APPS } from '../demo/demoApps';
import { appsBySystem, systemOf, withExtraApps } from '../myApps/extraApps';
import { appOrder, displayName, knownApp } from '../myApps/knownApps';

/** サーバーが決める、アプリケーション ID（logicName）だけが違う、作り物のアプリ */
function app(logicName: string): MyApp {
  return { logicName, name: '元の名前', description: '元の説明' } as MyApp;
}

describe('knownApp: 知っているアプリ', () => {
  it('知っているアプリケーション ID は引ける', () => {
    expect(knownApp('L_Tims')).toMatchObject({ name: '勤怠 TiMS', icon: 'clock-person' });
  });

  it('知らない・ない ID は引かない', () => {
    expect(knownApp('L_Unknown')).toBeUndefined();
    expect(knownApp(undefined)).toBeUndefined();
  });

  it('object の継承のもの（constructor・toString・__proto__）は、知っているアプリにしない', () => {
    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      expect(knownApp(id)).toBeUndefined();
      expect(displayName(app(id))).toEqual({ name: '元の名前', subtitle: '元の説明' });
      expect(appOrder(app(id))).toBe(99);
    }
  });
});

describe('マイアプリの枠（システムごとに分ける）', () => {
  it('会議室予約は CoCoToru、金券は L-Connec+、ほか（知らないアプリも）は EZCraft', () => {
    expect(systemOf(app('CoCoToru'))).toBe('CoCoToru');
    expect(systemOf(app('LConnecPlus'))).toBe('L-Connec+');
    expect(systemOf(app('L_Tims'))).toBe('EZCraft');
    expect(systemOf(app('L_Unknown'))).toBe('EZCraft');
    for (const id of ['constructor', 'toString', '__proto__']) expect(systemOf(app(id))).toBe('EZCraft');
  });

  it('EZCraft・CoCoToru・L-Connec+ の枠の順。枠の中は渡した順のまま。アプリのない枠は出さない', () => {
    const list = withExtraApps([app('L_Tims'), app('L_Payslip')]);
    expect(appsBySystem(list).map((g) => [g.system, g.apps.map((a) => a.logicName)])).toEqual([
      ['EZCraft', ['L_Tims', 'L_Payslip']],
      ['CoCoToru', ['CoCoToru']],
      // 金券は、開発中のビルド（試験も）だけ一覧に足す
      ['L-Connec+', ['LConnecPlus']],
    ]);
    expect(appsBySystem([app('L_Tims')]).map((g) => g.system)).toEqual(['EZCraft']);
    expect(appsBySystem([])).toEqual([]);
  });

  it('デモでも、会議室予約は CoCoToru の枠、金券は L-Connec+ の枠に出る', () => {
    expect(appsBySystem(DEMO_APPS).map((g) => [g.system, g.apps.length])).toEqual([
      ['EZCraft', DEMO_APPS.length - 2],
      ['CoCoToru', 1],
      ['L-Connec+', 1],
    ]);
  });
});
