// 時間割（空き状況・会議室の 1 日）の上でする操作を、2 つの画面で同じにするためにまとめる:
//   - 時間を選ぶ（DayGrid の枠と、下の帯 SelectionBar）。開いたまま時刻が進み、選んだ時間の始まりが過ぎたら、いまの時刻より後に寄せる。
//     会議室が 2 つ以上なら、下の帯の会議室を押して、時間はそのままに会議室を選び直せる（RoomPickSheet。予約を変えているときも）
//   - 下の帯の「予約する」で、予約のシート（QuickBookSheet）。予約したら時間割に出し、下に「予約しました」と「取り消す」
//   - 予約の箱を押すと、詳細のシート（ReservationSheet）。「取消」で取り消し、「変更」で、その予約を時間割の上で変える:
//     予約を時間割から外して枠にし（つまみ・下の帯・長押しで動かす。ほかの所をタップすると、長さを保ってそこへ）、下の帯は「〇〇」を変更・「変更する」。
//     「変更する」で、件名・種別を直せる変更のシート。変えたら、下に「予約を変更しました」と「元に戻す」。
//     時間割の上で変えられない予約（使用中・15 分刻みでない・予約できる時間の外 など: movableOnGrid）は、予約の変更の画面を開く
//   - changeId（予約一覧の「変更」から会議室の 1 日を開いたとき）: その日を読めたら一度だけ、その予約を時間割の上で変え始める
//     （そのあいだに使用中になった など、時間割の上で変えられなければ詳細のシート。見つからなければ何もしない）
// 画面は、返す reservations（変えている予約を外したもの）と grid を DayGrid に渡し、overlay を時間割の上（画面の終わり）に置く。
// 日・拠点を変えたら clear（選んだ時間も、変えている途中も消す）。
import { useMemo, useState, type ReactNode } from 'react';

import type { Reservation, Room, RoomRules } from '../../models/rooms';
import { isBookable, keepAhead, movableOnGrid } from '../../rooms/roomRules';
import { SELECTION_BAR_SPACE, SelectionBar, type GridSelection } from './DayGrid';
import { bookedOf, DoneToast, QuickBookSheet, type Done, type QuickBookItem } from './QuickBook';
import { ReservationSheet } from './ReservationSheet';
import { RoomPickSheet } from './RoomPick';
import { openEditReservation, openNewReservation, useSheetItem } from './roomParts';

