// Walk the Talk の歩数の記録: 今週の合計・累計歩数・1日の平均・今週の目標と進み具合、4 週の日ごとの歩数。
// 週を押すと、その週の歩数入力へ。開けるのは今の週まで（ページと同じく端末の今日で決める。期間の外はどの週も開けない）。
// 日ごとの歩数は日付で合わせて出す（ページは行の順に入れるので、週を飛ばした人はずれる）。
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Loaded, Row, Screen, Section } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { useColors, type Colors } from '../../core/theme';
import { useSignedInSession } from '../../session/SessionContext';
import { comma, currentWalkWeek, daysOfWeek, progressOf, stepTotals, WALK_WEEKS } from '../../walk/walkRules';
import { loadWalkCalendar } from '../../walk/walkSource';
import { ProgressBar } from './ProgressBar';

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

/** 'YYYY-MM-DD' → 'MM/DD'（勤怠・明細の日付と同じく、0 で埋める） */
export function shortDate(day: string): string {
  return `${day.slice(5, 7)}/${day.slice(8, 10)}`;
}

/** 曜日の色（日曜は赤、土曜は青。日付のシートと同じ） */
export function weekdayColor(mondayFirstIndex: number, c: Colors): string {
  return mondayFirstIndex === 6 ? c.danger : mondayFirstIndex === 5 ? c.accent : c.textSecondary;
}

export function WalkCalendarScreen() {
  const session = useSignedInSession();
  const c = useColors();
  const today = todayString();
  const data = useServerData((signal) => loadWalkCalendar(session, today, { signal }), [session]);
  useReloadOnFocus(data.reloadIfStale);
  const week = currentWalkWeek(today);

  return (
    <Screen refreshing={data.refreshing} onRefresh={data.refresh}>
      <Loaded data={data.data} failure={data.failure} loading={data.loading} onRetry={data.reload}>
        {({ steps, goals }) => {
          const totals = stepTotals(steps, week);
          const goal = goals.find((g) => g.week === week)?.stepsGoal ?? 0;
          const byDate = new Map(steps.map((s) => [s.date, s.steps]));
          return (
            <>
              <Section>
                <Row first label="今週の合計" value={week ? `${comma(totals.week)}歩` : '—'} />
                <Row label="累計歩数" value={`${comma(totals.all)}歩`} />
                <Row label="1日の平均" value={`${comma(totals.average)}歩`} />
                <Row label="今週の目標（1日）" value={week ? `${comma(goal)}歩` : '—'} />
                {week ? <ProgressBar percent={progressOf(totals.week, goal)} /> : null}
              </Section>
              {/* 新しい週を上に（開いてすぐ今週が見える） */}
              {[...WALK_WEEKS].reverse().map((w) => {
                const weekGoal = goals.find((g) => g.week === w.week)?.stepsGoal ?? 0;
                const days = daysOfWeek(w);
                const open = week > 0 && w.week <= week;
                const sum = days.reduce((s, d) => s + (byDate.get(d) ?? 0), 0);
                return (
                  <Section key={w.week} title={`第${w.week}週 ${shortDate(w.from)}〜${shortDate(w.to)}`}>
                    <View style={styles.grid}>
                      {days.map((d, i) => {
                        // まだ来ていない日は 0 歩でなく「—」（ページは 0 の行を返す）
                        const n = d > today ? null : (byDate.get(d) ?? null);
                        const isToday = d === today;
                        // 目標に届いた日は緑で出す
                        const reached = n !== null && weekGoal > 0 && n >= weekGoal;
                        return (
                          <View
                            key={d}
                            style={[styles.cell, isToday && { backgroundColor: c.pressed }]}
                            accessible
                            accessibilityLabel={`${shortDate(d)}（${WEEKDAYS[i]}）${isToday ? '、今日' : ''}、${n === null ? '記録なし' : `${comma(n)}歩`}${reached ? '、目標達成' : ''}`}
                          >
                            <Text style={[styles.weekday, { color: weekdayColor(i, c) }]}>{WEEKDAYS[i]}</Text>
                            <Text style={[styles.date, { color: isToday ? c.text : c.textSecondary }, isToday && styles.today]}>{shortDate(d)}</Text>
                            <Text style={[styles.steps, { color: n === null ? c.textSecondary : reached ? c.available.text : c.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                              {n === null ? '—' : comma(n)}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                    <Row
                      label={open ? 'この週の歩数を入力' : 'まだ入力できません'}
                      value={`${comma(sum)}歩`}
                      disabled={!open}
                      onPress={open ? () => router.push({ pathname: '/walk/week', params: { week: String(w.week) } }) : undefined}
                    />
                  </Section>
                );
              })}
              <Section footer="緑の数は、その週の目標に届いた日です。">
                <Row first label="目標歩数の設定" onPress={() => router.push('/walk/goal')} />
              </Section>
            </>
          );
        }}
      </Loaded>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', paddingHorizontal: 6, paddingVertical: 10 },
  // 5 桁の歩数が隣とくっつかないよう、少し空けて縮める
  cell: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 1, paddingVertical: 4, borderRadius: 8 },
  today: { fontWeight: '700' },
  weekday: { fontSize: 12, fontWeight: '600' },
  date: { fontSize: 11, fontVariant: ['tabular-nums'] },
  // 縮める幅を決めるため、升の幅いっぱいに置く（5 桁が並んでも隣とくっつかない）
  steps: { alignSelf: 'stretch', textAlign: 'center', fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
