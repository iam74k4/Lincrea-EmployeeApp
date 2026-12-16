// 時間割の画面の骨組み（空き状況と、会議室の 1 日で同じ）。
// useDayBoard: 日を持ち、その日の予約を読み（戻ってきたら読み直す）、いまの時刻・予約できるかを出し、時間割の上の操作（DayActions）をつなぐ。
// DayBoard: 上の部分（お知らせ・日の選び・使い方の文）と時間割と、操作のシート・帯を並べる。画面ごとの違い（拠点の選び・
// 閲覧のみの知らせ・会議室の説明）は、日の選びの前後に差し込む。
import type { ReactNode } from 'react';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules } from '../../models/rooms';
import { canBookOn, firstRoomDay, nowOn, roomDayFrom } from '../../rooms/roomRules';
import type { loadRoomDay } from '../../rooms/roomsSource';
import { useSignedInSession } from '../../session/SessionContext';
import { useDayActions } from './DayActions';
import { DayGrid, gridHint } from './DayGrid';
import { DayBar, RoomsLoaded, RoomsNote, useBelowHeader, useMinuteClock } from './roomParts';

/** 日・拠点を変えて読み込んでいるあいだに、時間割へ渡す空の予約（時間割は残し、読み込み中を出す） */
const PENDING: Reservation[] = [];

export function useDayBoard({
  rooms,
  siteName,
  rules,
  load,
  target,
  startDate,
  viewOnly = false,
  bottom,
  changeId,
}: {
  /** 時間割に並べる会議室 */
  rooms: readonly Room[];
  siteName: string;
  rules: RoomRules;
  /** その日の予約の読み方（拠点の 1 日 loadSiteDay か、会議室の 1 日 loadRoomDay）と、読む相手（拠点か会議室の id） */
  load: typeof loadRoomDay;
  target: string;
  /** 始める日。なければ、今日（会議室の日でない・予約できる時間を過ぎていれば、次の会議室の日） */
  startDate?: string;
  /** 見るだけの会議室（予約の権限がない） */
  viewOnly?: boolean;
  /** 下の帯を置く高さ（下のタブか、画面の下の余白） */
  bottom: number;
  /** その予約を、時間割の上で変える途中から始める */
  changeId?: string;
}) {
  const session = useSignedInSession();
  const clock = useMinuteClock();
  const today = todayString(clock);
  const below = useBelowHeader();
  const [date, setDate] = useState(() => (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? roomDayFrom(startDate, rules) : firstRoomDay(today, rules, clock)));
  const day = useServerData((signal) => load(session, target, date, { signal }), [session, load, target, date]);
  useReloadOnFocus(day.reloadIfStale);
  const now = nowOn(date, today, clock);
  // 見るだけの会議室・過ぎた日・予約できる期間より先の日・今日の予約できる時間が残っていないときは、予約できない
  const bookable = !viewOnly && canBookOn(date, today, now, rules);
  const actions = useDayActions({ rooms, siteName, date, rules, now, bookable, reservations: day.data, reload: day.reload, bottom, changeId });
  const changeDay = (next: string) => {
    setDate(next);
    actions.clear();
  };
  return { date, changeDay, today, now, bookable, day, actions, below };
}

export function DayBoard({
  board,
  rooms,
  rules,
  beforeDay,
  afterDay,
  gap = 12,
  onOpenRoom,
  onRefresh,
}: {
  board: ReturnType<typeof useDayBoard>;
  rooms: readonly Room[];
  rules: RoomRules;
  /** 日の選びの上に置くもの（拠点の選び・閲覧のみの知らせ） */
  beforeDay?: ReactNode;
  /** 日の選びの下に置くもの（会議室の説明） */
  afterDay?: ReactNode;
  /** 上の部分の行の間 */
  gap?: number;
  /** 会議室の名前を押したとき（空き状況だけ） */
  onOpenRoom?: (roomId: string) => void;
  /** 下に引いたとき（なければ、その日の予約だけ読み直す） */
  onRefresh?: () => void;
}) {
  const c = useColors();
  const { date, today, now, bookable, day, actions, below } = board;
  const pending = day.data === null && day.failure === null;
  return (
    <View onLayout={below.onLayout} style={[styles.fill, { backgroundColor: c.background, paddingTop: below.paddingTop }]}>
      <View style={[styles.top, { gap }]}>
        <RoomsNote />
        {beforeDay}
        <DayBar date={date} rules={rules} onChange={board.changeDay} />
        {afterDay}
        {bookable ? <Text style={[styles.hint, { color: c.textSecondary }]}>{gridHint(actions.selection !== null, rooms.length > 1)}</Text> : null}
      </View>
      <View style={styles.fill}>
        <RoomsLoaded data={pending ? PENDING : actions.reservations} failure={day.failure} loading={day.loading} onRetry={day.reload}>
          {(list) => (
            <DayGrid
              {...actions.grid}
              loading={pending}
              rooms={rooms}
              reservations={list}
              rules={rules}
              now={now}
              bookable={bookable}
              pastDay={date < today}
              onOpenRoom={onOpenRoom}
              refreshing={day.refreshing}
              onRefresh={onRefresh ?? day.refresh}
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
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  hint: { fontSize: 12, textAlign: 'center' },
});
