// 明細の中身（給与・賞与・SAP・源泉徴収票）: 名前・所属・支給日、差引支給額、組ごとの項目と値。
// 閲覧パスワードを確かめていなければ（一覧を通らずに来たとき）、中身を読まない。
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { HiddenWebPage } from '../../components/HiddenWebPage';
import { Button, Empty, Loaded, Note, Row, Screen, Section } from '../../components/ui/kit';
import { dateLabel } from '../../components/ui/pickers';
import { useServerData } from '../../components/ui/useServerData';
import { sizes, useColors } from '../../core/theme';
import type { PayslipEntry } from '../../models/payslip';
import { netPay } from '../../payslip/payslipRules';
import {
  isPayslipUnlocked,
  loadPayslipDetail,
  notePayslipOpened,
  payslipPdfMessage,
  payslipPdfRequest,
  type PayslipPdfRequest,
} from '../../payslip/payslipSource';
import { openFile, saveIncoming } from '../../platform/files';
import { useSession } from '../../session/SessionContext';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';

export function PayslipDetailScreen({ entry, listYear }: { entry: PayslipEntry; listYear: number }) {
  usePrivacyScreen('payslip-detail');
  const { session } = useSession();
  const unlocked = session ? isPayslipUnlocked(session) : false;
  if (!unlocked) {
    return (
      <Screen>
        <Empty text="明細の一覧から開いてください。" />
        <Button title="一覧へ戻る" kind="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }
  return <Detail entry={entry} listYear={listYear} />;
}

function Detail({ entry, listYear }: { entry: PayslipEntry; listYear: number }) {
  const { session } = useSession();
  const c = useColors();
  // 中身がない（null）と、読み込み中（data が null）を分けるため、包んで持つ
  const detail = useServerData(async (signal) => ({ found: await loadPayslipDetail(session!, entry, { signal }) }), [session, entry.kind, entry.payDateRaw]);

  useEffect(() => {
    if (session) notePayslipOpened(session, entry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen refreshing={detail.refreshing} onRefresh={detail.refresh}>
      <Loaded data={detail.data} failure={detail.failure} loading={detail.loading} onRetry={detail.reload}>
        {({ found: d }) => {
          if (!d) return <Empty text="この明細の中身が見つかりませんでした。" />;
          const net = entry.kind === '源泉' ? null : netPay(d.sections);
          return (
            <>
              <View style={[styles.head, { backgroundColor: c.card }]}>
                <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
                  {entry.title || entry.kind}
                </Text>
                <Text style={[styles.sub, { color: c.textSecondary }]}>{entry.kind === '源泉' ? `${entry.payDate.slice(0, 4)}年分` : `支給日 ${dateLabel(entry.payDate)}`}</Text>
                <Text style={[styles.sub, { color: c.textSecondary }]}>{[d.header.dept, d.header.post, d.header.name].filter(Boolean).join('　')}</Text>
                {net ? (
                  <View style={styles.net}>
                    <Text style={[styles.netLabel, { color: c.textSecondary }]}>差引支給額</Text>
                    <Text style={[styles.netValue, { color: c.text }]}>{net}円</Text>
                  </View>
                ) : null}
              </View>
              {d.sections.map((s) => (
                <Section key={s.title} title={s.title}>
                  {s.items.map((item, i) => (
                    <Row key={`${item.label}-${i}`} first={i === 0} label={item.label} value={item.value} />
                  ))}
                </Section>
              ))}
              {session?.demo ? null : <PdfButton entry={entry} listYear={listYear} />}
            </>
          );
        }}
      </Loaded>
    </Screen>
  );
}

/**
 * 「PDF を保存」: 会社のページが作る公式の明細（帳票）を、見えない Web 画面で受け取り、プレビューで出す
 * （共有のボタンから「ファイル」に保存・プリント・送る）。src/server/ezcraft/payslip/payslipPdf.ts
 */
function PdfButton({ entry, listYear }: { entry: PayslipEntry; listYear: number }) {
  const { session } = useSession();
  const [request, setRequest] = useState<PayslipPdfRequest | null>(null);
  // 1 回の「PDF を保存」で、終わりの知らせを 1 回だけ受ける（届いた・作れなかった・時間切れ・画面を閉じた）
  const finished = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finish = () => {
    if (finished.current) return false;
    finished.current = true;
    if (timer.current) clearTimeout(timer.current);
    setRequest(null);
    return true;
  };
  const fail = (message: string) => {
    if (finish()) Alert.alert('PDF を作れませんでした', message);
  };

  // 画面を閉じたら、あとから届いても何もしない
  useEffect(
    () => () => {
      finished.current = true;
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const start = () => {
    if (request || !session) return;
    const next = payslipPdfRequest(session, entry, listYear);
    if (!next) {
      Alert.alert('PDF を作れませんでした', '明細の一覧から開き直してください。');
      return;
    }
    finished.current = false;
    timer.current = setTimeout(() => fail('PDF を時間内に受信できませんでした。通信環境の良い場所で再度お試しください。'), next.timeoutMs);
    setRequest(next);
  };

  const received = async (data: string) => {
    const m = payslipPdfMessage(data);
    if (!m) return;
    if (m.type === 'pdfError') {
      fail(m.message || '明細のページが PDF を作れませんでした。');
      return;
    }
    const name = request?.fileName ?? 'payslip.pdf';
    if (!finish()) return;
    try {
      const file = await saveIncoming(m.base64, name);
      await openFile(file, name.replace(/\.pdf$/i, ''), 'application/pdf');
    } catch (e) {
      Alert.alert('PDF を開けませんでした', e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <Button title={request ? 'PDF を作っています…' : 'PDF を保存'} kind="secondary" onPress={start} disabled={request !== null} />
      <Note text="保存や印刷は、開いた画面の共有ボタンから。" />
      {request ? (
        <HiddenWebPage
          uri={request.uri}
          script={request.script}
          onMessage={received}
          onFailed={() => fail('明細のページを開けませんでした。通信環境の良い場所で再度お試しください。')}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  head: { borderRadius: sizes.cardRadius, padding: 16, gap: 4 },
  title: { fontSize: 20, fontWeight: '700' },
  sub: { fontSize: 14 },
  net: { marginTop: 10, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  netLabel: { fontSize: 14 },
  netValue: { fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
