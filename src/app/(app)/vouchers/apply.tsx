// 金券精算申請の詳細（id: 申請）。見出しは画面の側で決める
import { useLocalSearchParams } from 'expo-router';

import { ApplyScreen } from '../../../screens/vouchers/ApplyScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ApplyScreen id={String(id ?? '')} />;
}
