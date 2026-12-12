// 空き状況: 拠点と日を選び、会議室ごとの列に 1 日の予約を並べる（Google カレンダーの日の表示のような時間割。DayGrid）。
// 空いている所を長押しすると時間を選べ（つまみで長さを変え、枠を長押しして動かせる）、「予約する」で、その会議室・時間の新規予約を開く。
// 会議室の名前を押すと、その会議室の 1 日。見るだけの会議室（予約の権限がない）は「閲覧のみ」と出し、列を薄く塗る。
// 下に引くと、会議室とその日の予約を読み直す。日・拠点を変えても時間割は残し、見ていた位置のまま読み込む。
// 開いたままでも、分が替わるたびに、いまの時刻（赤い線・過ぎた時間・予約できるか・選んだ時間）を進める。
import { useContext, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomBarSpace, Screen, Segmented } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules, RoomSite } from '../../models/rooms';
import { canBookOn, firstRoomDay, keepAhead, nowOn } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadSiteDay } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';
import { DayGrid, gridHint, SELECTION_BAR_SPACE, SelectionBar, type GridSelection } from './DayGrid';
import {
  DayBar,
  lastSiteId,
  openNewReservation,
  openRoomDay,
  rememberSite,
  RoomsLoaded,
  RoomsNote,
  useBelowHeader,
  useMinuteClock,
  useRoomsBase,
} from './roomParts';

/** 日・拠点を変えて読み込んでいるあいだに、時間割へ渡す空の予約（時間割は残し、読み込み中を出す） */
const PENDING: Reservation[] = [];

export function AvailabilityScreen() {
  const base = useRoomsBase();
  if (base.data) return <SiteDay sites={base.data.sites} rooms={base.data.rooms} rules={base.data.rules} refreshBase={base.refresh} />;
  return (
    <Screen refreshing={base.refreshing} onRefresh={base.refresh}>
      <RoomsNote />
      <RoomsLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => null}
      </RoomsLoaded>
    </Screen>
  );
}

function SiteDay({ sites, rooms, rules, refreshBase }: { sites: RoomSite[]; rooms: Room[]; rules: RoomRules; refreshBase: () => void }) {
  const c = useColors();
  const { session } = useSession();
  const clock = useMinuteClock();
  const today = todayString(clock);
  const below = useBelowHeader();
  const bar = useContext(BottomBarSpace);
  const [siteId, setSiteId] = useState(() => lastSiteId(sites));
  // 今日が会議室の日でない（土日・祝日 など）か、予約できる時間を過ぎていれば、次の会議室の日から
  const [date, setDate] = useState(() => firstRoomDay(today, rules, clock));
  const [chosen, setSelection] = useState<GridSelection | null>(null);
  const day = useServerData((signal) => loadSiteDay(session!, siteId, date, { signal }), [session, siteId, date]);
  useReloadOnFocus(day.reload);
  const siteRooms = useMemo(() => rooms.filter((r) => r.siteId === siteId), [rooms, siteId]);
  const now = nowOn(date, today, clock);
  const bookable = canBookOn(date, today, now, rules);
  // 開いたまま時刻が進み、選んだ時間の始まりが過ぎたら、いまの時刻より後に寄せる（残らなければ消す）
  const kept = chosen && bookable ? keepAhead(chosen, rules, now) : null;
  const selection = chosen && kept ? { ...chosen, ...kept } : null;
  const pending = day.data === null && day.failure === null;
  const changeDay = (next: string) => {
    setDate(next);
    setSelection(null);
  };
  const book = (s: GridSelection) => {
    setSelection(null);
    openNewReservation({ roomId: s.roomId, date, start: s.start, end: s.end });
  };

  return (
    <View onLayout={below.onLayout} style={[styles.fill, { backgroundColor: c.background, paddingTop: below.paddingTop }]}>
      <View style={styles.top}>
        <RoomsNote />
        {sites.length > 1 ? (
          <Segmented
            items={sites.map((s) => ({ key: s.id, label: s.name }))}
            value={siteId}
            onChange={(id) => {
              rememberSite(id);
              setSiteId(id);
              setSelection(null);
            }}
          />
        ) : null}
        <DayBar date={date} rules={rules} onChange={changeDay} />
        {bookable ? <Text style={[styles.hint, { color: c.textSecondary }]}>{gridHint(selection !== null)}</Text> : null}
      </View>
      <View style={styles.fill}>
        <RoomsLoaded data={pending ? PENDING : day.data} failure={day.failure} loading={day.loading} onRetry={day.reload}>
          {(list) => (
            <DayGrid
              loading={pending}
              rooms={siteRooms}
              reservations={list}
              rules={rules}
              now={now}
              bookable={bookable}
              pastDay={date < today}
              selection={selection}
              onSelect={setSelection}
              onBook={book}
              onOpenRoom={(roomId) => openRoomDay(roomId, date)}
              refreshing={day.refreshing}
              onRefresh={() => {
                refreshBase();
                day.refresh();
              }}
              bottomSpace={bar + (selection ? SELECTION_BAR_SPACE : 0) + 16}
            />
          )}
        </RoomsLoaded>
      </View>
      {selection ? (
        <SelectionBar selection={selection} rooms={siteRooms} reservations={day.data ?? []} date={date} bottom={bar} onBook={book} onClear={() => setSelection(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 12 },
  hint: { fontSize: 12, textAlign: 'center' },
});
