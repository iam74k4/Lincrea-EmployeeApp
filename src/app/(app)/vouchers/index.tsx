// 金券（L-Connec+）の最初の画面: 所有金券・金券をわたす／精算申請・承認待ち・履歴
import { Stack } from 'expo-router';

import { VouchersScreen } from '../../../screens/vouchers/VouchersScreen';

export default function Route() {
  return (
    <>
      <Stack.Screen options={{ title: '金券' }} />
      <VouchersScreen />
    </>
  );
}
