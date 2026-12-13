// 金券精算申請（新規）
import { Stack } from 'expo-router';

import { NewApplyScreen } from '../../../screens/vouchers/NewApplyScreen';

export default function Route() {
  return (
    <>
      <Stack.Screen options={{ title: '金券精算申請' }} />
      <NewApplyScreen />
    </>
  );
}
