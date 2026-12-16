// 空き状況: 拠点と日を選び、会議室ごとの列に 1 日の予約を並べる（Google カレンダーの日の表示のような時間割。DayGrid）。
// 空いている所をタップ（か長押し）すると時間を選べ（つまみか下の帯で長さ・時間を変え、枠を長押しして別の時間・会議室へ動かせる。下の帯で会議室も選び直せる）、
// 「予約する」で、画面を移らずに件名を入れて予約するシートを開く（QuickBook。詳細も入れるときは、新規予約の画面へ）。
// 予約の箱を押すと、詳細のシート（取消・変更。変更は時間割の上で時間を動かす）。操作はみな DayActions（会議室の 1 日と同じ）。
// 会議室の名前を押すと、その会議室の 1 日。見るだけの会議室（予約の権限がない）は「閲覧のみ」と出し、列を薄く塗る。
// 下に引くと、会議室とその日の予約を読み直す。日・拠点を変えても時間割は残し、見ていた位置のまま読み込む。
// 開いたままでも、分が替わるたびに、いまの時刻（赤い線・過ぎた時間・予約できるか・選んだ時間）を進める。
import { useContext, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomBarSpace, Screen, Segmented } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules, RoomSite } from '../../models/rooms';
import { canBookOn, firstRoomDay, nowOn } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadSiteDay } from '../../rooms/roomsSource';
import { useSignedInSession } from '../../session/SessionContext';
import { useDayActions } from './DayActions';
import { DayGrid, gridHint } from './DayGrid';
import { DayBar, lastSiteId, openRoomDay, rememberSite, RoomsLoaded, RoomsNote, useBelowHeader, useMinuteClock, useRoomsBase } from './roomParts';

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
  const session = useSignedInSession();
  const clock = useMinuteClock();
  const today = todayString(clock);
  const below = useBelowHeader();
  const bar = useContext(BottomBarSpace);
  const [siteId, setSiteId] = useState(() => lastSiteId(sites));
  // 今日が会議室の日でない（土日・祝日 など）か、予約できる時間を過ぎていれば、次の会議室の日から
  const [date, setDate] = useState(() => firstRoomDay(today, rules, clock));
  const day = useServerData((signal) => loadSiteDay(session, siteId, date, { signal }), [session, siteId, date]);
  useReloadOnFocus(day.reloadIfStale);
  const siteRooms = useMemo(() => rooms.filter((r) => r.siteId === siteId), [rooms, siteId]);
  const now = nowOn(date, today, clock);
  const bookable = canBookOn(date, today, now, rules);
  const pending = day.data === null && day.failure === null;
  const actions = useDayActions({
    rooms: siteRooms,
    siteName: sites.find((s) => s.id === siteId)?.name ?? '',
    date,
    rules,
    now,
    bookable,
    reservations: day.data,
    reload: day.reload,
    bottom: bar,
  });
  const changeDay = (next: string) => {
    setDate(next);
    actions.clear();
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
              actions.clear();
            }}
          />
        ) : null}
        <DayBar date={date} rules={rules} onChange={changeDay} />
        {bookable ? <Text style={[styles.hint, { color: c.textSecondary }]}>{gridHint(actions.selection !== null, siteRooms.length > 1)}</Text> : null}
      </View>
      <View style={styles.fill}>
        <RoomsLoaded data={pending ? PENDING : actions.reservations} failure={day.failure} loading={day.loading} onRetry={day.reload}>
          {(list) => (
            <DayGrid
              {...actions.grid}
              loading={pending}
              rooms={siteRooms}
              reservations={list}
              rules={rules}
              now={now}
              bookable={bookable}
              pastDay={date < today}
              onOpenRoom={(roomId) => openRoomDay(roomId, date)}
              refreshing={day.refreshing}
              onRefresh={() => {
                refreshBase();
                day.refresh();
              }}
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
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 12 },
  hint: { fontSize: 12, textAlign: 'center' },
});
