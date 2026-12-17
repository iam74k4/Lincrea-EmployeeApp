// 自分の予約の一覧（今後・過去）。行を押すと、時間割と同じ予約の詳細のシート（ReservationSheet。画面は移らない）。
// シートの会議室の行で、その会議室のその日の時間割へ。「変更」で、その会議室の 1 日を、時間割の上で変える途中から開く
// （時間割の上で変えられない予約〔使用中・15 分刻みでない など: changeableOnDay〕は、予約の変更の画面）。
// 「取消」は確かめてから取り消し、一覧を読み直して、下に「予約を取り消しました」（時間割と同じ知らせ）。
// 上に、チェックイン・利用確認を待っている予約（CheckinList。CoCoToru の「リマインド・チェックイン一覧」）を出す。
// チェックインは予約の開始の時刻に出て、答えないと数分で自動で取り消されるので、アプリに戻ったときと、自分の予約が始まってから
// しばらくのあいだ（毎分）も読み直す（useCheckinWatch）。
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { BottomBarSpace, CardList, Empty, Row, Segmented } from '../../components/ui/kit';
import { ScreenVisible, useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import type { Reservation, Room, RoomSite } from '../../models/rooms';
import { changeableOnDay, checkinDue, isPast, isRoomDay, rangeText } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadCheckins, loadMyReservations, type RoomsBase } from '../../rooms/roomsSource';
import { useSignedInSession } from '../../session/SessionContext';
import { CheckinList } from './CheckinList';
import { bookedOf, DoneToast, type Done } from './QuickBook';
import { ReservationSheet } from './ReservationSheet';
import { openEditReservation, openRoomDay, RoomsLoaded, RoomsNote, shortDay, useRoomsBase, useSheetItem } from './roomParts';

type When = 'next' | 'past';

export function MyReservationsScreen() {
  const session = useSignedInSession();
  const base = useRoomsBase();
  const mine = useServerData((signal) => loadMyReservations(session, { signal }), [session]);
  useReloadOnFocus(mine.reloadIfStale);
  // チェックイン・利用確認（時刻が来ると出るので、画面に戻るたびに古ければ読み直す。アプリに戻ったときと、予約が始まったときも）
  const checkins = useServerData((signal) => loadCheckins(session, { signal }), [session]);
  useReloadOnFocus(checkins.reloadIfStale);
  useCheckinWatch(mine.data, checkins.reload, mine.reloadIfStale);
  const bar = useContext(BottomBarSpace);
  const [when, setWhen] = useState<When>('next');
  const detail = useSheetItem<Reservation>();
  /** 取り消したあとの知らせ（key は、出し直すたびに替える） */
  const [done, setDone] = useState<{ done: Done; key: number } | null>(null);
  const today = todayString();

  const loaded = useMemo(() => (base.data && mine.data ? { base: base.data, list: mine.data } : null), [base.data, mine.data]);
  const items = useMemo(() => {
    if (!mine.data) return [];
    const now = new Date();
    const list = mine.data.filter((r) => (when === 'past') === isPast(r, today, now));
    // 過去は新しい順
    return when === 'past' ? [...list].reverse() : list;
  }, [mine.data, when, today]);

  const show = detail.show;
  const renderItem = useCallback((r: Reservation, first: boolean) => <ReservationRow r={r} base={base.data} first={first} onPress={show} />, [base.data, show]);

  const rooms = base.data?.rooms ?? [];
  const shown = detail.item;
  const room = shown ? rooms.find((x) => x.id === shown.roomId) : undefined;
  const siteName = base.data?.sites.find((s) => s.id === room?.siteId)?.name ?? '';
  // 土日・祝日の予約（CoCoToru の API などで入ったもの）は、会議室の 1 日を開かない（その日は時間割に出さないため）
  const canOpenDay = shown !== null && room !== undefined && base.data !== null && isRoomDay(shown.date, base.data.rules);

  /** シートの「変更」（シートを閉じ終えてから）: 会議室の 1 日を、時間割の上で変える途中から開くか、予約の変更の画面を開く */
  const change = (r: Reservation) => {
    const rules = base.data?.rules;
    if (rules && changeableOnDay(r, rooms.find((x) => x.id === r.roomId), rules, todayString(), new Date())) openRoomDay(r.roomId, r.date, r.id);
    else openEditReservation(r.id);
  };

  const failure = base.failure ?? mine.failure;
  return (
    <View style={styles.fill}>
      <CardList
        items={items}
        keyExtractor={(r) => r.id}
        renderItem={renderItem}
        refreshing={mine.refreshing}
        onRefresh={() => {
          base.refresh();
          mine.refresh();
          checkins.reload();
        }}
        title={`${items.length}件`}
        header={
          <>
            <RoomsNote />
            {checkins.data && checkins.data.length > 0 ? (
              <CheckinList
                items={checkins.data}
                onAnswered={() => {
                  checkins.reload();
                  mine.reload();
                }}
              />
            ) : null}
            <Segmented
              items={[
                { key: 'next', label: '今後の予約' },
                { key: 'past', label: '過去の予約' },
              ]}
              value={when}
              onChange={setWhen}
            />
            <RoomsLoaded
              data={loaded}
              failure={failure}
              loading={base.loading || mine.loading}
              onRetry={() => {
                base.reload();
                mine.reload();
                checkins.reload();
              }}
            >
              {() => (items.length === 0 ? <Empty text={when === 'next' ? '今後の予約はありません' : '過去の予約はありません'} /> : null)}
            </RoomsLoaded>
          </>
        }
      />
      {done ? <DoneToast key={done.key} done={done.done} bottom={bar} onDone={() => setDone(null)} onChanged={mine.reload} /> : null}
      <ReservationSheet
        item={shown}
        open={detail.open}
        rooms={rooms}
        siteName={siteName}
        onClose={detail.close}
        onChange={change}
        onCancelled={(r) => {
          detail.close();
          setDone((prev) => ({ done: { kind: 'cancelled', at: bookedOf(r, rooms) }, key: (prev?.key ?? 0) + 1 }));
          mine.reload();
        }}
        onRoomDay={canOpenDay ? (r) => openRoomDay(r.roomId, r.date) : undefined}
      />
    </View>
  );
}

