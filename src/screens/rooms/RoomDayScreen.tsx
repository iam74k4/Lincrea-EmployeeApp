// 会議室の 1 日: その会議室の時間割（DayGrid の 1 列、画面いっぱい）。予約の箱を押すと詳細のシート（取消・変更）。
// 空いている所をタップ（か長押し）すると時間を選べ、「予約する」で、画面を移らずに件名を入れて予約するシートを開く（空き状況と同じ。DayActions）。
// 見るだけの会議室（予約の権限がない）は、予約の入口を出さず、長押ししても時間を選べない（CoCoToru の Web 版と同じ）。
// 日を変えても時間割は残し、見ていた位置のまま読み込む。開いたままでも、分が替わるたびに、いまの時刻を進める。
// change（予約一覧の「変更」から）: その予約を、時間割の上で変える途中から始める（DayActions の changeId）。
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Empty, Note, Screen } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules } from '../../models/rooms';
import { canBookOn, firstRoomDay, isBookable, nowOn, roomDayFrom } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadRoomDay } from '../../rooms/roomsSource';
import { useDayActions } from './DayActions';
import { DayGrid, gridHint } from './DayGrid';
import { DayBar, RoomsLoaded, RoomsNote, useBelowHeader, useMinuteClock, useRoomsBase } from './roomParts';
import { useSignedInSession } from '../../session/SessionContext';

/** 日を変えて読み込んでいるあいだに、時間割へ渡す空の予約（時間割は残し、読み込み中を出す） */
const PENDING: Reservation[] = [];

export function RoomDayScreen({ roomId, date: initialDate, change }: { roomId: string; date?: string; change?: string }) {
  const base = useRoomsBase();
  const room = base.data?.rooms.find((r) => r.id === roomId);
  if (base.data && room) {
    const site = base.data.sites.find((s) => s.id === room.siteId);
    return <RoomDay room={room} siteName={site?.name ?? ''} rules={base.data.rules} initialDate={initialDate} change={change} />;
  }
  return (
    <Screen refreshing={base.refreshing} onRefresh={base.refresh}>
      <RoomsLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => <Empty text="会議室が見つかりませんでした。" />}
      </RoomsLoaded>
    </Screen>
  );
}

function RoomDay({ room, siteName, rules, initialDate, change }: { room: Room; siteName: string; rules: RoomRules; initialDate?: string; change?: string }) {
  const c = useColors();
  const session = useSignedInSession();
  const clock = useMinuteClock();
  const today = todayString(clock);
  const below = useBelowHeader();
  const insets = useSafeAreaInsets();
  // 日の指定がなければ、今日（予約できる時間を過ぎていれば次の会議室の日）。会議室の日でなければ（土日・祝日 など）、次の会議室の日
  const [date, setDate] = useState(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? roomDayFrom(initialDate, rules) : firstRoomDay(today, rules, clock),
  );
  const day = useServerData((signal) => loadRoomDay(session, room.id, date, { signal }), [session, room.id, date]);
  useReloadOnFocus(day.reloadIfStale);
  const now = nowOn(date, today, clock);
  // 見るだけの会議室・過ぎた日・予約できる期間より先の日・今日の予約できる時間が残っていないときは、予約できない
  const viewOnly = !isBookable(room);
  const bookable = !viewOnly && canBookOn(date, today, now, rules);
  const pending = day.data === null && day.failure === null;
  const actions = useDayActions({
    rooms: [room],
    siteName,
    date,
    rules,
    now,
    bookable,
    reservations: day.data,
    reload: day.reload,
    bottom: insets.bottom,
    changeId: change,
  });

  return (
    <View onLayout={below.onLayout} style={[styles.fill, { backgroundColor: c.background, paddingTop: below.paddingTop }]}>
      {/* 時間割の枠を動かす指を、画面のどこからでも右になぞって戻る操作（iOS 26 から）に取られないよう、戻るのは左の端からだけ（空き状況と同じ） */}
      <Stack.Screen options={{ title: `${siteName} ${room.name}`, fullScreenGestureEnabled: false }} />
      <View style={styles.top}>
        <RoomsNote />
        {viewOnly ? <Note text="この会議室は閲覧のみのため、予約できません。" /> : null}
        <DayBar
          date={date}
          rules={rules}
          onChange={(next) => {
            setDate(next);
            actions.clear();
          }}
        />
        {room.description ? <Text style={[styles.hint, { color: c.textSecondary }]}>{room.description}</Text> : null}
        {bookable ? <Text style={[styles.hint, { color: c.textSecondary }]}>{gridHint(actions.selection !== null)}</Text> : null}
      </View>
      <View style={styles.fill}>
        <RoomsLoaded data={pending ? PENDING : actions.reservations} failure={day.failure} loading={day.loading} onRetry={day.reload}>
          {(list) => (
            <DayGrid
              {...actions.grid}
              loading={pending}
              rooms={[room]}
              reservations={list}
              rules={rules}
              now={now}
              bookable={bookable}
              pastDay={date < today}
              refreshing={day.refreshing}
              onRefresh={day.refresh}
            />
          )}
        </RoomsLoaded>
      </View>
      {actions.overlay}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 10 },
  hint: { fontSize: 12, textAlign: 'center' },
});