export function useDayActions({
  rooms,
  siteName,
  date,
  rules,
  now,
  bookable,
  reservations,
  reload,
  bottom,
  changeId,
}: {
  /** 時間割に並べる会議室 */
  rooms: readonly Room[];
  /** 拠点の名前（取消の確かめに出す） */
  siteName: string;
  date: string;
  rules: RoomRules;
  /** 今日ならいまの時刻（分）。ほかの日は null */
  now: number | null;
  /** この日に予約できるか（canBookOn。見るだけの会議室の 1 日は false） */
  bookable: boolean;
  /** その日の予約（読めていなければ null） */
  reservations: Reservation[] | null;
  /** その日の予約を読み直す */
  reload: () => void;
  /** 画面の下からの高さ（下のタブ・ホームバーの分） */
  bottom: number;
  /** 開いたときに変え始める予約（予約一覧の「変更」から） */
  changeId?: string;
}) {
  const [chosen, setChosen] = useState<GridSelection | null>(null);
  /** 時間割の上で変えている予約 */
  const [editing, setEditing] = useState<Reservation | null>(null);
  /** 予約・変更・取消のあとの知らせ（key は、出し直すたびに替える） */
  const [done, setDone] = useState<{ done: Done; key: number } | null>(null);
  const [barHeight, setBarHeight] = useState(SELECTION_BAR_SPACE);
  const quick = useSheetItem<QuickBookItem>();
  const detail = useSheetItem<Reservation>();
  const roomPick = useSheetItem<GridSelection>();
  /** まだ変え始めていない、開いたときの予約（その日を読めたら null にする） */
  const [toChange, setToChange] = useState(changeId ?? null);

  const kept = chosen && bookable ? keepAhead(chosen, rules, now) : null;
  const selection = chosen && kept ? { ...chosen, ...kept } : null;
  // 枠が消えたら（時刻が進んだ・予約できない日 など）、変えている予約も時間割に戻す
  const changing = selection ? editing : null;
  const changingId = changing?.id ?? null;
  const shown = useMemo(() => (changingId && reservations ? reservations.filter((r) => r.id !== changingId) : reservations), [reservations, changingId]);

  /** 時間を選ぶ（消すと、変えている途中もやめる）。選んだら、前の知らせは消す（帯と重なるので） */
  const select = (s: GridSelection | null) => {
    setChosen(s);
    if (s) setDone(null);
    else setEditing(null);
  };
  const tell = (next: Done) => setDone((prev) => ({ done: next, key: (prev?.key ?? 0) + 1 }));

  /** 予約の箱を押した: 詳細のシート（ほかの予約を変えている途中なら、やめる） */
  const open = (r: Reservation) => {
    if (changing) select(null);
    detail.show(r);
  };

  const movable = (r: Reservation) => {
    const room = rooms.find((x) => x.id === r.roomId);
    return bookable && room !== undefined && isBookable(room) && movableOnGrid(r, rules, now);
  };
  /** 予約を時間割から外して枠にする */
  const startChange = (r: Reservation) => {
    setEditing(r);
    setChosen({ roomId: r.roomId, start: r.start, end: r.end });
    setDone(null);
  };
  /** 詳細のシートの「変更」（シートを閉じ終えてから）: 時間割の上で変えるか、予約の変更の画面を開く */
  const change = (r: Reservation) => {
    if (movable(r)) startChange(r);
    else openEditReservation(r.id);
  };

  // 開いたときの予約: その日を読めたら一度だけ（描くあいだに決める。この画面の状態だけを変え、画面は移らない）
  if (toChange !== null && reservations) {
    setToChange(null);
    const r = reservations.find((x) => x.id === toChange);
    if (r && movable(r)) startChange(r);
    else if (r) detail.show(r);
  }

  const overlay: ReactNode = (
    <>
      {selection ? (
        <SelectionBar
          selection={selection}
          rooms={rooms}
          reservations={shown ?? []}
          date={date}
          rules={rules}
          now={now}
          bottom={bottom}
          onChange={select}
          onBook={(at) => quick.show({ at, editing: changing })}
          onClear={() => select(null)}
          onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}
          heading={changing ? `「${changing.title}」を変更` : undefined}
          action={changing ? '変更する' : undefined}
          clearLabel={changing ? '変更をやめる' : undefined}
          onPickRoom={rooms.length > 1 ? () => roomPick.show(selection) : undefined}
        />
      ) : done ? (
        <DoneToast key={done.key} done={done.done} bottom={bottom} onDone={() => setDone(null)} onChanged={reload} />
      ) : null}
      <QuickBookSheet
        item={quick.item}
        open={quick.open}
        round={quick.round}
        rooms={rooms}
        date={date}
        rules={rules}
        reservations={reservations}
        onClose={quick.close}
        onDone={(d) => {
          quick.close();
          select(null);
          tell(d);
          reload();
        }}
        onFailed={reload}
        onMore={(d) => {
          const r = quick.item?.editing ?? null;
          select(null);
          if (d.start === null || d.end === null) return;
          const at = { roomId: d.roomId, start: d.start, end: d.end, title: d.title, kindId: d.kindId };
          if (r) openEditReservation(r.id, at);
          else openNewReservation({ ...at, date: d.date });
        }}
      />
      <RoomPickSheet
        item={roomPick.item}
        open={roomPick.open}
        rooms={rooms}
        reservations={shown ?? []}
        date={date}
        onPick={(roomId) => {
          roomPick.close();
          if (selection) select({ ...selection, roomId });
        }}
        onClose={roomPick.close}
      />
      <ReservationSheet
        item={detail.item}
        open={detail.open}
        rooms={rooms}
        siteName={siteName}
        onClose={detail.close}
        onChange={change}
        onCancelled={(r) => {
          detail.close();
          tell({ kind: 'cancelled', at: bookedOf(r, rooms) });
          reload();
        }}
      />
    </>
  );

  return {
    /** 時間割に渡す予約（変えている予約は外す。枠がその代わり） */
    reservations: shown,
    selection,
    grid: {
      selection,
      changing: changing !== null,
      onSelect: select,
      onBook: (at: GridSelection) => quick.show({ at, editing: changing }),
      onOpen: open,
      bottomSpace: bottom + (selection ? barHeight + 8 : 0) + 16,
    },
    clear: () => select(null),
    overlay,
  };
}
