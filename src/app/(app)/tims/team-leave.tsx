// チームの有休取得日数（承認待ちのいちばん上の行から開く）
import { Stack } from 'expo-router';

import { TeamLeaveScreen } from '../../../screens/tims/TeamLeaveScreen';

export default function Route() {
  return (
    <>
      <Stack.Screen options={{ title: 'チームの有休取得日数' }} />
      <TeamLeaveScreen />
    </>
  );
}
