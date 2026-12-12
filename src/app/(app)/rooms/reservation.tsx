// 予約の詳細（id: 予約）
import { Stack, useLocalSearchParams } from 'expo-router';

import { ReservationScreen } from '../../../screens/rooms/ReservationScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: '予約の詳細' }} />
      <ReservationScreen id={String(id ?? '')} />
    </>
  );
}
