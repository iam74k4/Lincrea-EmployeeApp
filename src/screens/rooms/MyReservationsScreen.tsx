// 自分の予約の一覧（今後・過去）。押すと予約の詳細を開く。
import { useCallback, useMemo, useState } from 'react';

import { CardList, Empty, Row, Segmented } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import type { Reservation, Room, RoomSite } from '../../models/rooms';
import { isPast, rangeText } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadMyReservations, type RoomsBase } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';
import { openReservation, RoomsLoaded, RoomsNote, shortDay, useRoomsBase } from './roomParts';

type When = 'next' | 'past';

export function MyReservationsScreen() {
  const { session } = useSession();
  const base = useRoomsBase();
  const mine = useServerData((signal) => loadMyReservations(session!, { signal }), [session]);
  useReloadOnFocus(mine.reload);
  const [when, setWhen] = useState<When>('next');
  const today = todayString();

  const loaded = useMemo(() => (base.data && mine.data ? { base: base.data, list: mine.data } : null), [base.data, mine.data]);
  const items = useMemo(() => {
    if (!mine.data) return [];
    const now = new Date();
    const list = mine.data.filter((r) => (when === 'past') === isPast(r, today, now));
    // 過去は新しい順
    return when === 'past' ? [...list].reverse() : list;
  }, [mine.data, when, today]);

  const renderItem = useCallback((r: Reservation, first: boolean) => <ReservationRow r={r} base={base.data} first={first} />, [base.data]);

  const failure = base.failure ?? mine.failure;
  return (
    <CardList
      items={items}
      keyExtractor={(r) => r.id}
      renderItem={renderItem}
      refreshing={mine.refreshing}
      onRefresh={() => {
        base.refresh();
        mine.refresh();
      }}
      title={`${items.length}件`}
      header={
        <>
          <RoomsNote />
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
            }}
          >
            {() => (items.length === 0 ? <Empty text={when === 'next' ? '今後の予約はありません' : '過去の予約はありません'} /> : null)}
          </RoomsLoaded>
        </>
      }
    />
  );
}

function ReservationRow({ r, base, first }: { r: Reservation; base: RoomsBase | null; first: boolean }) {
  const room: Room | undefined = base?.rooms.find((x) => x.id === r.roomId);
  const site: RoomSite | undefined = base?.sites.find((s) => s.id === room?.siteId);
  const place = [site?.name, room?.name].filter(Boolean).join(' ');
  return (
    <Row
      first={first}
      label={`${shortDay(r.date)}  ${rangeText(r.start, r.end)}`}
      detail={[place, r.title].filter(Boolean).join('・')}
      spoken={`${shortDay(r.date)}、${rangeText(r.start, r.end)}、${place}、${r.title}`}
      onPress={() => openReservation(r.id)}
    />
  );
}
