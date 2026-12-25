// 審査用のデモ: チームの有休取得日数の見本（名前は作り物。デモの人は承認者でないので、ふだんは承認のタブから開けない）。
import type { TeamLeaveApply, TeamLeaveUse, TeamMember } from '../models/attendance';

export const DEMO_TEAM: TeamMember[] = ['見本 一郎', '見本 二郎', '見本 三郎'].map((name, i) => ({ empNo: `demo-member${i + 1}`, name, lastApprovedMonth: null, useStartDate: null }));

/** 二郎は 2 日、三郎は 1 日と 3 時間（年度の初めの平日） */
export function demoTeamLeave(year: number): { uses: TeamLeaveUse[]; applies: TeamLeaveApply[] } {
  const apply = (n: number, kind: string, day: string, minutes = 0): TeamLeaveApply => ({ empNo: DEMO_TEAM[n - 1].empNo, from: `${year}-${day}`, to: null, kind, minutes });
  return { uses: [], applies: [apply(2, '有休', '04-02'), apply(2, '有休', '04-03'), apply(3, '有休', '04-02'), apply(3, '有休（時間単位）', '04-03', 180)] };
}
