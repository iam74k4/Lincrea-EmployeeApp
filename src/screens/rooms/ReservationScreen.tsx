// 予約の詳細。変えられる予約（自分の予約など。会議室の権限による）で、まだ終わっていなければ、変更・取消ができる。
import { router, Stack } from 'expo-router';
import { Children, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Empty, Row, Screen, Section } from '../../components/ui/kit';
import { dateLabel } from '../../components/ui/pickers';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { sizes, useColors } from '../../core/theme';
import type { Reservation } from '../../models/rooms';
import { isPast, isRoomDay, rangeText } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { cancelReservation, loadReservation, type RoomsBase } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';
import { openRoomDay, RoomsLoaded, useRoomsBase } from './roomParts';

const TITLE = '会議室予約';

export function ReservationScreen({ id }: { id: string }) {
  const { session } = useSession();
  const base = useRoomsBase();
  // 見つからなかったとき（取り消された）も、読めたことにする（null のままだと、読み込み中と見分けがつかない）
  const one = useServerData(async (signal) => ({ r: await loadReservation(session!, id, { signal }) }), [session, id]);
  // 変更から戻ったら、変えた内容で出し直す
  useReloadOnFocus(one.reload);
  const { busy, run, guard } = useWrite();
  const loaded = base.data && one.data ? { base: base.data, r: one.data.r } : null;
  const r = loaded?.r ?? null;
  const canChange = r !== null && r.editable && !isPast(r, todayString(), new Date());

  const cancel = async () => {
    if (!r) return;
    const room = base.data?.rooms.find((x) => x.id === r.roomId);
    const site = base.data?.sites.find((s) => s.id === room?.siteId);
    const what = [`${site?.name ?? ''} ${room?.name ?? ''}`.trim(), `${dateLabel(r.date)} ${rangeText(r.start, r.end)}`, r.title].filter(Boolean).join('\n');
    const notes = ['取り消した予約は元に戻せません。', r.repeating ? '繰り返し予約のうち、この予約のみ取り消します。' : null].filter(Boolean).join('\n');
    if (!(await confirm(TITLE, `以下の予約を取り消します。よろしいですか？\n\n${what}\n\n${notes}`, '取消', true))) return;
    if (await run(TITLE, () => cancelReservation(session!, r.id))) {
      await notify(TITLE, '予約を取り消しました。');
      router.back();
    }
  };

  return (
    <Screen
      refreshing={one.refreshing}
      onRefresh={one.refresh}
      footer={
        canChange ? (
          <Buttons>
            <Button title="取消" kind="destructive" onPress={guard(cancel)} busy={busy} />
            <Button title="変更" onPress={() => router.push({ pathname: '/rooms/edit', params: { id: r.id } })} disabled={busy} />
          </Buttons>
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: '予約の詳細' }} />
      <RoomsLoaded
        data={loaded}
        failure={base.failure ?? one.failure}
        loading={base.loading || one.loading}
        onRetry={() => {
          base.reload();
          one.reload();
        }}
      >
        {(l) => (l.r ? <Detail r={l.r} base={l.base} /> : <Empty text="予約が見つかりませんでした（取り消された可能性があります）。" />)}
      </RoomsLoaded>
    </Screen>
  );
}

function Detail({ r, base }: { r: Reservation; base: RoomsBase }) {
  const c = useColors();
  const room = base.rooms.find((x) => x.id === r.roomId);
  const site = base.sites.find((s) => s.id === room?.siteId);
  const past = isPast(r, todayString(), new Date());
  // 土日・祝日の予約（CoCoToru の API などで入ったもの）は、会議室の 1 日を開かない（その日は表示しないため）
  const canOpenDay = room && isRoomDay(r.date, base.rules);
  return (
    <>
      <View style={[styles.head, { backgroundColor: c.card }]} accessible accessibilityLabel={[r.title, r.kind.name, r.repeating ? '繰り返し' : null, past ? '終了' : null].filter(Boolean).join('、')}>
        <View style={styles.badges}>
          <Badge text={r.kind.name} tone="plain" />
          {r.repeating ? <Badge text="繰り返し" tone="plain" /> : null}
          {past ? <Badge text="終了" tone="plain" /> : null}
        </View>
        <Text style={[styles.title, { color: c.text }]}>{r.title}</Text>
      </View>
      <Section>
        <Row first label="日付" value={dateLabel(r.date)} />
        <Row label="時間" value={rangeText(r.start, r.end)} />
        <Row
          label="会議室"
          value={[site?.name, room?.name].filter(Boolean).join(' ')}
          detail={room?.description || undefined}
          onPress={canOpenDay ? () => openRoomDay(room.id, r.date) : undefined}
        />
      </Section>
      <Section>
        <Row first label="主催者" value={r.organizerIsMe ? `${r.organizer.name}（自分）` : r.organizer.name} detail={r.organizer.dept || undefined} />
        {r.attendees.length > 0 ? <Row label="参加者" value={`${r.attendees.length}名`} detail={r.attendees.join('、')} /> : null}
      </Section>
      {r.detail ? (
        <Section title="詳細">
          <Text style={[styles.detail, { color: c.text }]}>{r.detail}</Text>
        </Section>
      ) : null}
    </>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <View style={styles.buttons}>{Children.map(children, (child) => (child ? <View style={styles.button}>{child}</View> : null))}</View>;
}

const styles = StyleSheet.create({
  head: { borderRadius: sizes.cardRadius, padding: 16, gap: 8 },
  badges: { flexDirection: 'row', gap: 6 },
  title: { fontSize: 22, fontWeight: '700' },
  detail: { fontSize: 17, lineHeight: 24, padding: 16 },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1 },
});
