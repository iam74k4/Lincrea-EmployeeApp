// 住民税の通知書: その年度（6 月より前は前の年）の特別徴収税額の通知書のファイルを並べる。押すと端末のプレビューで開く
// （保存・印刷はプレビューの共有ボタンから）。ページは「通知書を取得する」を押してから読むが、この画面はそれだけの画面なので、開いたら読む。
import { useState } from 'react';
import { Alert } from 'react-native';

import { Empty, Loaded, Note, Row, Screen, Section } from '../../components/ui/kit';
import { useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import type { TaxNoticeFile } from '../../models/payslip';
import { taxNoticeTitle } from '../../payslip/payslipRules';
import { loadTaxNotice, taxNoticeYear } from '../../payslip/payslipSource';
import { fileName, mimeFor, openFile, saveIncoming } from '../../platform/files';
import { useSignedInSession } from '../../session/SessionContext';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';

export function TaxNoticeScreen() {
  usePrivacyScreen('tax-notice');
  const session = useSignedInSession();
  const year = taxNoticeYear(todayString());
  // 通知書がない（null）と、読み込み中（data が null）を分けるため、包んで持つ
  const notice = useServerData(async (signal) => ({ files: await loadTaxNotice(session, year, { signal }) }), [session, year]);
  const [opening, setOpening] = useState<string | null>(null);

  const open = async (f: TaxNoticeFile) => {
    if (opening) return;
    setOpening(f.name);
    try {
      const name = fileName(f.name, f.mimeType, `住民税の通知書 ${year}`);
      const file = await saveIncoming(f.base64, name);
      await openFile(file, name.replace(/\.[a-z0-9]+$/i, ''), mimeFor(name, f.mimeType));
    } catch {
      Alert.alert('開けませんでした', '再度お試しください。');
    } finally {
      setOpening(null);
    }
  };

  return (
    <Screen refreshing={notice.refreshing} onRefresh={notice.refresh}>
      <Loaded data={notice.data} failure={notice.failure} loading={notice.loading} onRetry={notice.reload}>
        {({ files }) =>
          !files || files.length === 0 ? (
            <Empty text={`${year}年度の住民税の通知書は見つかりませんでした。`} />
          ) : (
            <>
              <Section title={`${year}年度`}>
                {files.map((f, i) => (
                  <Row key={`${f.name}-${i}`} first={i === 0} label={taxNoticeTitle(f.name)} detail={kindOf(f.mimeType)} onPress={() => open(f)} disabled={opening !== null && opening !== f.name} />
                ))}
              </Section>
              <Note text="保存や印刷は、開いた画面の共有ボタンから。" />
            </>
          )
        }
      </Loaded>
    </Screen>
  );
}

function kindOf(mime: string): string {
  if (mime === 'application/pdf') return 'PDF';
  if (/zip/.test(mime)) return 'ZIP（圧縮ファイル）';
  return '';
}
