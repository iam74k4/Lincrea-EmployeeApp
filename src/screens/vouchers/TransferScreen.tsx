// 受け取り・受け渡しの詳細: 金額・わたした人・受け取った人・有効期限・日時・メッセージ。
import { Stack } from 'expo-router';

import { Empty, Row, Screen, Section } from '../../components/ui/kit';
import { dateLabel } from '../../core/calendar';
import { useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import type { VoucherTransfer } from '../../models/vouchers';
import { useSignedInSession } from '../../session/SessionContext';
import { loadTransfer } from '../../vouchers/vouchersSource';
import { AmountHead, atLabel, VouchersLoaded, VouchersNote } from './voucherParts';

/** direction: 開いた履歴の種別（受け取りか、わたしたか） */
export function TransferScreen({ id, direction }: { id: string; direction: VoucherTransfer['direction'] }) {
  const session = useSignedInSession();
  const one = useServerData(async (signal) => ({ t: await loadTransfer(session, id, direction, { signal }) }), [session, id, direction]);
  const receive = (one.data?.t?.direction ?? direction) !== 'give';
  return (
    <Screen refreshing={one.refreshing} onRefresh={one.refresh}>
      <Stack.Screen options={{ title: receive ? '受け取りの詳細' : '受け渡しの詳細' }} />
      <VouchersNote />
      <VouchersLoaded data={one.data} failure={one.failure} loading={one.loading} onRetry={one.reload}>
        {({ t }) => (t ? <Detail t={t} /> : <Empty text="履歴が見つかりませんでした。" />)}
      </VouchersLoaded>
    </Screen>
  );
}

function Detail({ t }: { t: VoucherTransfer }) {
  const c = useColors();
  const receive = t.direction === 'receive';
  return (
    <>
      <AmountHead label={receive ? '受け取った金額' : 'わたした金額'} amount={t.amount} sign={receive ? '+' : '−'} tint={receive ? c.available.text : undefined} />
      <Section>
        <Row first label="わたした人" value={t.from.name} detail={t.from.dept} />
        <Row label="受け取った人" value={t.to.name} detail={t.to.dept} />
        <Row label="有効期限" value={dateLabel(t.expire)} />
        <Row label="日時" value={atLabel(t.at)} />
      </Section>
      <Section title="メッセージ">
        <Row first label={t.message || '（メッセージはありません）'} />
      </Section>
    </>
  );
}
