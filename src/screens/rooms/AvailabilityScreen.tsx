// 空き状況: 拠点と日を選び、会議室ごとの列に 1 日の予約を並べる（Google カレンダーの日の表示のような時間割。DayGrid）。
// 空いている所をタップ（か長押し）すると時間を選べ（つまみか下の帯で長さ・時間を変え、枠を長押しして別の時間・会議室へ動かせる。下の帯で会議室も選び直せる）、
// 「予約する」で、画面を移らずに件名を入れて予約するシートを開く（QuickBook。詳細も入れるときは、新規予約の画面へ）。
// 予約の箱を押すと、詳細のシート（取消・変更。変更は時間割の上で時間を動かす）。操作はみな DayActions（会議室の 1 日と同じ）。
// 会議室の名前を押すと、その会議室の 1 日。見るだけの会議室（予約の権限がない）は「閲覧のみ」と出し、列を薄く塗る。
// 下に引くと、会議室とその日の予約を読み直す。日・拠点を変えても時間割は残し、見ていた位置のまま読み込む。
// 開いたままでも、分が替わるたびに、いまの時刻（赤い線・過ぎた時間・予約できるか・選んだ時間）を進める。
import { useContext, useMemo, useState } from 'react';

import { BottomBarSpace, Screen, Segmented } from '../../components/ui/kit';
import type { Room, RoomRules, RoomSite } from '../../models/rooms';
import { loadSiteDay } from '../../rooms/roomsSource';
import { DayBoard, useDayBoard } from './DayBoard';
import { lastSiteId, openRoomDay, rememberSite, RoomsLoaded, RoomsNote, useRoomsBase } from './roomParts';

export function AvailabilityScreen() {
  const base = useRoomsBase();
  if (base.data) return <SiteDay sites={base.data.sites} rooms={base.data.rooms} rules={base.data.rules} refreshBase={base.refresh} />;
  return (
    <Screen refreshing={base.refreshing} onRefresh={base.refresh}>
      <RoomsNote />
      <RoomsLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => null}
      </RoomsLoaded>
    </Screen>
  );
}

function SiteDay({ sites, rooms, rules, refreshBase }: { sites: RoomSite[]; rooms: Room[]; rules: RoomRules; refreshBase: () => void }) {
  const bar = useContext(BottomBarSpace);
  const [siteId, setSiteId] = useState(() => lastSiteId(sites));
  const siteRooms = useMemo(() => rooms.filter((r) => r.siteId === siteId), [rooms, siteId]);
  const board = useDayBoard({ rooms: siteRooms, siteName: sites.find((s) => s.id === siteId)?.name ?? '', rules, load: loadSiteDay, target: siteId, bottom: bar });

  return (
    <DayBoard
      board={board}
      rooms={siteRooms}
      rules={rules}
      beforeDay={
        sites.length > 1 ? (
          <Segmented
            items={sites.map((s) => ({ key: s.id, label: s.name }))}
            value={siteId}
            onChange={(id) => {
              rememberSite(id);
              setSiteId(id);
              board.actions.clear();
            }}
          />
        ) : null
      }
      onOpenRoom={(roomId) => openRoomDay(roomId, board.date)}
      onRefresh={() => {
        refreshBase();
        board.day.refresh();
      }}
    />
  );
}
