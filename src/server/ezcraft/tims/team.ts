// チームの有休取得日数のための読み取り: 自分が承認者（第1・第2）になっているメンバーと、その人たちが有休を取った行。
// 読むのは有休の日と時間だけ（残り・付与・理由は読まない）。数えるのは src/approval/teamLeave.ts。
import type { TeamLeaveApply, TeamLeaveUse, TeamMember } from '../../../models/attendance';
import { TIMS_ATTENDANCE } from '../screens';
import { getData } from '../session/client';
import { sql } from '../session/sql';
import { calendarDateOf, countOf, textOf } from '../values';
import { slash, type ReadOptions } from './common';

const screen = TIMS_ATTENDANCE;

/** 一度に読む人数（1 回の返事が、サーバーの件数の上限に届かないように分ける） */
const EMPS_PER_READ = 20;

/** 今日の所属で、me が承認者になっているメンバー（管理者も、自分が承認者の人だけ。退職した人は除く） */
export async function fetchTeam(me: string, today: string, options: ReadOptions = {}): Promise<TeamMember[]> {
  const day = slash(today);
  const { rows } = await getData(
    sql`select e.emp_no, e.emp_nm, e.use_start_dt, t2.retire_dt,
      (select max(m.work_ym) from t_attd_mon m where m.emp_no = e.emp_no and m.apply_status = '承認済') as last_ym
      from TMS_Emp e left join emp t2 on e.emp_no = t2.emp_cd where e.is_valid = 1 and e.emp_no <> ${me} and (
        (e.switch_dt <= ${day} and (e.auth_id_1st2 = ${me} or e.auth_id_2nd2 = ${me}))
        or ((e.switch_dt is null or e.switch_dt > ${day}) and (e.auth_id_1st1 = ${me} or e.auth_id_2nd1 = ${me}))
      ) order by e.emp_no`,
    { screen, ...options },
  );
  return rows.flatMap((r) => {
    const empNo = textOf(r.emp_no);
    const retired = calendarDateOf(r.retire_dt);
    if (!empNo || (retired !== null && retired < today)) return [];
    const last = textOf(r.last_ym);
    return [
      {
        empNo,
        name: textOf(r.emp_nm),
        lastApprovedMonth: /^\d{6}$/.test(last) ? `${last.slice(0, 4)}-${last.slice(4)}` : null,
        useStartDate: calendarDateOf(r.use_start_dt),
      },
    ];
  });
}

/** from〜to に有休を取った勤務表の行と、from〜to にかかる承認済の有休の申請（時間単位も。条件は休暇の残りを数える fetchLeaveInputs と同じ） */
export async function fetchTeamLeave(
  empNos: readonly string[],
  from: string,
  to: string,
  options: ReadOptions = {},
): Promise<{ uses: TeamLeaveUse[]; applies: TeamLeaveApply[] }> {
  const groups: string[][] = [];
  for (let i = 0; i < empNos.length; i += EMPS_PER_READ) groups.push(empNos.slice(i, i + EMPS_PER_READ));
  const read = await Promise.all(
    groups.map((group) =>
      Promise.all([
        getData(
          sql`select emp_no, work_dt, leave_tp1 as leave_tp, (leave_tm_to1 - leave_tm_from1) as use_tm from t_attendance
            where work_dt between ${slash(from)} and ${slash(to)} and emp_no in (${group}) and leave_tp1 like '有休%'
            union all select emp_no, work_dt, leave_tp2 as leave_tp, (leave_tm_to2 - leave_tm_from2) as use_tm from t_attendance
            where work_dt between ${slash(from)} and ${slash(to)} and emp_no in (${group}) and leave_tp2 like '有休%'`,
          { screen, ...options },
        ),
        getData(
          sql`select emp_no, apply_tp, dt_from, dt_to, tm_from, tm_to from t_work_apply where emp_no in (${group})
            and (dt_from <= ${slash(to)} and (CASE WHEN dt_to IS NULL THEN dt_from ELSE dt_to END) >= ${slash(from)})
            and apply_tp like '有休%' and apply_status = '承認済'`,
          { screen, ...options },
        ),
      ]),
    ),
  );
  return {
    uses: read.flatMap(([uses]) =>
      uses.rows.flatMap((r) => {
        const date = calendarDateOf(r.work_dt);
        return date ? [{ empNo: textOf(r.emp_no), date, kind: textOf(r.leave_tp), minutes: countOf(r.use_tm) }] : [];
      }),
    ),
    applies: read.flatMap(([, applies]) =>
      applies.rows.flatMap((r) => {
        const first = calendarDateOf(r.dt_from);
        return first ? [{ empNo: textOf(r.emp_no), from: first, to: calendarDateOf(r.dt_to), kind: textOf(r.apply_tp), minutes: countOf(r.tm_to) - countOf(r.tm_from) }] : [];
      }),
    ),
  };
}
