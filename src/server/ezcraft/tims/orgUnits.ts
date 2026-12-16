// 組織の単位（本部・ブロック・チーム）と、それぞれに属する人。金券の被配分者を、組織ごとにまとめて選ぶのに使う。
// 勤怠申請のページ（LTimsDAO.dept・emp）と同じ表を読む: 組織の木（TMS_Dept。切り替えの前と後の 2 本）と、社員ごとの所属（TMS_Emp）。
// その日の木と所属の決め方は、勤怠の承認者を選ぶとき（src/attendance/approverRules.ts）と同じ。
// 木の段（lvl）は 1 会社・2 部門・3 本部・4 ブロック・5 チーム・6 チームの下（2026-12-14 に、木の段ごとの数と所有者の所属の道筋で確かめた）。
import type { VoucherUnit } from '../../../models/vouchers';
import { TIMS_APPLY } from '../screens';
import { getData } from '../session/client';
import { sql } from '../session/sql';
import { calendarDateOf, countOf, deptSideOf, textOf } from '../values';
import type { ReadOptions } from './common';

/** 木の段 → 単位の種類（ほかの段は、まとめて選ぶ単位にしない） */
const KINDS: Readonly<Record<number, VoucherUnit['kind']>> = { 3: '本部', 4: 'ブロック', 5: 'チーム' };

type Node = { id: string; parentId: string; level: number; name: string };

/** date（YYYY-MM-DD）の日の組織の単位（木の並び）。属する人のいない単位は入れない */
export async function fetchOrgUnits(date: string, options: ReadOptions = {}): Promise<VoucherUnit[]> {
  const screen = TIMS_APPLY;
  const [sw, depts, emps] = await Promise.all([
    getData(sql`SELECT switch_dt FROM TMS_DeptSwitch WHERE id = 1`, { screen, ...options }),
    getData(sql`SELECT dept_id, parent_id, lvl, dept_nm, before_after FROM TMS_Dept WHERE is_valid = 1 ORDER BY sort_order`, { screen, ...options }),
    // 全員でないと「全員」にならないので、上限で切られたら読めなかったことにする（allowPartial にしない）
    getData(sql`select emp_no, switch_dt, dept_id1, dept_id2 from TMS_Emp where is_valid = 1`, { screen, ...options }),
  ]);
  // 切替日が空なら切替後（src/employee/assignment.ts と同じ）
  const switchDate = calendarDateOf(sw.rows[0]?.switch_dt);
  const side = switchDate !== null && date < switchDate ? 0 : 1;
  const tree = new Map<string, Node>();
  for (const r of depts.rows) {
    if (deptSideOf(r.before_after) !== side) continue;
    const id = textOf(r.dept_id);
    if (id) tree.set(id, { id, parentId: textOf(r.parent_id), level: countOf(r.lvl), name: textOf(r.dept_nm) });
  }
  const members = new Map<string, string[]>();
  for (const e of emps.rows) {
    const empNo = textOf(e.emp_no);
    const own = calendarDateOf(e.switch_dt);
    const deptId = textOf(own === null || date >= own ? e.dept_id2 : e.dept_id1);
    // 自分の組織から上へたどり、本部・ブロック・チームの段の組織に入れる
    const seen = new Set<string>();
    for (let node = tree.get(deptId); node && !seen.has(node.id); node = tree.get(node.parentId)) {
      seen.add(node.id);
      if (KINDS[node.level] && empNo) members.set(node.id, [...(members.get(node.id) ?? []), empNo]);
    }
  }
  return [...tree.values()].flatMap((node): VoucherUnit[] => {
    const kind = KINDS[node.level];
    const memberIds = members.get(node.id) ?? [];
    return kind && node.name && memberIds.length > 0 ? [{ id: node.id, name: node.name, kind, memberIds }] : [];
  });
}
