// 受け取り・受け渡しの詳細（id: 受け渡し、direction: receive か give。開いた履歴の種別）。見出しは画面の側で決める
import { useLocalSearchParams } from 'expo-router';

import { TransferScreen } from '../../../screens/vouchers/TransferScreen';

export default function Route() {
  const { id, direction } = useLocalSearchParams<{ id: string; direction?: string }>();
  return <TransferScreen id={String(id ?? '')} direction={direction === 'give' ? 'give' : 'receive'} />;
}
