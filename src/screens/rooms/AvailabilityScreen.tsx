// 空き状況: 拠点と日を選び、会議室ごとの列に 1 日の予約を並べる（Google カレンダーの日の表示のような時間割。DayGrid）。
// 空いている所をタップ（か長押し）すると時間を選べ（つまみか下の帯で長さ・時間を変え、枠を長押しして動かせる）、
// 「予約する」で、画面を移らずに件名を入れて予約するシートを開く（QuickBook。詳細も入れるときは、新規予約の画面へ）。
// 予約したら、時間割に出し、下に「予約しました」と「取り消す」をしばらく出す。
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
import { BookedToast, QuickBookSheet, type Booked } from './QuickBook';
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
  const [chosen, setChosen] = useState<GridSelection | null>(null);
  /** 予約のシートを開いている時間・予約したあとの知らせ・下の帯の高さ */
  const [booking, setBooking] = useState<GridSelection | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [barHeight, setBarHeight] = useState(SELECTION_BAR_SPACE);
  const day = useServerData((signal) => loadSiteDay(session!, siteId, date, { signal }), [session, siteId, date]);
  useReloadOnFocus(day.reload);
  const siteRooms = useMemo(() => rooms.filter((r) => r.siteId === siteId), [rooms, siteId]);
  const now = nowOn(date, today, clock);
  const bookable = canBookOn(date, today, now, rules);
  // 開いたまま時刻が進み、選んだ時間の始まりが過ぎたら、いまの時刻より後に寄せる（残らなければ消す）
  const kept = chosen && bookable ? keepAhead(chosen, rules, now) : null;
  const selection = chosen && kept ? { ...chosen, ...kept } : null;
  const pending = day.data === null && day.failure === null;
  // 時間を選んだら、前の予約の知らせは消す（帯と重なるので）
  const setSelection = (s: GridSelection | null) => {
    setChosen(s);
    if (s) setBooked(null);
  };
  const changeDay = (next: string) => {
    setDate(next);
    setSelection(null);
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
              onBook={setBooking}
              onOpenRoom={(roomId) => openRoomDay(roomId, date)}
              refreshing={day.refreshing}
              onRefresh={() => {
                refreshBase();
                day.refresh();
              }}
              bottomSpace={bar + (selection ? barHeight + 8 : 0) + 16}
            />
          )}
        </RoomsLoaded>
      </View>
      {selection ? (
        <SelectionBar
          selection={selection}
          rooms={siteRooms}
          reservations={day.data ?? []}
          date={date}
          rules={rules}
          now={now}
          bottom={bar}
          onChange={setSelection}
          onBook={setBooking}
          onClear={() => setSelection(null)}
          onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}
        />
      ) : booked ? (
        <BookedToast booked={booked} bottom={bar} onDone={() => setBooked(null)} onChanged={day.reload} />
      ) : null}
      <QuickBookSheet
        target={booking}
        rooms={siteRooms}
        date={date}
        rules={rules}
        reservations={day.data}
        onClose={() => setBooking(null)}
        onBooked={(b) => {
          setBooking(null);
          setChosen(null);
          setBooked(b);
          day.reload();
        }}
        onFailed={day.reload}
        onMore={(d) => {
          setSelection(null);
          openNewReservation({ roomId: d.roomId, date: d.date, start: d.start ?? 0, end: d.end ?? 0, title: d.title, kindId: d.kindId });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 12 },
  hint: { fontSize: 12, textAlign: 'center' },
});
