// 新規予約（roomId・date・start・end・title・kindId を入れておける。start・end は 0 時からの分）
import { Stack, useLocalSearchParams } from 'expo-router';

import { NewReservationScreen } from '../../../screens/rooms/ReservationFormScreen';

export default function Route() {
  const { roomId, date, start, end, title, kindId } = useLocalSearchParams<{ roomId?: string; date?: string; start?: string; end?: string; title?: string; kindId?: string }>();
  const text = (v: string | string[] | undefined) => (v === undefined ? undefined : String(v));
  return (
    <>
      <Stack.Screen options={{ title: '新規予約' }} />
      <NewReservationScreen roomId={text(roomId)} date={text(date)} start={text(start)} end={text(end)} title={text(title)} kindId={text(kindId)} />
    </>
  );
}
