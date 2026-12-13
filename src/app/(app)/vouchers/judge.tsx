// 申請の判定（id: 申請）。見出しは画面の側で決める
import { useLocalSearchParams } from 'expo-router';

import { JudgeScreen } from '../../../screens/vouchers/JudgeScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <JudgeScreen id={String(id ?? '')} />;
}
