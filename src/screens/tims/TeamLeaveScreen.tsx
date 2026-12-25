// チームの有休取得日数: 自分が承認者（第1・第2）になっているメンバーが、その年度に取った有休の日数（見るだけ）。取得の少ない順。
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { loadTeamLeave } from '../../approval/approvalSource';
import { extraHours, leavePeriod } from '../../approval/teamLeave';
import { leaveAmount } from '../../attendance/timsRules';
import { Empty, Loaded, Row, Screen, Section } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { fiscalYearOf, slash } from '../../core/calendar';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import { loadTimsMe } from '../../employee/employeeSource';
import type { MemberLeave } from '../../models/attendance';
import { useSignedInSession } from '../../session/SessionContext';
import { PeriodBar } from './MonthBar';

export function TeamLeaveScreen() {
  const c = useColors();
  const session = useSignedInSession();
  const today = todayString();
  const thisYear = fiscalYearOf(today);
  // 見られるのは、今年度と前の年度
  const [year, setYear] = useState(thisYear);
  const state = useServerData(
    async (signal) => loadTeamLeave(session, await loadTimsMe(session, today, { signal }), year, today, { signal }),
    [session, today, year],
  );
  useReloadOnFocus(state.reloadIfStale);
  const period = leavePeriod(year, today);
  return (
    <Screen refreshing={state.refreshing} onRefresh={state.refresh}>
      <PeriodBar
        title={`${year}年度`}
        detail={`${slash(period.from)}〜${slash(period.to)}`}
        unit="年度"
        onPrev={year >= thisYear ? () => setYear(year - 1) : undefined}
        onNext={year < thisYear ? () => setYear(year + 1) : undefined}
      />
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {(members) =>
          members.length === 0 ? (
            <Empty text="対象のメンバーはいません" />
          ) : (
            <Section title="メンバー（取得の少ない順）" trailing={<Text style={[styles.count, { color: c.textSecondary }]}>{`${members.length}名`}</Text>}>
              {members.map((m, i) => (
                <Row key={m.empNo} first={i === 0} label={m.name} spoken={`${m.name}、${leaveAmount(m.days, m.minutes)}`} trailing={<Taken member={m} />} />
              ))}
            </Section>
          )
        }
      </Loaded>
    </Screen>
  );
}

/** 取得日数。時間単位で取った分は、下に小さく */
function Taken({ member }: { member: MemberLeave }) {
  const c = useColors();
  const hours = extraHours(member.minutes);
  return (
    <View style={styles.taken}>
      <Text style={[styles.days, { color: c.text }]}>{`${member.days}日`}</Text>
      {hours ? <Text style={[styles.hours, { color: c.textSecondary }]}>{hours}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  count: { fontSize: 13 },
  taken: { alignItems: 'flex-end' },
  days: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hours: { fontSize: 13, fontVariant: ['tabular-nums'] },
});
