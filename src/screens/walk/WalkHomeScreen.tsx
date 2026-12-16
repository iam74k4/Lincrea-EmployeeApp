// Walk the Talk の最初の画面: WTT の基本ポイント（ランキングはボーナスを足すので、数が違う）・目標・累計・全社員の平均、いまいる所と次の目的地（写真つき）、各画面への入口。
// 数字はページと同じ SQL で読む（src/server/ezcraft/walk.ts）。戻ってきたら読み直す（歩数や目標を変えたあと）。
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Button, Empty, Loaded, Row, Screen, Section } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { sizes, useColors } from '../../core/theme';
import { useSignedInSession } from '../../session/SessionContext';
import { arrivalText, comma, currentWalkWeek, rankingClosed } from '../../walk/walkRules';
import { loadArrivalImage, loadWalkHome, NotAWalkerError } from '../../walk/walkSource';

export function WalkHomeScreen() {
  const session = useSignedInSession();
  const c = useColors();
  const home = useServerData(
    async (signal) => {
      try {
        return { found: await loadWalkHome(session, todayString(), { signal }) };
      } catch (e) {
        if (e instanceof NotAWalkerError) return { found: null };
        throw e;
      }
    },
    [session],
  );
  useReloadOnFocus(home.reloadIfStale);

  const found = home.data?.found ?? null;
  const place = found ? arrivalText(found.arrivals, found.totalSteps) : null;
  const code = place?.current?.code ?? '';
  // 写真は、いまいる所の印ごとに持つ（印が変わったら、前の写真は出さない）
  const [shot, setShot] = useState<{ code: string; uri: string | null } | null>(null);
  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    // 読めなかったときは写真を出さない（止めたあとの結果は捨てる）
    loadArrivalImage(session, code, { signal: controller.signal }).then(
      (uri) => {
        if (!controller.signal.aborted) setShot({ code, uri });
      },
      () => {
        if (!controller.signal.aborted) setShot({ code, uri: null });
      },
    );
    return () => controller.abort();
  }, [session, code]);
  const photo = code && shot?.code === code ? shot.uri : null;

  return (
    <Screen refreshing={home.refreshing} onRefresh={home.refresh}>
      <Loaded data={home.data} failure={home.failure} loading={home.loading} onRetry={home.reload}>
        {({ found: h }) => {
          if (!h) return <Empty text="ユーザーデータが見つかりませんでした。" />;
          const closed = rankingClosed(new Date(), h.admin);
          const week = currentWalkWeek(todayString());
          return (
            <>
              <View style={[styles.head, { backgroundColor: c.card }]} accessible accessibilityLabel={`WTT 基本ポイント ${comma(Math.floor(h.point))}`}>
                <Text style={[styles.headLabel, { color: c.textSecondary }]}>WTT 基本ポイント</Text>
                <Text style={[styles.headValue, { color: c.text }]}>{comma(Math.floor(h.point))}</Text>
              </View>
              <Section>
                <Row first label="1日の目標歩数" value={`${comma(h.dailyGoal)}歩`} />
                <Row label="累計歩数" value={`${comma(h.totalSteps)}歩`} />
                <Row label="リンクレア社員の1日の平均歩数" value={`${comma(Math.floor(h.averageSteps))}歩`} />
              </Section>
              {place && (place.current || place.message) ? (
                <View style={[styles.place, { backgroundColor: c.card }]}>
                  {photo ? <Image source={{ uri: photo }} style={styles.photo} resizeMode="cover" accessibilityLabel={place.current?.place} /> : null}
                  <View style={styles.placeText}>
                    {place.current ? <Text style={[styles.placeNow, { color: c.text }]}>現在は{place.current.place}です。</Text> : null}
                    {place.message ? <Text style={[styles.placeNext, { color: c.textSecondary }]}>{place.message}</Text> : null}
                  </View>
                </View>
              ) : null}
              {/* 押すと今週の入力が開く（期間の外は、歩数の記録を開く） */}
              <Button
                title={week ? '今週の歩数を入力' : '歩数の記録を見る'}
                onPress={() => (week ? router.push({ pathname: '/walk/week', params: { week: String(week) } }) : router.push('/walk/steps'))}
              />
              <Section footer={closed ? '最終発表は納会までのお楽しみ！！' : 'ボーナスポイント（運・LINGAGE）は、ランキングで足して出します。'}>
                <Row first label="歩数の記録" detail="週ごとの歩数と、ほかの週の入力" onPress={() => router.push('/walk/steps')} />
                <Row label="目標歩数の設定" onPress={() => router.push('/walk/goal')} />
                <Row label="ランキング" detail={closed ? '発表までお待ちください' : undefined} disabled={closed} onPress={closed ? undefined : () => router.push('/walk/ranking')} />
              </Section>
            </>
          );
        }}
      </Loaded>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { borderRadius: sizes.cardRadius, padding: 16, gap: 4, alignItems: 'center' },
  headLabel: { fontSize: 14 },
  headValue: { fontSize: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  place: { borderRadius: sizes.cardRadius, overflow: 'hidden' },
  photo: { width: '100%', aspectRatio: 16 / 9 },
  placeText: { padding: 16, gap: 6 },
  placeNow: { fontSize: 17, fontWeight: '600' },
  placeNext: { fontSize: 15 },
});
