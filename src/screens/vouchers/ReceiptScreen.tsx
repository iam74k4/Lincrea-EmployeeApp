// 領収書を大きく見る（申請の詳細・判定から開く）。L-Connec+ の領収書は、画像ならこの画面に出し（押すと端末の標準のプレビューで
// 開き、指で拡大できる）、PDF は端末の標準のプレビューで開く。
// 審査用のデモは、作り物の領収書を描く。何枚もあるときは、下の「前へ」「次へ」で替える。
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Button, Empty, Screen } from '../../components/ui/kit';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';
import { useServerData } from '../../components/ui/useServerData';
import { useWrite } from '../../components/ui/useWrite';
import { useColors } from '../../core/theme';
import type { Receipt } from '../../models/vouchers';
import { useSignedInSession } from '../../session/SessionContext';
import { loadApply, openReceiptFile } from '../../vouchers/vouchersSource';
import { Pair, ReceiptImage, ReceiptPaper, VouchersLoaded } from './voucherParts';

export function ReceiptScreen({ applyId, index }: { applyId: string; index: number }) {
  const session = useSignedInSession();
  // 領収書は、切り替え画面に写さない
  usePrivacyScreen('vouchers-receipt');
  const one = useServerData(async (signal) => ({ a: await loadApply(session, applyId, { signal }) }), [session, applyId]);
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
      <VouchersLoaded data={one.data} failure={one.failure} loading={one.loading} onRetry={one.reload}>
        {() => (receipts[shown] ? <OneReceipt key={receipts[shown].id} r={receipts[shown]} /> : <Empty text="領収書が見つかりませんでした。" />)}
      </VouchersLoaded>
    </Screen>
  );
}

function OneReceipt({ r }: { r: Receipt }) {
  const session = useSignedInSession();
  const c = useColors();
  const { width } = useWindowDimensions();
  const { busy, run } = useWrite();
  if (r.kind === 'sample') {
    return (
      <View style={styles.center}>
        <ReceiptPaper r={r} />
        <Text style={[styles.caption, { color: c.textSecondary }]}>見本の領収書です。</Text>
      </View>
    );
  }
  if (r.pdf) {
    return (
      <View style={styles.center}>
        <Text style={[styles.caption, { color: c.textSecondary }]}>この領収書は PDF です。</Text>
        <Button title="PDF を開く" busy={busy} onPress={() => void run('領収書', () => openReceiptFile(session, r))} />
      </View>
    );
  }
  const side = width - 32;
  return (
    <View style={styles.center}>
      <Pressable
        onPress={() => void run('領収書', () => openReceiptFile(session, r))}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="領収書を拡大して見る"
        style={({ pressed }) => pressed && styles.pressed}
      >
        <ReceiptImage r={r} style={{ width: side, height: side * 1.4, borderRadius: 8 }} fit="contain" />
      </Pressable>
      <Text style={[styles.caption, { color: c.textSecondary }]}>画像を押すと、拡大して見られます。</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 16, paddingTop: 8, paddingHorizontal: 16 },
  caption: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  pressed: { opacity: 0.7 },
});
