// 会議室の 1 日（roomId: 会議室、date: 'YYYY-MM-DD'、change: 開いたら時間割の上で変え始める予約）。見出しは会議室の名前（画面の側で決める）
import { Stack, useLocalSearchParams } from 'expo-router';

import { RoomDayScreen } from '../../../screens/rooms/RoomDayScreen';

export default function Route() {
  const { roomId, date, change } = useLocalSearchParams<{ roomId: string; date?: string; change?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: '会議室' }} />
      <RoomDayScreen roomId={String(roomId ?? '')} date={date ? String(date) : undefined} change={change ? String(change) : undefined} />
    </>
  );
}
