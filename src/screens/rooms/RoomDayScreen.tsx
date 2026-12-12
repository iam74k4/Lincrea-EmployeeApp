// 会議室の 1 日: その会議室の時間割（DayGrid の 1 列、画面いっぱい）。予約の箱を押すと詳細。
// 空いている所を長押しすると時間を選べ、「予約する」でその時間の新規予約を開く。
// 見るだけの会議室（予約の権限がない）は、予約の入口を出さず、長押ししても時間を選べない（CoCoToru の Web 版と同じ）。
// 日を変えても時間割は残し、見ていた位置のまま読み込む。開いたままでも、分が替わるたびに、いまの時刻を進める。
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Empty, Note, Screen } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules } from '../../models/rooms';
import { canBookOn, firstRoomDay, isBookable, keepAhead, nowOn, roomDayFrom } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadRoomDay } from '../../rooms/roomsSource';
import { DayGrid, gridHint, SELECTION_BAR_SPACE, SelectionBar, type GridSelection } from './DayGrid';
import { DayBar, openNewReservation, RoomsLoaded, RoomsNote, useBelowHeader, useMinuteClock, useRoomsBase } from './roomParts';
import { useSession } from '../../session/SessionContext';

/** 日を変えて読み込んでいるあいだに、時間割へ渡す空の予約（時間割は残し、読み込み中を出す） */
const PENDING: Reservation[] = [];

export function RoomDayScreen({ roomId, date: initialDate }: { roomId: string; date?: string }) {
  const base = useRoomsBase();
  const room = base.data?.rooms.find((r) => r.id === roomId);
  if (base.data && room) {
    const site = base.data.sites.find((s) => s.id === room.siteId);
    return <RoomDay room={room} siteName={site?.name ?? ''} rules={base.data.rules} initialDate={initialDate} />;
  }
  return (
    <Screen refreshing={base.refreshing} onRefresh={base.refresh}>
      <RoomsLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => <Empty text="会議室が見つかりませんでした。" />}
      </RoomsLoaded>
    </Screen>
  );
}

function RoomDay({ room, siteName, rules, initialDate }: { room: Room; siteName: string; rules: RoomRules; initialDate?: string }) {
  const c = useColors();
  const { session } = useSession();
  const clock = useMinuteClock();
  const today = todayString(clock);
  const below = useBelowHeader();
  const insets = useSafeAreaInsets();
  // 日の指定がなければ、今日（予約できる時間を過ぎていれば次の会議室の日）。会議室の日でなければ（土日・祝日 など）、次の会議室の日
  const [date, setDate] = useState(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? roomDayFrom(initialDate, rules) : firstRoomDay(today, rules, clock),
  );
  const [chosen, setSelection] = useState<GridSelection | null>(null);
  const day = useServerData((signal) => loadRoomDay(session!, room.id, date, { signal }), [session, room.id, date]);
  useReloadOnFocus(day.reload);
  const now = nowOn(date, today, clock);
  // 見るだけの会議室・過ぎた日・予約できる期間より先の日・今日の予約できる時間が残っていないときは、予約できない
  const viewOnly = !isBookable(room);
  const bookable = !viewOnly && canBookOn(date, today, now, rules);
  // 開いたまま時刻が進み、選んだ時間の始まりが過ぎたら、いまの時刻より後に寄せる（残らなければ消す）
  const kept = chosen && bookable ? keepAhead(chosen, rules, now) : null;
  const selection = chosen && kept ? { ...chosen, ...kept } : null;
  const pending = day.data === null && day.failure === null;
  const book = (s: GridSelection) => {
    setSelection(null);
    openNewReservation({ roomId: s.roomId, date, start: s.start, end: s.end });
  };

  return (
    <View onLayout={below.onLayout} style={[styles.fill, { backgroundColor: c.background, paddingTop: below.paddingTop }]}>
      <Stack.Screen options={{ title: `${siteName} ${room.name}` }} />
      <View style={styles.top}>
        <RoomsNote />
        {viewOnly ? <Note text="この会議室は閲覧のみのため、予約できません。" /> : null}
        <DayBar
          date={date}
          rules={rules}
          onChange={(next) => {
            setDate(next);
            setSelection(null);
          }}
        />
        {room.description ? <Text style={[styles.hint, { color: c.textSecondary }]}>{room.description}</Text> : null}
        {bookable ? <Text style={[styles.hint, { color: c.textSecondary }]}>{gridHint(selection !== null)}</Text> : null}
      </View>
      <View style={styles.fill}>
        <RoomsLoaded data={pending ? PENDING : day.data} failure={day.failure} loading={day.loading} onRetry={day.reload}>
          {(list) => (
            <DayGrid
              loading={pending}
              rooms={[room]}
              reservations={list}
              rules={rules}
              now={now}
              bookable={bookable}
              pastDay={date < today}
              selection={selection}
              onSelect={setSelection}
              onBook={book}
              refreshing={day.refreshing}
              onRefresh={day.refresh}
              bottomSpace={insets.bottom + (selection ? SELECTION_BAR_SPACE : 0) + 16}
            />
          )}
        </RoomsLoaded>
      </View>
      {selection ? (
        <SelectionBar selection={selection} rooms={[room]} reservations={day.data ?? []} date={date} bottom={insets.bottom} onBook={book} onClear={() => setSelection(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 10 },
  hint: { fontSize: 12, textAlign: 'center' },
});
