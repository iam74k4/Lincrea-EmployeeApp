// 社員のかな（勤怠 TiMS の社員の表 TMS_Emp）。かなを持たないほかのシステムの社員の一覧（L-Connec+）を、かなで探し・かな順に
// 並べるため、社員番号で引く。読むのは、有効な社員の社員番号とかなだけ。
import { TIMS_APPLY } from '../screens';
import { getData } from '../session/client';
import { sql } from '../session/sql';
import { textOf } from '../values';
import type { ReadOptions } from './common';

/** 社員番号 → かな（かなのない人は入れない） */
export async function fetchEmployeeReadings(options: ReadOptions = {}): Promise<ReadonlyMap<string, string>> {
  const result = await getData(sql`select emp_no, emp_kana from TMS_Emp where is_valid = 1`, {
    screen: TIMS_APPLY,
    ...options,
    // 上限で切られても、かなで探せない人が出るだけ
    allowPartial: true,
  });
  const readings = new Map<string, string>();
  for (const row of result.rows) {
    const empNo = textOf(row.emp_no);
    const kana = textOf(row.emp_kana);
    if (empNo && kana) readings.set(empNo, kana);
  }
  return readings;
}
