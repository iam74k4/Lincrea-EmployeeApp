// 会議室の 1 日: その会議室の時間割（DayGrid の 1 列、画面いっぱい）。予約の箱を押すと詳細のシート（取消・変更）。
// 空いている所をタップ（か長押し）すると時間を選べ、「予約する」で、画面を移らずに件名を入れて予約するシートを開く（空き状況と同じ。DayActions）。
// 見るだけの会議室（予約の権限がない）は、予約の入口を出さず、長押ししても時間を選べない（CoCoToru の Web 版と同じ）。
// 日を変えても時間割は残し、見ていた位置のまま読み込む。開いたままでも、分が替わるたびに、いまの時刻を進める。
// change（予約一覧の「変更」から）: その予約を、時間割の上で変える途中から始める（DayActions の changeId）。
import { Stack } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Empty, Note, Screen } from '../../components/ui/kit';
import { useColors } from '../../core/theme';
import type { Room, RoomRules } from '../../models/rooms';
import { isBookable } from '../../rooms/roomRules';
import { loadRoomDay } from '../../rooms/roomsSource';
import { DayBoard, useDayBoard } from './DayBoard';
import { RoomsLoaded, useRoomsBase } from './roomParts';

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
  const insets = useSafeAreaInsets();
  const viewOnly = !isBookable(room);
  const rooms = useMemo(() => [room], [room]);
  const board = useDayBoard({ rooms, siteName, rules, load: loadRoomDay, target: room.id, startDate: initialDate, viewOnly, bottom: insets.bottom, changeId: change });

  return (
    <>
      {/* 時間割の枠を動かす指を、画面のどこからでも右になぞって戻る操作（iOS 26 から）に取られないよう、戻るのは左の端からだけ（空き状況と同じ） */}
      <Stack.Screen options={{ title: `${siteName} ${room.name}`, fullScreenGestureEnabled: false }} />
      <DayBoard
        board={board}
        rooms={rooms}
        rules={rules}
        gap={10}
        beforeDay={viewOnly ? <Note text="この会議室は閲覧のみのため、予約できません。" /> : null}
        afterDay={room.description ? <Text style={[styles.description, { color: c.textSecondary }]}>{room.description}</Text> : null}
      />
    </>
  );
}

const styles = StyleSheet.create({
  description: { fontSize: 12, textAlign: 'center' },
});
