// 承認: 自分が判定する金券精算申請（未判定・判定済み）
import { Stack } from 'expo-router';

import { ApprovalsScreen } from '../../../screens/vouchers/ApprovalsScreen';

export default function Route() {
  return (
    <>
      <Stack.Screen options={{ title: '承認' }} />
      <ApprovalsScreen />
    </>
  );
}
