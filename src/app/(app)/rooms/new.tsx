// 新規予約（roomId・date・start・end を入れておける。start・end は 0 時からの分）
import { Stack, useLocalSearchParams } from 'expo-router';

import { NewReservationScreen } from '../../../screens/rooms/ReservationFormScreen';

export default function Route() {
  const { roomId, date, start, end } = useLocalSearchParams<{ roomId?: string; date?: string; start?: string; end?: string }>();
  const text = (v: string | string[] | undefined) => (v === undefined ? undefined : String(v));
  return (
    <>
      <Stack.Screen options={{ title: '新規予約' }} />
      <NewReservationScreen roomId={text(roomId)} date={text(date)} start={text(start)} end={text(end)} />
    </>
  );
}
