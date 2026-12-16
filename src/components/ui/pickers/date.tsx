// 日付を選ぶ: 日付の欄（1 日・いくつも）と、月のカレンダー。日付は 'YYYY-MM-DD' の文字でやりとりする（空は ''）。
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../platform/icons';
import { dateLabel, WEEKDAYS } from '../../../core/calendar';
import { todayString } from '../../../core/clock';
import { useColors } from '../../../core/theme';
import { PickerRow } from './rows';
import { Sheet } from './sheet';
import { common } from './styles';

function iso(y: number, m0: number, d: number): string {
  const dt = new Date(y, m0, d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** 日付の欄。押すと月のカレンダーが開く */
export function DateField({
  label,
  value,
  onChange,
  first,
  min,
  max,
  allowClear,
  disabled,
  isClosed,
}: {
  label: string;
  value: string;
  onChange: (date: string) => void;
  first?: boolean;
  min?: string;
  max?: string;
  allowClear?: boolean;
  disabled?: boolean;
  /** 選べない日（土日・祝日 など） */
  isClosed?: (date: string) => boolean;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PickerRow label={label} value={dateLabel(value)} placeholder="選択" onPress={() => setOpen(true)} first={first} disabled={disabled} />
      <Sheet compact visible={open} title={label} onClose={() => setOpen(false)}>
        <Calendar
          value={value}
          min={min}
          max={max}
          isClosed={isClosed}
          onPick={(d) => {
            onChange(d);
            setOpen(false);
          }}
        />
        {allowClear && value ? (
          <Pressable
            onPress={() => {
              onChange('');
              setOpen(false);
            }}
            accessibilityRole="button"
            style={common.clear}
          >
            <Text style={[common.clearText, { color: c.danger }]}>日付を消す</Text>
          </Pressable>
        ) : null}
      </Sheet>
    </>
  );
}

/**
 * 日をいくつも選ぶ欄（飛び飛びの日の有給など）。押すとカレンダーが開き、日を押すたびに選ぶ・外すを切り替える（「完了」で閉じる）。
 * 欄には選んだ日数を出す。values は日の順に並べて返す
 */
export function MultiDateField({ label, values, onChange, first, min }: { label: string; values: readonly string[]; onChange: (dates: string[]) => void; first?: boolean; min?: string }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const toggle = (d: string) => onChange(values.includes(d) ? values.filter((x) => x !== d) : [...values, d].sort());
  return (
    <>
      <PickerRow label={label} value={values.length > 0 ? `${values.length}日` : ''} placeholder="選択" onPress={() => setOpen(true)} first={first} />
      <Sheet compact visible={open} title={label} onClose={() => setOpen(false)}>
        <Calendar value={values[0] ?? ''} selected={values} min={min} onPick={toggle} />
        <Pressable onPress={() => setOpen(false)} accessibilityRole="button" style={common.clear}>
          <Text style={[common.clearText, { color: c.accent }]}>完了</Text>
        </Pressable>
      </Sheet>
    </>
  );
}

/**
 * 月のカレンダー（前の月・次の月へ送れる）。selected を渡すと、value ではなくその日々に印を付ける（いくつも選ぶとき）。
 * min・max の外と isClosed の日は選べない
 */
export function Calendar({
  value,
  onPick,
  min,
  max,
  selected: picked,
  isClosed,
}: {
  value: string;
  onPick: (date: string) => void;
  min?: string;
  max?: string;
  selected?: readonly string[];
  isClosed?: (date: string) => boolean;
}) {
  const c = useColors();
  // 今日は、端末の時間帯によらず日本の暦の日
  const today = todayString();
  const start = value || today;
  const [year, setYear] = useState(Number(start.slice(0, 4)));
  const [month0, setMonth0] = useState(Number(start.slice(5, 7)) - 1);
  const cells = useMemo(() => {
    const first = new Date(year, month0, 1).getDay();
    const days = new Date(year, month0 + 1, 0).getDate();
    const list: (string | null)[] = Array.from({ length: first }, () => null);
    for (let d = 1; d <= days; d++) list.push(iso(year, month0, d));
    while (list.length % 7) list.push(null);
    return list;
  }, [year, month0]);
  const move = (delta: number) => {
    const d = new Date(year, month0 + delta, 1);
    setYear(d.getFullYear());
    setMonth0(d.getMonth());
  };
  return (
    <View style={styles.calendar}>
      <View style={styles.calHead}>
        <Pressable onPress={() => move(-1)} accessibilityRole="button" accessibilityLabel="前の月" hitSlop={12}>
          <Icon name="back" size={18} weight="semibold" tintColor={c.accent} />
        </Pressable>
        <Text style={[styles.calTitle, { color: c.text }]}>{`${year}年${month0 + 1}月`}</Text>
        <Pressable onPress={() => move(1)} accessibilityRole="button" accessibilityLabel="次の月" hitSlop={12}>
          <Icon name="chevron-forward" size={18} weight="semibold" tintColor={c.accent} />
        </Pressable>
      </View>
      <View style={styles.week}>
        {WEEKDAYS.map((w, i) => (
          <Text key={w} style={[styles.weekDay, { color: i === 0 ? c.danger : i === 6 ? c.accent : c.textSecondary }]}>
            {w}
          </Text>
        ))}
      </View>
      {/* 7 日ずつの行に分ける（幅の % で折り返すと、Android は丸めで 7 つめが次の行へ落ちる） */}
      <View style={styles.grid}>
        {Array.from({ length: Math.ceil(cells.length / 7) }, (_, r) => (
          <View key={r} style={styles.gridRow}>
            {cells.slice(r * 7, r * 7 + 7).map((d, j) => {
              const i = r * 7 + j;
              if (!d) return <View key={`e${i}`} style={styles.cell} />;
              const out = (min && d < min) || (max && d > max) || isClosed?.(d);
              const selected = picked ? picked.includes(d) : d === value;
              return (
                <Pressable
                  key={d}
                  onPress={() => onPick(d)}
                  disabled={Boolean(out)}
                  accessibilityRole="button"
                  accessibilityLabel={dateLabel(d)}
                  accessibilityState={{ selected, disabled: Boolean(out) }}
                  style={styles.cell}
                >
                  <View style={[styles.day, selected && { backgroundColor: c.accent }, !selected && d === today && { borderWidth: 1, borderColor: c.accent }]}>
                    <Text style={[styles.dayText, { color: selected ? c.onAccent : out ? c.separator : i % 7 === 0 ? c.danger : i % 7 === 6 ? c.accent : c.text }]}>{Number(d.slice(8))}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  calendar: { paddingHorizontal: 12 },
  calHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8 },
  calTitle: { fontSize: 18, fontWeight: '600' },
  week: { flexDirection: 'row', marginTop: 8 },
  weekDay: { flex: 1, textAlign: 'center', fontSize: 13, fontWeight: '600' },
  grid: { marginTop: 4 },
  gridRow: { flexDirection: 'row' },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dayText: { fontSize: 17 },
});
