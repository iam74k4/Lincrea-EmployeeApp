// 会議室の 1 日（roomId: 会議室、date: 'YYYY-MM-DD'）。見出しは会議室の名前（画面の側で決める）
import { Stack, useLocalSearchParams } from 'expo-router';

import { RoomDayScreen } from '../../../screens/rooms/RoomDayScreen';

export default function Route() {
  const { roomId, date } = useLocalSearchParams<{ roomId: string; date?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: '会議室' }} />
      <RoomDayScreen roomId={String(roomId ?? '')} date={date ? String(date) : undefined} />
    </>
  );
}
