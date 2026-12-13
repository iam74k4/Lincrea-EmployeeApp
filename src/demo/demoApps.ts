// 審査用のデモで見せるマイアプリ（本物と同じアプリケーション ID。名前とアイコンは src/myApps/knownApps.ts）。
import type { MyApp } from '../models/myApp';
import { VOUCHERS_LISTED } from '../myApps/extraApps';

const icon = { name: 'desktop', color: '#FFFFFF', background: '#1C6EF2' };
const app = (logicName: string, formName: string, name: string, description: string): MyApp => ({
  id: `demo-${logicName}`,
  name,
  logicName,
  formName,
  description,
  icon,
  isAvailable: true,
  isDeveloping: false,
  releasedAt: null,
  releaseId: '',
  releaseNotes: '',
});

export const DEMO_APPS: MyApp[] = [
  app('L_Tims', 'frmLTiMSTop', '£-TiMS 勤怠管理', '勤務表・各種申請'),
  app('CoCoToru', '', '会議室予約', 'CoCoToru の会議室予約'),
  app('L_Payslip', 'LP_main', '給与・賞与明細', '給与・賞与明細の照会'),
  app('L_HealthCare', 'frmHealthTop', '健康診断', '健康診断の予約と結果'),
  app('L_Payslip_Juminzei', 'LPJZ_Main', '住民税特別徴収税額通知書', '住民税の通知書'),
  app('L_ITEE', 'frmIteeSearch', '情報処理試験資格取得者検索', '情報処理技術者試験の資格取得者を探す'),
  app('YIF_walk_the_talk', 'mainMenu_id_2026Walk', 'Walk the Talk', '歩数の登録とポイント'),
  // 金券は、マイアプリと同じく開発中のビルドだけ（src/myApps/extraApps.ts の VOUCHERS_LISTED）
  ...(VOUCHERS_LISTED ? [app('LConnecPlus', '', '金券', 'L-Connec+ の金券')] : []),
];
