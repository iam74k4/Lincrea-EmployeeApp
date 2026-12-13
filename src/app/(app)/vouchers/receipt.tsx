// 領収書を大きく見る（applyId: 申請、index: 何枚目か。0 から）。見出しは画面の側で決める（何枚目か）
import { useLocalSearchParams } from 'expo-router';

import { ReceiptScreen } from '../../../screens/vouchers/ReceiptScreen';

export default function Route() {
  const { applyId, index } = useLocalSearchParams<{ applyId: string; index?: string }>();
  const at = Number(index ?? 0);
  return <ReceiptScreen applyId={String(applyId ?? '')} index={Number.isInteger(at) && at >= 0 ? at : 0} />;
}
