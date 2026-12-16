// 工数（勤怠 TiMS の下のタブ）: 月の工数を、プロジェクトごと（合計の多い順、作業内訳ごとの時間）と、日ごと（新しい日から）で見る。
// 月は勤務表のタブと同じ月（呼ぶ側が持つ）。工数の合計が勤務時間の合計と合っているかを上に出し、日ごとでは合わない日に勤務時間を添える。
// 日ごとの行を押すと、その日の勤怠実績登録を開く。見方は、この端末に覚える（src/attendance/kosuView.ts）。
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { dayLines, monthTotals, projectTotals, type ProjectTotal } from '../../attendance/kosuRules';
import { loadKosuView, saveKosuView, type KosuView } from '../../attendance/kosuView';
import { hm } from '../../attendance/timsRules';
import { loadMonthWork } from '../../attendance/timsSource';
import { Empty, Loaded, Screen, Section, Segmented } from '../../components/ui/kit';
import { dateLabel } from '../../core/calendar';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { useColors, type Colors } from '../../core/theme';
import type { MonthWork } from '../../models/attendance';
import { Icon } from '../../platform/icons';
import { useSignedInSession } from '../../session/SessionContext';
import { MonthBar } from './MonthBar';

const VIEWS = [
  { key: 'project', label: 'プロジェクトごと' },
  { key: 'day', label: '日ごと' },
] as const;

const time = (m: number) => hm(m) || '0:00';

export function KosuScreen({ month, onMonthChange }: { month: string; onMonthChange: (month: string) => void }) {
  const session = useSignedInSession();
  const today = todayString();
  const [view, setView] = useState<KosuView>('project');
  // 覚えた見方は、読み終える前に押して選んだときは使わない
  const picked = useRef(false);
  useEffect(() => {
    let active = true;
    loadKosuView().then((v) => active && !picked.current && setView(v));
    return () => {
      active = false;
    };
  }, []);
  const state = useServerData((signal) => loadMonthWork(session, month, today, { signal }), [session, month, today]);
  useReloadOnFocus(state.reloadIfStale);
  const pick = (v: KosuView) => {
    picked.current = true;
    setView(v);
    saveKosuView(v);
  };
  return (
    <Screen refreshing={state.refreshing} onRefresh={state.refresh}>
      <MonthBar month={month} setMonth={onMonthChange} />
      <Segmented items={VIEWS} value={view} onChange={pick} />
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {(work) => <KosuBody work={work} view={view} />}
      </Loaded>
    </Screen>
  );
}

function KosuBody({ work, view }: { work: MonthWork; view: KosuView }) {
  const c = useColors();
  const projects = projectTotals(work.lines);
  if (projects.length === 0) return <Empty text="この月の工数はありません" />;
  // プロジェクトの色は、合計の多い順に割り当てる（日ごとでも同じ色）
  const colorOf = new Map(projects.map((p, i) => [p.no, c.series[i % c.series.length]]));
  return view === 'project' ? <ByProject work={work} projects={projects} colorOf={colorOf} /> : <ByDay work={work} colorOf={colorOf} />;
}

