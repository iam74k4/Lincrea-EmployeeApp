// 月の見出しと、前の月・次の月（勤務表・工数）。status を渡すと、勤務表の申請の状態を横に出す。年度の切り替え（有休取得日数）も同じ形にする
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { shiftMonth } from '../../attendance/timsRules';
import { Badge } from '../../components/ui/kit';
import { useColors } from '../../core/theme';
import { statusTone } from './ApplyList';

/** 月の見出しと、前の月・次の月。読み終えたら、勤務表の申請の状態を横に出す */
export function MonthBar({ month, setMonth, status }: { month: string; setMonth: (m: string) => void; status?: string | null }) {
  return <PeriodBar title={`${month.slice(0, 4)}年${Number(month.slice(5))}月`} unit="月" onPrev={() => setMonth(shiftMonth(month, -1))} onNext={() => setMonth(shiftMonth(month, 1))} status={status} />;
}

/** 期間の見出しと、前・次（unit は読み上げの「前の月」の「月」）。detail は見出しの下に小さく。onPrev・onNext がなければ、薄くして押せなくする */
export function PeriodBar({ title, detail, unit, onPrev, onNext, status }: { title: string; detail?: string; unit: string; onPrev?: () => void; onNext?: () => void; status?: string | null }) {
  const c = useColors();
  return (
    <View style={styles.monthBar}>
      <Arrow text="‹" label={`前の${unit}`} onPress={onPrev} />
      <View accessible accessibilityRole="header" accessibilityLabel={[title, detail, status].filter(Boolean).join('、')} style={styles.titles}>
        <View style={styles.monthTitleBox}>
          <Text style={[styles.monthTitle, { color: c.text }]}>{title}</Text>
          {status ? <Badge text={status} tone={statusTone(status)} /> : null}
        </View>
        {detail ? <Text style={[styles.detail, { color: c.textSecondary }]}>{detail}</Text> : null}
      </View>
      <Arrow text="›" label={`次の${unit}`} onPress={onNext} />
    </View>
  );
}

function Arrow({ text, label, onPress }: { text: string; label: string; onPress?: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      hitSlop={10}
      style={[styles.monthArrow, !onPress && styles.off]}
    >
      <Text style={[styles.arrow, { color: c.accent }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthArrow: { paddingHorizontal: 16, paddingVertical: 4 },
  off: { opacity: 0.3 },
  arrow: { fontSize: 30, fontWeight: '300' },
  titles: { alignItems: 'center', gap: 2 },
  monthTitleBox: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  monthTitle: { fontSize: 20, fontWeight: '700' },
  detail: { fontSize: 13 },
});
