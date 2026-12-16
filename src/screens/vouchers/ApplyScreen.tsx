// 金券精算申請の詳細: 金券使用額と状態・申請情報・領収書・被配分者・承認状況。
// 承認する側で開いた未判定の申請は、下に「判定する」を出す（判定は L-Connec+ に送る。審査用のデモは見本だけを変える）。
import { Stack } from 'expo-router';

import { Button, Empty, Screen } from '../../components/ui/kit';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { useSignedInSession } from '../../session/SessionContext';
import { canWriteVouchers, loadApply } from '../../vouchers/vouchersSource';
import { AmountHead, ApplyBody, MyPart, openJudge, StatusBadge, VouchersLoaded, VouchersNote } from './voucherParts';

export function ApplyScreen({ id }: { id: string }) {
  const session = useSignedInSession();
  // 領収書を出すので、切り替え画面に写さない
  usePrivacyScreen('vouchers-apply');
  // 見つからなかったときも、読めたことにする（null のままだと、読み込み中と見分けがつかない）
  const one = useServerData(async (signal) => ({ a: await loadApply(session, id, { signal }) }), [session, id]);
  // 判定から戻ったら、判定した内容で出し直す
  useReloadOnFocus(one.reloadIfStale);
  const a = one.data?.a ?? null;
  const canJudge = a !== null && a.myTurn && canWriteVouchers(session);
  return (
    <Screen refreshing={one.refreshing} onRefresh={one.refresh} footer={canJudge ? <Button title="判定する" onPress={() => openJudge(a.id)} /> : undefined}>
      <Stack.Screen options={{ title: '申請の詳細' }} />
      <VouchersNote />
      <VouchersLoaded data={one.data} failure={one.failure} loading={one.loading} onRetry={one.reload}>
        {({ a: found }) =>
          found ? (
            <>
              <AmountHead label="金券使用額" amount={found.amount}>
                <StatusBadge status={found.status} />
              </AmountHead>
              <MyPart a={found} />
              <ApplyBody a={found} />
            </>
          ) : (
            <Empty text="申請が見つかりませんでした。" />
          )
        }
      </VouchersLoaded>
    </Screen>
  );
}
