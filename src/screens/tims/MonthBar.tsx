// 月の見出しと、前の月・次の月（勤務表・工数・コピー元の日）。status を渡すと、勤務表の申請の状態を横に出す。max を渡すと、その月より先へは送れない
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { shiftMonth } from '../../attendance/timsRules';
import { Badge } from '../../components/ui/kit';
import { useColors } from '../../core/theme';
import { statusTone } from './ApplyList';

/** 月の見出しと、前の月・次の月。読み終えたら、勤務表の申請の状態を横に出す */
export function MonthBar({ month, setMonth, status, max }: { month: string; setMonth: (m: string) => void; status?: string | null; max?: string }) {
  const c = useColors();
  const atEnd = max !== undefined && month >= max;
  return (
    <View style={styles.monthBar}>
      <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityRole="button" accessibilityLabel="前の月" hitSlop={10} style={styles.monthArrow}>
        <Text style={[styles.arrow, { color: c.accent }]}>‹</Text>
      </Pressable>
      <View style={styles.monthTitleBox} accessible accessibilityRole="header" accessibilityLabel={`${month.slice(0, 4)}年${Number(month.slice(5))}月${status ? `、${status}` : ''}`}>
        <Text style={[styles.monthTitle, { color: c.text }]}>{`${month.slice(0, 4)}年${Number(month.slice(5))}月`}</Text>
        {status ? <Badge text={status} tone={statusTone(status)} /> : null}
      </View>
      <Pressable
        onPress={() => setMonth(shiftMonth(month, 1))}
        disabled={atEnd}
        accessibilityRole="button"
        accessibilityLabel="次の月"
        accessibilityState={{ disabled: atEnd }}
        hitSlop={10}
        style={styles.monthArrow}
      >
        <Text style={[styles.arrow, { color: atEnd ? c.separator : c.accent }]}>›</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthArrow: { paddingHorizontal: 16, paddingVertical: 4 },
  arrow: { fontSize: 30, fontWeight: '300' },
  monthTitleBox: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  monthTitle: { fontSize: 20, fontWeight: '700' },
});
