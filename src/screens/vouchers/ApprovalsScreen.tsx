// 承認: 自分が判定する金券精算申請。未判定は選ぶと判定の画面、判定済みは申請の詳細を開く
// （判定は、まだ見本〔審査用のデモ〕だけ。L-Connec+ の申請は、未判定も申請の詳細を開く）。
import { useCallback, useState } from 'react';

import { CardList, Empty, Segmented } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import type { ApprovalItem } from '../../models/vouchers';
import { useSession } from '../../session/SessionContext';
import { canWriteVouchers, loadApprovals } from '../../vouchers/vouchersSource';
import { ApprovalRow, openApply, openJudge, VouchersLoaded, VouchersNote } from './voucherParts';

type Tab = 'pending' | 'decided';
const TABS = [
  { key: 'pending', label: '未判定' },
  { key: 'decided', label: '判定済み' },
] as const;

const keyOf = (item: ApprovalItem) => item.id;

export function ApprovalsScreen() {
  const { session } = useSession();
  const [tab, setTab] = useState<Tab>('pending');
  const decided = tab === 'decided';
  const list = useServerData((signal) => loadApprovals(session!, decided, { signal }), [session, decided]);
  // 判定から戻ったら、判定した申請を判定済みへ移す
  useReloadOnFocus(list.reload);
  const judge = !decided && canWriteVouchers(session!);
  const open = useCallback((item: ApprovalItem) => (judge ? openJudge(item.id) : openApply(item.id)), [judge]);
  const renderItem = useCallback((item: ApprovalItem, first: boolean) => <ApprovalRow item={item} first={first} decided={decided} onOpen={open} />, [decided, open]);
  return (
    <CardList
      items={list.data ?? []}
      keyExtractor={keyOf}
      renderItem={renderItem}
      refreshing={list.refreshing}
      onRefresh={list.refresh}
      header={
        <>
          <VouchersNote />
          <Segmented items={TABS} value={tab} onChange={setTab} />
          <VouchersLoaded data={list.data} failure={list.failure} loading={list.loading} onRetry={list.reload}>
            {(items) => (items.length === 0 ? <Empty text={decided ? '判定済みの申請はありません' : '判定待ちの申請はありません'} /> : null)}
          </VouchersLoaded>
        </>
      }
    />
  );
}
