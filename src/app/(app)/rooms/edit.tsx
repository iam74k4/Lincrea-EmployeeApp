// 予約の変更（id: 予約。自分の予約だけ）
import { Stack, useLocalSearchParams } from 'expo-router';

import { EditReservationScreen } from '../../../screens/rooms/ReservationFormScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: '予約の変更' }} />
      <EditReservationScreen id={String(id ?? '')} />
    </>
  );
}
