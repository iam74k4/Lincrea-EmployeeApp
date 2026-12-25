// チームの有休取得日数の数え方（年度ごと。取った分だけで、これからの予定は入れない）。
// 休暇の残り（attendance/timsRules.ts の leaveTally）と同じく、承認済の勤務表の月までは勤務表、そのあとは申請で数える。
// 違うのは、今日までの分だけを数えることと、申請は承認済だけにすること。
import { addDays, monthEnd, shiftMonth } from '../core/calendar';
import type { MemberLeave, TeamLeaveApply, TeamLeaveUse, TeamMember } from '../models/attendance';

/** 数える期間（4/1〜3/31。今年度は今日まで） */
export function leavePeriod(year: number, today: string): { from: string; to: string } {
  const end = `${year + 1}-03-31`;
  return { from: `${year}-04-01`, to: today < end ? today : end };
}

/** 勤務表で数える最後の日（承認済の最後の月の末日。まだなければ、使い始めた月の前の月の末日。どちらもなければ ''） */
function settledUntil(m: TeamMember): string {
  const month = m.lastApprovedMonth ?? (m.useStartDate ? shiftMonth(m.useStartDate.slice(0, 7), -1) : null);
  return month ? monthEnd(month) : '';
}

/** メンバーごとの取得日数と、時間単位で取った合計（分）。取得の少ない順（同じなら社員番号の順） */
export function takenLeave(
  members: readonly TeamMember[],
  uses: readonly TeamLeaveUse[],
  applies: readonly TeamLeaveApply[],
  period: { from: string; to: string },
): MemberLeave[] {
  const rows = new Map(members.map((m) => [m.empNo, { empNo: m.empNo, name: m.name, days: 0, minutes: 0, settled: settledUntil(m) }]));
  const take = (row: MemberLeave, kind: string, minutes: number) => {
    if (kind.includes('時間単位')) row.minutes += minutes;
    else row.days += 1;
  };
  for (const u of uses) {
    const row = rows.get(u.empNo);
    if (row && u.date >= period.from && u.date <= period.to && u.date <= row.settled) take(row, u.kind, u.minutes);
  }
  for (const a of applies) {
    const row = rows.get(a.empNo);
    if (!row) continue;
    // 有休は休日を含めて申請できないので、期間の日をそのまま数える
    const last = a.to ?? a.from;
    for (let d = a.from; d <= last && d <= period.to; d = addDays(d, 1)) {
      if (d >= period.from && d > row.settled) take(row, a.kind, a.minutes);
    }
  }
  return [...rows.values()]
    .map(({ empNo, name, days, minutes }) => ({ empNo, name, days, minutes }))
    .sort((a, b) => a.days - b.days || a.minutes - b.minutes || (a.empNo < b.empNo ? -1 : 1));
}

/** 時間単位で取った分の字（「＋3時間」。なければ ''） */
export function extraHours(minutes: number): string {
  if (minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `＋${h ? `${h}時間` : ''}${rest ? `${rest}分` : ''}`;
}
