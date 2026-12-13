// 領収書を大きく見る（申請の詳細・判定から開く）。見本は作り物の領収書を描く。
// 何枚もあるときは、下の「前へ」「次へ」で替える。
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Empty, Loaded, Screen } from '../../components/ui/kit';
import { useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import { useSession } from '../../session/SessionContext';
import { loadApply } from '../../vouchers/vouchersSource';
import { Pair, ReceiptPaper } from './voucherParts';

export function ReceiptScreen({ applyId, index }: { applyId: string; index: number }) {
  const { session } = useSession();
  const c = useColors();
  const one = useServerData(async (signal) => ({ a: await loadApply(session!, applyId, { signal }) }), [session, applyId]);
  const [at, setAt] = useState(index);
  const receipts = one.data?.a?.receipts ?? [];
  const count = receipts.length;
  const shown = Math.min(Math.max(at, 0), Math.max(count - 1, 0));
  return (
    <Screen
      footer={
        count > 1 ? (
          <Pair>
            <Button title="前へ" kind="secondary" onPress={() => setAt(shown - 1)} disabled={shown === 0} />
            <Button title="次へ" kind="secondary" onPress={() => setAt(shown + 1)} disabled={shown === count - 1} />
          </Pair>
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: count > 1 ? `領収書（${shown + 1} / ${count}）` : '領収書' }} />
      <Loaded data={one.data} failure={one.failure} loading={one.loading} onRetry={one.reload}>
        {() =>
          receipts[shown] ? (
            <View style={styles.center}>
              <ReceiptPaper r={receipts[shown]} />
              <Text style={[styles.caption, { color: c.textSecondary }]}>見本の領収書です。L-Connec+ と連携すると、添付された画像・PDF を表示します。</Text>
            </View>
          ) : (
            <Empty text="領収書が見つかりませんでした。" />
          )
        }
      </Loaded>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 16, paddingTop: 8 },
  caption: { fontSize: 13, lineHeight: 18, textAlign: 'center', marginHorizontal: 16 },
});
