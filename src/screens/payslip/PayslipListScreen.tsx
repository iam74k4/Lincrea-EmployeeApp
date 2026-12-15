// 給与・賞与明細の一覧: 年を選び、その年の明細（給与・賞与・SAP・源泉徴収票）を新しい順に並べる。
// 押すと、閲覧パスワードを確かめてから明細を開く（この画面を閉じるまでは聞き直さない）。
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { Badge, Empty, Loaded, Row, Screen, Section } from '../../components/ui/kit';
import { SelectField } from '../../components/ui/pickers';
import { dateLabel } from '../../core/calendar';
import { useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import type { PayslipEntry, PayslipKind } from '../../models/payslip';
import { listTitle } from '../../payslip/payslipRules';
import { isPayslipUnlocked, loadPayslipList, lockPayslips, notePayslipListOpened, payslipYears } from '../../payslip/payslipSource';
import { useSignedInSession } from '../../session/SessionContext';
import { PasswordSheet } from './PasswordSheet';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';

const KIND_BADGE: Record<PayslipKind, string> = { 給与: '給与', 賞与: '賞与', SAP: 'SAP賞与', 源泉: '源泉徴収票' };

export function PayslipListScreen() {
  usePrivacyScreen('payslip-list');
  const session = useSignedInSession();
  const today = todayString();
  const years = payslipYears(today);
  const [year, setYear] = useState(years[0]);
  const list = useServerData((signal) => loadPayslipList(session, year, today, { signal }), [session, year, today]);
  const [asking, setAsking] = useState<PayslipEntry | null>(null);

  useEffect(() => {
    notePayslipListOpened(session);
    return () => lockPayslips();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const show = (e: PayslipEntry) => {
    router.push({ pathname: '/payslip/detail', params: { kind: e.kind, date: e.payDate, raw: e.payDateRaw, title: e.title, year: String(year) } });
  };
  const open = (e: PayslipEntry) => {
    if (isPayslipUnlocked(session)) show(e);
    else setAsking(e);
  };

  return (
    <Screen refreshing={list.refreshing} onRefresh={list.refresh}>
      <Section>
        <SelectField
          first
          label="年"
          value={String(year)}
          options={years.map((y) => ({ value: String(y), label: `${y}年` }))}
          onChange={(v) => setYear(Number(v))}
          placeholder=""
        />
      </Section>
      <Loaded data={list.data} failure={list.failure} loading={list.loading} onRetry={list.reload}>
        {(items) =>
          items.length === 0 ? (
            <Empty text={`${year}年の明細はありません。`} />
          ) : (
            <Section title="明細">
              {items.map((e, i) => {
                const label = listTitle(e.title || e.kind, year);
                // 給与のほか（賞与・SAP・源泉徴収票）は、札で見分けられるようにする（名前に入っていれば、札は重ねない）
                const badge = e.kind === '給与' || label.includes(KIND_BADGE[e.kind]) ? undefined : <Badge text={KIND_BADGE[e.kind]} tone="plain" />;
                return <Row key={`${e.kind}-${e.payDateRaw}-${i}`} first={i === 0} label={label} detail={`支給日 ${dateLabel(e.payDate)}`} trailing={badge} onPress={() => open(e)} />;
              })}
            </Section>
          )
        }
      </Loaded>
      <PasswordSheet
        visible={asking !== null}
        onClose={() => setAsking(null)}
        onUnlocked={() => {
          const e = asking;
          setAsking(null);
          if (e) show(e);
        }}
      />
    </Screen>
  );
}
