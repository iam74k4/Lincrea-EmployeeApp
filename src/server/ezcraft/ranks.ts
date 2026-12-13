// 社員の等級（給与の等級の表 TM_RANK と、だれがいつからどの等級かの表 TM_RANK_EMP_R。給与明細のページの getPostRankDept が、
// 本人の分を読む表）。金券の精算申請で、被配分者の配分金額を等級で振り分けるために、本人と選んだ被配分者の分だけを読む。
// ほかの人の等級を読むのは、所有者が人事総務の了承を得たこの用途に限る（2026-12-14）。ほかの用途では読まない。
import type { VoucherRank } from '../../models/vouchers';
import { PAYSLIP_MAIN } from './screens';
import { getData } from './session/client';
import { sql } from './session/sql';
import type { ReadOptions } from './tims/common';
import { countOf, textOf } from './values';

/**
 * 等級の段（TM_RANK の c_rank_cd。段の頭の等級は自分の rank_cd）→ 下から数えた段。
 * 同じ段に別の名前の等級がある（1010 の段: AW・YOU・TW、1020 の段: OD・GUT・AP …）。2010 の段（SCR）は、ほかと並べられないので入れない
 */
const TIERS: Readonly<Record<number, number>> = { 1010: 1, 1020: 2, 1030: 3, 1040: 4, 1050: 5, 1060: 6, 1070: 7 };

/** その日の等級（社員番号 → 等級）。等級のない人（名前の空の等級）は入れない */
export async function fetchEmployeeRanks(empNos: readonly string[], date: string, options: ReadOptions = {}): Promise<ReadonlyMap<string, VoucherRank>> {
  const ranks = new Map<string, VoucherRank>();
  if (empNos.length === 0) return ranks;
  const day = date.replace(/-/g, '/');
  const { rows } = await getData(
    sql`select rr.emp_cd, r.rank_cd, r.c_rank_cd, r.rank_name, rr.rank_lv from TM_RANK r, TM_RANK_EMP_R rr
      where rr.emp_cd in (${empNos}) and rr.rank_cd = r.rank_cd and rr.from_date <= ${day} and rr.to_date >= ${day}`,
    { screen: PAYSLIP_MAIN, ...options },
  );
  for (const row of rows) {
    const empNo = textOf(row.emp_cd);
    const name = textOf(row.rank_name);
    if (!empNo || !name) continue;
    const level = countOf(row.rank_lv);
    const group = countOf(row.c_rank_cd) || countOf(row.rank_cd);
    // 明細と同じく、号が 0 なら名前だけ
    ranks.set(empNo, { label: level > 0 ? `${name}${level}` : name, tier: TIERS[group] ?? null, level });
  }
  return ranks;
}