/**
 * チェックインは予約の開始の時刻に一覧に出て、答えないと数分で自動で取り消される（会社の設定では 5 分。src/server/cocotoru/checkin.ts）。
 * 下に引かなくても出るように、読み直す:
 * - アプリに戻ったとき（ロックを解いて開いたときなど）: いつでもチェックインの一覧を読み直す（ほかで入れた・ずらした予約は、
 *   自分の予約の一覧にまだないので、時刻では決めない）。自分の予約は、古ければ読み直す
 * - 画面を開いたまま、自分の予約が始まってから CHECKIN_WATCH_MINUTES 分のあいだ: 分が替わるたび（の少しあと）に読み直す
 * 見えていないタブでは読まない（見えたときに useReloadOnFocus が読む）
 */
function useCheckinWatch(reservations: readonly Reservation[] | null, reloadCheckins: () => void, reloadMineIfStale: () => void) {
  const visible = useContext(ScreenVisible);
  const latest = useRef({ reservations, reloadCheckins, reloadMineIfStale, visible });
  useLayoutEffect(() => {
    latest.current = { reservations, reloadCheckins, reloadMineIfStale, visible };
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const next = () => {
      // 分が替わって 1 秒あと（CoCoToru が開始の時刻にチェックインを出し終えてから）
      timer = setTimeout(() => {
        const { reservations: list, reloadCheckins: reload, visible: shown } = latest.current;
        if (shown && list && checkinDue(list, new Date())) reload();
        next();
      }, 60_000 - (Date.now() % 60_000) + 1_000);
    };
    next();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !latest.current.visible) return;
      latest.current.reloadCheckins();
      latest.current.reloadMineIfStale();
    });
    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, []);
}

function ReservationRow({ r, base, first, onPress }: { r: Reservation; base: RoomsBase | null; first: boolean; onPress: (r: Reservation) => void }) {
  const room: Room | undefined = base?.rooms.find((x) => x.id === r.roomId);
  const site: RoomSite | undefined = base?.sites.find((s) => s.id === room?.siteId);
  const place = [site?.name, room?.name].filter(Boolean).join(' ');
  return (
    <Row
      first={first}
      label={`${shortDay(r.date)}  ${rangeText(r.start, r.end)}`}
      detail={[place, r.title].filter(Boolean).join('・')}
      spoken={`${shortDay(r.date)}、${rangeText(r.start, r.end)}、${place}、${r.title}`}
      onPress={() => onPress(r)}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
