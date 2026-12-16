// 健康診断の最初の画面: 受診年度・予約登録・受診登録・配偶者受診登録・注意書き・お知らせ。
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { Loaded, Note, Row, Screen, Section, Segmented } from '../../components/ui/kit';
import { useServerData, useWithSession, failureOf } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { loadHealthHome, loadMarried } from '../../health/healthSource';
import { useSignedInSession } from '../../session/SessionContext';
import { dateLabel } from '../../core/calendar';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';

export function HealthScreen() {
  usePrivacyScreen('health');
  const session = useSignedInSession();
  const today = todayString();
  const home = useServerData((signal) => loadHealthHome(session, today, { signal }), [session, today]);
  const [chosen, setChosen] = useState<string | null>(null);
  const withSession = useWithSession();
  const [checking, setChecking] = useState(false);

  return (
    <Screen refreshing={home.refreshing} onRefresh={home.refresh}>
      <Loaded data={home.data} failure={home.failure} loading={home.loading} onRetry={home.reload}>
        {(data) => {
          const year = chosen && data.years.includes(chosen) ? chosen : (data.years[0] ?? null);
          const open = (path: '/health/reserve' | '/health/result' | '/health/spouse') => {
            if (!year) {
              Alert.alert('健康診断', '現在有効な年度データがみつかりません。');
              return;
            }
            router.push({ pathname: path, params: { year } });
          };
          const openSpouse = async () => {
            if (!year) return open('/health/spouse');
            if (checking) return;
            setChecking(true);
            try {
              const married = await withSession(() => loadMarried(session, year, today));
              if (married === null) Alert.alert('配偶者受診登録', 'あなたの健診予約・受診データが登録されていません。\n人事総務本部にご確認ください。');
              else if (!married) Alert.alert('配偶者受診登録', '配偶者情報は設定されておりません。');
              else open('/health/spouse');
            } catch (e) {
              Alert.alert('配偶者受診登録', failureOf(e).message);
            } finally {
              setChecking(false);
            }
          };
          // お知らせは、1年より新しいものを 3 件まで（古い知らせが残り続けるため。今のアプリと同じ）
          const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
          const notices = data.notices.filter((n) => !/^\d{4}-\d{2}-\d{2}$/.test(n.date) || n.date >= yearAgo).slice(0, 3);
          return (
            <>
              {data.years.length > 1 && year ? (
                <Section title="受診年度">
                  <Segmented
                    items={data.years.map((y) => ({
                      key: y,
                      label: `${y}年度`,
                    }))}
                    value={year}
                    onChange={setChosen}
                  />
                </Section>
              ) : null}
              <Section title={year ? `${year}年度` : '受診年度'} footer={year ? undefined : '現在有効な年度データがみつかりません。'}>
                <Row first label="予約登録" detail="健診予約の登録・更新・取消" onPress={() => open('/health/reserve')} />
                <Row label="受診登録" detail="受診した日と健診機関の登録・取消" onPress={() => open('/health/result')} />
                <Row label="配偶者受診登録" detail="配偶者の受診の登録" onPress={openSpouse} disabled={checking} />
              </Section>
              <Note text="※健診機関にてご自身で受診料の支払いをされた方は、Spendiaで精算を行ってください。" />
              <Note text="※B健診、C健診を直営健診センター（東中野、西新橋）以外で受診された方、及びA健診を品川オフィス集団健診以外で受診された方は、健診結果票を人事総務本部へ提出してください。" />
              {notices.length > 0 ? (
                <Section title="お知らせ">
                  {notices.map((n, i) => (
                    <Row
                      key={`${n.date}-${i}`}
                      first={i === 0}
                      label={n.text}
                      detail={[n.kind, /^\d{4}-\d{2}-\d{2}$/.test(n.date) ? dateLabel(n.date) : n.date].filter(Boolean).join('　')}
                    />
                  ))}
                </Section>
              ) : null}
            </>
          );
        }}
      </Loaded>
    </Screen>
  );
}
