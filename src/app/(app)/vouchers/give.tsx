// 金券をわたす
import { Stack } from 'expo-router';

import { GiveScreen } from '../../../screens/vouchers/GiveScreen';

export default function Route() {
  return (
    <>
      <Stack.Screen options={{ title: '金券をわたす' }} />
      <GiveScreen />
    </>
  );
}
