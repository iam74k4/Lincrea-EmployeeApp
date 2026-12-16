// 勤怠実績登録の「別の日からコピー」のシート。
// 上に、前回の登録の日（この日より前の 3 か月で働いた最後の日）を大きく出す: 出勤〜退勤・休憩・工数と「コピー」のボタン。
// 下の「ほかの日」は、月ごとに、コピーできる日（出勤・退勤か工数を登録した日）を新しい日から 1 行ずつ（日付・出勤〜退勤と、プロジェクトごとの時間）。
// 行を押すとその日をコピーする。何が登録されているかを見て選べるように、カレンダーではなく一覧にする。
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { loadCopySourceDay, loadCopySources } from '../../attendance/timsSource';
import { hhmm, hm, projectTotalsOf, shiftMonth, type CopySourceDay } from '../../attendance/timsRules';
import { Button, Empty, Loaded, Section } from '../../components/ui/kit';
import { Sheet } from '../../components/ui/pickers';
import { useServerData } from '../../components/ui/useServerData';
import { dateLabel } from '../../core/calendar';
import { useColors } from '../../core/theme';
import { Icon } from '../../platform/icons';
import { useSignedInSession } from '../../session/SessionContext';

type Props = {
  /** 勤務表の人（自分か、部下の日を直す上司のときはその人） */
  empNo: string;
  /** 写す先の日（一覧に出さない） */
  target: string;
  /** 前回の登録の日（なければ null） */
  latest: string | null;
  today: string;
  onPick: (date: string) => void;
};

export function CopySourceSheet({ visible, onClose, onClosed, ...props }: Props & { visible: boolean; onClose: () => void; onClosed?: () => void }) {
  return (
    <Sheet visible={visible} title="別の日からコピー" onClose={onClose} onClosed={onClosed}>
      {/* シートを開くたびに読む（閉じているあいだは中身がない） */}
      <CopySourceBody {...props} />
    </Sheet>
  );
}

const timeOf = (day: CopySourceDay) => (day.end ? `${hhmm(day.start)}–${hhmm(day.end)}` : '');
const lineText = (l: CopySourceDay['lines'][number]) => [l.projectName, l.contentName].filter(Boolean).join('・');

function CopySourceBody({ empNo, target, latest, today, onPick }: Props) {
  const session = useSignedInSession();
  const c = useColors();
  // 今日の月より先は、コピーできる日がない
  const last = today.slice(0, 7);
  const [month, setMonth] = useState(() => {
    const first = (latest ?? target).slice(0, 7);
    return first > last ? last : first;
  });
  // 前回の登録の日は、月を替えても上に出したまま（読み直さない）
  const top = useServerData(async (signal) => ({ day: latest ? await loadCopySourceDay(session, empNo, latest, { signal }) : null }), [session, empNo, latest]);
  const list = useServerData((signal) => loadCopySources(session, empNo, month, target, today, { signal }), [session, empNo, month, target, today]);
  const atEnd = month >= last;
  const monthSwitch = (
    <View style={styles.monthSwitch}>
      <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityRole="button" accessibilityLabel="前の月" hitSlop={10} style={styles.monthArrow}>
        <Icon name="chevron-backward" size={15} weight="semibold" tintColor={c.accent} />
      </Pressable>
      <Text style={[styles.monthTitle, { color: c.text }]} accessibilityRole="header">{`${month.slice(0, 4)}年${Number(month.slice(5))}月`}</Text>
      <Pressable
        onPress={() => setMonth(shiftMonth(month, 1))}
        disabled={atEnd}
        accessibilityRole="button"
        accessibilityLabel="次の月"
        accessibilityState={{ disabled: atEnd }}
        hitSlop={10}
        style={styles.monthArrow}
      >
        <Icon name="chevron-forward" size={15} weight="semibold" tintColor={atEnd ? c.separator : c.accent} />
      </Pressable>
    </View>
  );
  const latestDay = top.data?.day ?? null;
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Text style={[styles.lead, { color: c.textSecondary }]}>{`勤務・休憩・工数を ${dateLabel(target).slice(5)} に入れます`}</Text>
      {latest ? (
        <Section title="前回の登録">
          <Loaded data={top.data} failure={top.failure} loading={top.loading} onRetry={top.reload}>
            {() => (latestDay ? <LatestDay day={latestDay} onPick={onPick} /> : <Empty text="コピーできる内容がありません" />)}
          </Loaded>
        </Section>
      ) : null}
      <Section title={latest ? 'ほかの日' : undefined} trailing={monthSwitch}>
        <Loaded data={list.data} failure={list.failure} loading={list.loading} onRetry={list.reload}>
          {(days) => {
            const others = days.filter((d) => d.date !== latest);
            if (others.length === 0) return <Empty text="コピーできる日がありません" />;
            return others.map((day, i) => <OtherDay key={day.date} day={day} first={i === 0} onPick={onPick} />);
          }}
        </Loaded>
      </Section>
    </ScrollView>
  );
}

