// 金券（L-Connec+）の最初の画面: 所有金券（有効期限ごと）・金券をわたす／精算申請・判定待ちの件数・履歴。
// 履歴の申請・受け渡しは、選ぶと詳細を開く。金券をわたす・精算申請は L-Connec+ に送る（審査用のデモは見本だけを変える）。
import { router } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Button, CardList, Empty, Row, Section } from '../../components/ui/kit';
import { useMoreItems } from '../../components/ui/useMoreItems';
import { dateLabel } from '../../core/calendar';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import type { VoucherHistory, VoucherLot } from '../../models/vouchers';
import { useSignedInSession } from '../../session/SessionContext';
import { expiresSoon, totalOf, yen } from '../../vouchers/voucherRules';
import { canWriteVouchers, loadMoreHistory, loadVoucherHome } from '../../vouchers/vouchersSource';
import { HistoryRow, Pair, VouchersLoaded, VouchersNote } from './voucherParts';

const keyOf = (h: VoucherHistory) => h.id;

export function VouchersScreen() {
  const session = useSignedInSession();
  const home = useServerData((signal) => loadVoucherHome(session, { signal }), [session]);
  // わたす・申請・判定から戻ったら、残りと履歴を読み直す
  useReloadOnFocus(home.reloadIfStale);
  // 履歴は、下まで送ると続きを読む（Web 版と同じ）
  const more = useMoreItems(home.data?.history ?? null, useCallback((offset: number) => loadMoreHistory(session, offset), [session]));
  const renderItem = useCallback((h: VoucherHistory, first: boolean) => <HistoryRow h={h} first={first} />, []);
  return (
    <CardList
      items={more.items}
      onEndReached={() => void more.loadNext()}
      loadingMore={more.loadingMore}
      keyExtractor={keyOf}
      renderItem={renderItem}
      title="履歴"
      refreshing={home.refreshing}
      onRefresh={home.refresh}
      header={
        <>
          <VouchersNote />
          <VouchersLoaded data={home.data} failure={home.failure} loading={home.loading} onRetry={home.reload}>
            {(d) => (
              <>
                <Balance lots={d.lots} />
                {canWriteVouchers(session) ? (
                  <Pair>
                    <Button title="金券をわたす" kind="secondary" onPress={() => router.push('/vouchers/give')} disabled={d.lots.length === 0} />
                    <Button title="精算申請" kind="secondary" onPress={() => router.push('/vouchers/new')} />
                  </Pair>
                ) : null}
                <Section title="承認">
                  <Row first label="判定待ち" value={`${d.pending}件`} onPress={() => router.push('/vouchers/approvals')} />
                </Section>
                {d.history.length === 0 ? <Empty text="履歴はありません" /> : null}
              </>
            )}
          </VouchersLoaded>
        </>
      }
    />
  );
}

/** 所有金券: 合計と、有効期限ごとの残り（期限の近いものに札） */
function Balance({ lots }: { lots: readonly VoucherLot[] }) {
  const c = useColors();
  const today = todayString();
  const total = totalOf(lots);
  return (
    <Section title="所有金券">
      <View style={styles.total} accessible accessibilityLabel={`合計、${yen(total)}円`}>
        <Text style={[styles.totalLabel, { color: c.textSecondary }]}>合計</Text>
        <View style={styles.totalAmount}>
          <Text style={[styles.big, { color: c.text }]}>{yen(total)}</Text>
          <Text style={[styles.yen, { color: c.text }]}>円</Text>
        </View>
      </View>
      {lots.length === 0 ? (
        <Row label="所有金券はありません" />
      ) : (
        lots.map((lot) => (
          <Row
            key={lot.expire}
            label={`${yen(lot.amount)}円`}
            detail={`有効期限 ${dateLabel(lot.expire)}`}
            trailing={expiresSoon(lot, today) ? <Badge text="期限間近" tone="wait" /> : undefined}
            spoken={`${yen(lot.amount)}円、有効期限 ${dateLabel(lot.expire)}${expiresSoon(lot, today) ? '、期限間近' : ''}`}
          />
        ))
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  total: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 14 },
  totalLabel: { fontSize: 13 },
  totalAmount: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  big: { fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  yen: { fontSize: 17, fontWeight: '600' },
});
