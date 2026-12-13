// 予約の変更（id: 予約。変えられる予約だけ。roomId・start・end・title・kindId を入れておける。start・end は 0 時からの分）
import { Stack, useLocalSearchParams } from 'expo-router';

import { EditReservationScreen } from '../../../screens/rooms/ReservationFormScreen';

export default function Route() {
  const { id, roomId, start, end, title, kindId } = useLocalSearchParams<{ id: string; roomId?: string; start?: string; end?: string; title?: string; kindId?: string }>();
  const text = (v: string | string[] | undefined) => (v === undefined ? undefined : String(v));
  return (
    <>
      <Stack.Screen options={{ title: '予約の変更' }} />
      <EditReservationScreen id={String(id ?? '')} roomId={text(roomId)} start={text(start)} end={text(end)} title={text(title)} kindId={text(kindId)} />
    </>
  );
}