function ByProject({ work, projects, colorOf }: { work: MonthWork; projects: ProjectTotal[]; colorOf: Map<string, string> }) {
  const c = useColors();
  const totals = monthTotals(work);
  return (
    <>
      <Section>
        <View style={styles.summary} accessible accessibilityLabel={`工数の合計 ${time(totals.minutes)}、${projects.length}件のプロジェクト。${balanceText(totals)}`.replace(/。$/, '')}>
          <View style={styles.summaryHead}>
            <Text style={[styles.summaryTotal, { color: c.text }]}>{time(totals.minutes)}</Text>
            <Text style={[styles.summaryCount, { color: c.textSecondary }]}>{`${projects.length}件のプロジェクト`}</Text>
          </View>
          <Balance totals={totals} c={c} />
          <View style={styles.stack}>
            {projects.map((p) => (
              <View key={p.no} style={{ flex: p.minutes, backgroundColor: colorOf.get(p.no) }} />
            ))}
          </View>
        </View>
      </Section>
      <Section title="プロジェクト（時間の多い順）">
        {projects.map((p, i) => (
          <View
            key={p.no}
            style={[styles.project, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}
            accessible
            accessibilityLabel={`${p.name}、${time(p.minutes)}、No. ${p.no}、${p.days}日。${p.kinds.map((k) => `${k.name} ${time(k.minutes)}`).join('、')}`}
          >
            <View style={styles.projectHead}>
              <Text style={[styles.projectName, { color: c.text }]}>{p.name || '（名前なし）'}</Text>
              <Text style={[styles.projectTotal, { color: c.text }]}>{time(p.minutes)}</Text>
            </View>
            <View style={styles.meta}>
              <View style={[styles.swatch, { backgroundColor: colorOf.get(p.no) }]} />
              <Text style={[styles.metaText, { color: c.textSecondary }]}>{`No. ${p.no}・${p.days}日・${share(p.minutes, totals.minutes)}%`}</Text>
            </View>
            {p.kinds.map((k) => (
              <View key={k.name} style={styles.kind}>
                <Text style={[styles.kindName, { color: c.textSecondary }]} numberOfLines={1}>
                  {k.name}
                </Text>
                <Text style={[styles.kindTime, { color: c.text }]}>{time(k.minutes)}</Text>
              </View>
            ))}
          </View>
        ))}
      </Section>
    </>
  );
}

function ByDay({ work, colorOf }: { work: MonthWork; colorOf: Map<string, string> }) {
  const c = useColors();
  return (
    <>
      {dayLines(work).map((d) => {
        const off = d.work > 0 && d.minutes !== d.work;
        return (
          <Section
            key={d.date}
            title={dateLabel(d.date).slice(5)}
            trailing={<Text style={[styles.dayTotal, { color: off ? c.danger : c.textSecondary }]}>{off ? `${time(d.minutes)}（勤務 ${time(d.work)}）` : time(d.minutes)}</Text>}
          >
            {d.lines.map((l, i) => (
              <Pressable
                key={`${d.date}-${i}`}
                onPress={() => router.push({ pathname: '/tims/day', params: { date: d.date } })}
                accessibilityRole="button"
                accessibilityLabel={`${dateLabel(d.date).slice(5)}、${l.projectName}、${l.contentName}、${time(l.minutes)}${l.telework ? '、テレワーク' : ''}`}
                style={({ pressed }) => [styles.line, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
              >
                <View style={[styles.swatch, { backgroundColor: colorOf.get(l.projectNo) }]} />
                <View style={styles.lineText}>
                  <Text style={[styles.lineProject, { color: c.text }]} numberOfLines={1}>
                    {l.projectName || l.projectNo}
                  </Text>
                  <View style={styles.lineSub}>
                    <Text style={[styles.metaText, { color: c.textSecondary }]} numberOfLines={1}>
                      {[l.projectNo, l.contentName].filter(Boolean).join('・')}
                    </Text>
                    {l.telework ? <Icon name="home" size={13} tintColor={c.accent} /> : null}
                  </View>
                </View>
                <Text style={[styles.lineTime, { color: c.text }]}>{time(l.minutes)}</Text>
                <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.textSecondary} />
              </Pressable>
            ))}
          </Section>
        );
      })}
    </>
  );
}

/** 工数の合計が、勤務時間の合計と合わないときだけ、差を出す（合っていれば何も出さない） */
function Balance({ totals, c }: { totals: { minutes: number; work: number }; c: Colors }) {
  const text = balanceText(totals);
  if (!text) return null;
  return (
    <View style={styles.balance}>
      <Text style={[styles.balanceText, { color: c.danger }]}>{text}</Text>
    </View>
  );
}

/** 合計の差（合っていれば空） */
function balanceText({ minutes, work }: { minutes: number; work: number }): string {
  if (minutes === work) return '';
  return `総労働 ${time(work)} より ${time(Math.abs(work - minutes))} ${minutes < work ? '少ない' : '多い'}`;
}

function share(part: number, all: number): number {
  return all > 0 ? Math.round((part / all) * 100) : 0;
}

const styles = StyleSheet.create({
  summary: { padding: 16, gap: 4 },
  summaryHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  summaryTotal: { fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
  summaryCount: { fontSize: 14 },
  balance: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  balanceText: { fontSize: 13, fontWeight: '600' },
  stack: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', gap: 2, marginTop: 10 },
  project: { padding: 16, gap: 2 },
  projectHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  projectName: { flex: 1, fontSize: 16, fontWeight: '600' },
  projectTotal: { fontSize: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  metaText: { fontSize: 13, flexShrink: 1 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  kind: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 2 },
  kindName: { flex: 1, fontSize: 14 },
  kindTime: { fontSize: 14, fontVariant: ['tabular-nums'] },
  dayTotal: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11, minHeight: 50 },
  lineText: { flex: 1, gap: 1 },
  lineProject: { fontSize: 15 },
  lineSub: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  lineTime: { fontSize: 16, fontVariant: ['tabular-nums'] },
});