/** 前回の登録の日: 日付と出勤〜退勤、休憩と工数を 1 行ずつ、「コピー」のボタン */
function LatestDay({ day, onPick }: { day: CopySourceDay; onPick: (date: string) => void }) {
  const c = useColors();
  const time = timeOf(day);
  const breaks = day.breaks.map((b) => `${hhmm(b.from)}–${hhmm(b.to)}`).join('、');
  const detail = [...(breaks ? [{ key: 'break', label: '休憩', value: breaks }] : []), ...day.lines.map((l, i) => ({ key: `l${i}`, label: lineText(l), value: hm(l.minutes) }))];
  return (
    <View style={styles.latest}>
      <View style={styles.latestHead} accessible accessibilityLabel={[dateLabel(day.date), time.replace('–', '〜')].filter(Boolean).join('、')}>
        <Text style={[styles.latestDate, { color: c.text }]}>{dateLabel(day.date).slice(5)}</Text>
        {time ? <Text style={[styles.latestTime, { color: c.text }]}>{time}</Text> : null}
      </View>
      <View style={styles.latestLines}>
        {detail.map((d) => (
          <View key={d.key} style={styles.detailLine} accessible accessibilityLabel={`${d.label}、${d.value.replace(/–/g, '〜')}`}>
            <Text style={[styles.detailLabel, { color: c.textSecondary }]}>{d.label}</Text>
            <Text style={[styles.detailValue, { color: c.textSecondary }]}>{d.value}</Text>
          </View>
        ))}
        {day.lines.length === 0 ? <Text style={[styles.detailLabel, { color: c.textSecondary }]}>工数なし</Text> : null}
      </View>
      <Button title="コピー" onPress={() => onPick(day.date)} />
    </View>
  );
}

/** ほかの日の 1 行: 日付と出勤〜退勤、下にプロジェクトごとの時間。押すとコピーする */
function OtherDay({ day, first, onPick }: { day: CopySourceDay; first: boolean; onPick: (date: string) => void }) {
  const c = useColors();
  const time = timeOf(day);
  const summary = projectTotalsOf(day.lines)
    .map((t) => [t.name, hm(t.minutes)].filter(Boolean).join(' '))
    .join('・');
  return (
    <Pressable
      onPress={() => onPick(day.date)}
      accessibilityRole="button"
      accessibilityLabel={[dateLabel(day.date), time.replace('–', '〜'), summary || '工数なし', 'コピー'].filter(Boolean).join('、')}
      style={({ pressed }) => [styles.other, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
    >
      <View style={styles.otherText}>
        <View style={styles.otherHead}>
          <Text style={[styles.otherDate, { color: c.text }]}>{dateLabel(day.date).slice(5)}</Text>
          {time ? <Text style={[styles.otherTime, { color: c.textSecondary }]}>{time}</Text> : null}
        </View>
        <Text style={[styles.otherSummary, { color: c.textSecondary }]} numberOfLines={1}>
          {summary || '工数なし'}
        </Text>
      </View>
      <View style={[styles.copyChip, { backgroundColor: c.chip }]}>
        <Text style={[styles.copyChipText, { color: c.accent }]}>コピー</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 22, paddingBottom: 40 },
  lead: { fontSize: 15, lineHeight: 21, marginHorizontal: 8 },
  monthSwitch: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  monthArrow: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  monthTitle: { fontSize: 15, fontWeight: '600' },
  latest: { padding: 18, gap: 12 },
  latestHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  latestDate: { fontSize: 22, fontWeight: '700' },
  latestTime: { fontSize: 17, marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  latestLines: { gap: 4 },
  detailLine: { flexDirection: 'row', gap: 12 },
  detailLabel: { flex: 1, fontSize: 14, lineHeight: 20 },
  detailValue: { fontSize: 14, lineHeight: 20, fontVariant: ['tabular-nums'] },
  other: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingLeft: 16, paddingRight: 12, minHeight: 56 },
  otherText: { flex: 1, gap: 3 },
  otherHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  otherDate: { fontSize: 16, fontWeight: '600' },
  otherTime: { fontSize: 14, fontVariant: ['tabular-nums'] },
  otherSummary: { fontSize: 13, lineHeight: 18 },
  copyChip: { height: 32, borderRadius: 16, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  copyChipText: { fontSize: 14, fontWeight: '600' },
});
