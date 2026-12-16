// 会議室の時間割の、指の動きの決まり（src/rooms/gridGesture.ts）: タップ・長押し・枠ごとの移動・つまみ・端での横の送り。
// 寸法は、画面と同じもの（src/rooms/gridGeometry.ts）。会議室・予約は作り物。
import type { Reservation, Room, RoomRules } from '../models/rooms';
import { EDGE_ARM, GridGesture, LONG_PRESS, PICK_UP, SLOP, type GridProps, type GridSelection } from '../rooms/gridGesture';
import { COLUMN_HYSTERESIS, edgeScroll, PX, yOf } from '../rooms/gridGeometry';

const rules: RoomRules = { open: 9 * 60, close: 21 * 60, step: 15, maxDays: 365, days: [1, 2, 3, 4, 5] };
const room = (id: string, access: Room['access'] = 'own'): Room => ({ id, siteId: 's', name: `会議室-${id}`, description: '', kinds: [], access });
const reservation = (roomId: string, start: number, end: number): Reservation => ({
  id: `${roomId}-${start}`,
  roomId,
  date: '2026-12-14',
  start,
  end,
  title: '会議',
  detail: '',
  kind: { id: 'internal', name: '社内' },
  organizer: { id: 'p', name: '見本', dept: '' },
  attendees: [],
  mine: false,
  organizerIsMe: false,
  editable: false,
  repeating: false,
  hidden: false,
});

/** 列の幅と、見えている時間割の左端・上端（画面の左上から） */
const W = 100;
const LEFT = 48;
const TOP = 120;
/** 会議室 a・b は予約できる。x は見るだけ */
const ROOMS = [room('a'), room('b'), room('x', 'view')];
/** a の予約: 10:00〜11:00 と 15:00〜16:00 */
const BY_ROOM = new Map([['a', [reservation('a', 10 * 60, 11 * 60), reservation('a', 15 * 60, 16 * 60)]]]);
const t = (h: number, m = 0) => h * 60 + m;

/** 時間割の地の上の位置（地の左上から）に置いた指（横に送っていないとき） */
const at = (x: number, y: number) => ({ nativeEvent: { locationX: x, locationY: y, pageX: x + LEFT, pageY: y + TOP } });
/** 画面の上の位置に動かした指（動かすときは、画面の上の位置だけを読む） */
const page = (x: number, y: number) => ({ nativeEvent: { locationX: 0, locationY: 0, pageX: x + LEFT, pageY: y + TOP } });

/** 画面と同じつなぎ方: 選んだ時間が変わるたびに、update で渡し直す */
function setup(over: Partial<GridProps> = {}) {
  const host = { setDrag: jest.fn(), setBlocked: jest.fn() };
  const feedback = { tick: jest.fn(), thump: jest.fn(), warn: jest.fn() };
  const gesture = new GridGesture(host, feedback);
  const onSelect = jest.fn((s: GridSelection | null) => {
    props = { ...props, selection: s };
    gesture.update(props);
  });
  const onBook = jest.fn();
  const onOpen = jest.fn();
  const scrollTo = jest.fn();
  let props: GridProps = {
    rooms: ROOMS,
    byRoom: BY_ROOM,
    rules,
    now: null,
    bookable: true,
    columnWidth: W,
    viewWidth: 300,
    scrollTo,
    selection: null,
    tapLength: 60,
    onSelect,
    onBook,
    onOpen,
    ...over,
  };
  gesture.update(props);
  gesture.measured(LEFT);
  return { gesture, host, feedback, onSelect, onBook, onOpen, scrollTo, selection: () => props.selection };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('地のタップ', () => {
  test('空いている所を押してすぐ離すと、30 分に切り下げた所から 1 時間の枠を出す', () => {
    const g = setup();
    g.gesture.body.onResponderGrant(at(W + 50, yOf(t(13, 50), rules)));
    g.gesture.body.onResponderRelease();
    expect(g.onSelect).toHaveBeenCalledTimes(1);
    expect(g.onSelect).toHaveBeenCalledWith({ roomId: 'b', start: t(13, 30), end: t(14, 30) });
    expect(g.feedback.tick).toHaveBeenCalledTimes(1);
    expect(g.host.setDrag).not.toHaveBeenCalled();
  });

  test('次の予約までが 1 時間より短ければ、予約の所まで。tapLength を渡すと、その長さ', () => {
    const g = setup();
    g.gesture.body.onResponderGrant(at(50, yOf(t(9, 40), rules)));
    g.gesture.body.onResponderRelease();
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(9, 30), end: t(10) });

    const short = setup({ tapLength: 30 });
    short.gesture.body.onResponderGrant(at(W + 50, yOf(t(13), rules)));
    short.gesture.body.onResponderRelease();
    expect(short.onSelect).toHaveBeenLastCalledWith({ roomId: 'b', start: t(13), end: t(13, 30) });
  });

  test('予約の上・過ぎた時間・見るだけの会議室・予約できない日は、枠を出さない。出ている枠は消す', () => {
    const selection = { roomId: 'b', start: t(13), end: t(14) };
    const tapAt = (g: ReturnType<typeof setup>, x: number, minute: number) => {
      g.gesture.body.onResponderGrant(at(x, yOf(minute, rules)));
      g.gesture.body.onResponderRelease();
    };
    // 予約の上（枠が出ていなければ、何も知らせない）
    const none = setup();
    tapAt(none, 50, t(10, 30));
    expect(none.onSelect).not.toHaveBeenCalled();
    const onReservation = setup({ selection });
    tapAt(onReservation, 50, t(10, 30));
    expect(onReservation.onSelect).toHaveBeenCalledWith(null);
    // 過ぎた時間（今日の 14:00 に、13:00 を押す）
    const past = setup({ selection, now: t(14) });
    tapAt(past, W + 50, t(13));
    expect(past.onSelect).toHaveBeenCalledWith(null);
    // 見るだけの会議室
    const viewOnly = setup({ selection });
    tapAt(viewOnly, W * 2 + 50, t(13));
    expect(viewOnly.onSelect).toHaveBeenCalledWith(null);
    // 予約できない日
    const closed = setup({ selection, bookable: false });
    tapAt(closed, W + 50, t(16));
    expect(closed.onSelect).toHaveBeenCalledWith(null);
    for (const g of [none, onReservation, past, viewOnly, closed]) expect(g.feedback.tick).not.toHaveBeenCalled();
  });

  test('待つあいだに指が SLOP より動けば、タップにも長押しにもしない（スクロールに渡す）。SLOP までなら、タップのまま', () => {
    const moved = setup();
    moved.gesture.body.onResponderGrant(at(W + 50, yOf(t(13), rules)));
    moved.gesture.body.onResponderMove(page(W + 50, yOf(t(13), rules) + SLOP + 1));
    jest.advanceTimersByTime(LONG_PRESS * 2);
    moved.gesture.body.onResponderRelease();
    expect(moved.onSelect).not.toHaveBeenCalled();
    expect(moved.host.setDrag).not.toHaveBeenCalled();

    const still = setup();
    still.gesture.body.onResponderGrant(at(W + 50, yOf(t(13), rules)));
    still.gesture.body.onResponderMove(page(W + 50 + SLOP, yOf(t(13), rules) - SLOP));
    still.gesture.body.onResponderRelease();
    expect(still.onSelect).toHaveBeenCalledWith({ roomId: 'b', start: t(13), end: t(14) });
  });
});

describe('地の長押し', () => {
  test('LONG_PRESS 待つと、刻みに切り下げた所から 1 時間の枠を出して、そのまま持ち上げる（離しても、タップにはしない）', () => {
    const g = setup();
    g.gesture.scrolledY(240);
    g.gesture.body.onResponderGrant(at(W + 50, yOf(t(13, 50), rules)));
    jest.advanceTimersByTime(LONG_PRESS - 1);
    expect(g.onSelect).not.toHaveBeenCalled();
    expect(g.gesture.body.onResponderTerminationRequest()).toBe(true);
    jest.advanceTimersByTime(1);
    expect(g.feedback.thump).toHaveBeenCalledTimes(1);
    expect(g.onSelect).toHaveBeenCalledWith({ roomId: 'b', start: t(13, 45), end: t(14, 45) });
    expect(g.host.setDrag).toHaveBeenCalledWith({ edge: 'move', from: null, top: 240 });
    // 枠を動かしているあいだは、指をスクロールに渡さない
    expect(g.gesture.body.onResponderTerminationRequest()).toBe(false);

    g.gesture.body.onResponderRelease();
    expect(g.host.setDrag).toHaveBeenLastCalledWith(null);
    expect(g.onSelect).toHaveBeenCalledTimes(1);
    expect(g.gesture.body.onResponderTerminationRequest()).toBe(true);
  });

  test('指を離さずに縦に動かすと、枠ごと刻みごとに動く（同じ刻みの中の動きでは、知らせない）', () => {
    const g = setup();
    const y = yOf(t(13, 50), rules);
    g.gesture.body.onResponderGrant(at(W + 50, y));
    jest.advanceTimersByTime(LONG_PRESS);
    g.gesture.body.onResponderMove(page(W + 50, y + 30 * PX));
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'b', start: t(14, 15), end: t(15, 15) });
    expect(g.feedback.tick).toHaveBeenCalledTimes(1);
    g.gesture.body.onResponderMove(page(W + 50, y + 32 * PX));
    expect(g.onSelect).toHaveBeenCalledTimes(2);
    // 予約できる時間の終わりで止まる
    g.gesture.body.onResponderMove(page(W + 50, y + 24 * 60 * PX));
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'b', start: t(20), end: t(21) });
  });

  test('長押しになるまでに動いた分は、枠を動かさない', () => {
    const g = setup();
    const y = yOf(t(13), rules);
    g.gesture.body.onResponderGrant(at(W + 50, y));
    g.gesture.body.onResponderMove(page(W + 50, y + SLOP));
    jest.advanceTimersByTime(LONG_PRESS);
    expect(g.onSelect).toHaveBeenCalledWith({ roomId: 'b', start: t(13), end: t(14) });
    g.gesture.body.onResponderMove(page(W + 50, y + SLOP + 3));
    expect(g.onSelect).toHaveBeenCalledTimes(1);
    g.gesture.body.onResponderMove(page(W + 50, y + SLOP + 15 * PX));
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'b', start: t(13, 15), end: t(14, 15) });
  });

  test('予約の上・見るだけの会議室・予約できない日は、長押ししても枠を出さない', () => {
    const hold = (g: ReturnType<typeof setup>, x: number, minute: number) => {
      g.gesture.body.onResponderGrant(at(x, yOf(minute, rules)));
      jest.advanceTimersByTime(LONG_PRESS);
      g.gesture.body.onResponderRelease();
    };
    const onReservation = setup();
    hold(onReservation, 50, t(10, 30));
    const viewOnly = setup();
    hold(viewOnly, W * 2 + 50, t(13));
    const closed = setup({ bookable: false });
    hold(closed, W + 50, t(13));
    for (const g of [onReservation, viewOnly, closed]) {
      expect(g.onSelect).not.toHaveBeenCalled();
      expect(g.host.setDrag).not.toHaveBeenCalled();
      expect(g.feedback.thump).not.toHaveBeenCalled();
    }
  });

  test('時間割を閉じたあとは、待っていた長押しで枠を出さない', () => {
    const g = setup();
    g.gesture.body.onResponderGrant(at(W + 50, yOf(t(13), rules)));
    g.gesture.dispose();
    jest.advanceTimersByTime(LONG_PRESS);
    expect(g.onSelect).not.toHaveBeenCalled();
    g.gesture.book({ roomId: 'b', start: t(13), end: t(14) });
    expect(g.onBook).not.toHaveBeenCalled();
  });
});

describe('選んだ枠', () => {
  const selection = { roomId: 'a', start: t(13), end: t(14) };

  test('押してすぐ離すと、その時間で予約を開く。予約と重なっていれば開かない', () => {
    const g = setup({ selection });
    g.gesture.draft.onResponderGrant(at(50, 10));
    g.gesture.draft.onResponderRelease();
    expect(g.onBook).toHaveBeenCalledWith(selection);

    const clash = setup({ selection: { roomId: 'a', start: t(14, 30), end: t(15, 30) } });
    clash.gesture.draft.onResponderGrant(at(50, 10));
    clash.gesture.draft.onResponderRelease();
    expect(clash.onBook).not.toHaveBeenCalled();
  });

  test('PICK_UP 待つと持ち上げる（持ち上げる前の所を知らせる）。離しても、予約は開かない', () => {
    const g = setup({ selection });
    g.gesture.scrolledY(80);
    g.gesture.draft.onResponderGrant(at(50, yOf(t(13, 30), rules)));
    jest.advanceTimersByTime(PICK_UP);
    expect(g.feedback.thump).toHaveBeenCalledTimes(1);
    expect(g.host.setDrag).toHaveBeenCalledWith({ edge: 'move', from: selection, top: 80 });
    expect(g.gesture.draft.onResponderTerminationRequest()).toBe(false);
    g.gesture.draft.onResponderRelease();
    expect(g.host.setDrag).toHaveBeenLastCalledWith(null);
    expect(g.onBook).not.toHaveBeenCalled();
    expect(g.onSelect).not.toHaveBeenCalled();
  });

  test('横になぞると、指が隣の列に COLUMN_HYSTERESIS 入ってから、その会議室へ移る（予約と重なる所へも動かせる）', () => {
    const g = setup({ selection: { roomId: 'b', start: t(13), end: t(14) } });
    const y = yOf(t(13, 30), rules);
    g.gesture.draft.onResponderGrant(page(W + 50, y));
    jest.advanceTimersByTime(PICK_UP);
    g.gesture.draft.onResponderMove(page(W - COLUMN_HYSTERESIS + 1, y));
    expect(g.onSelect).not.toHaveBeenCalled();
    g.gesture.draft.onResponderMove(page(W - COLUMN_HYSTERESIS, y));
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(13), end: t(14) });
    expect(g.host.setBlocked).toHaveBeenLastCalledWith(null);
    // a の 15:00〜16:00 の予約の上へ（重なりは、画面が赤く出す）
    g.gesture.draft.onResponderMove(page(50, y + 120 * PX));
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(15), end: t(16) });
  });

  test('見るだけの会議室の列に入ると、選んだ時間は最後に置けた所のまま、灰色の枠だけ知らせる。そこで離すと、戻して知らせる', () => {
    const g = setup({ selection: { roomId: 'b', start: t(13), end: t(14) } });
    const y = yOf(t(13, 30), rules);
    g.gesture.draft.onResponderGrant(page(W + 50, y));
    jest.advanceTimersByTime(PICK_UP);
    g.gesture.draft.onResponderMove(page(W + 50, y + 15 * PX));
    expect(g.selection()).toEqual({ roomId: 'b', start: t(13, 15), end: t(14, 15) });
    g.gesture.draft.onResponderMove(page(W * 2 + 50, y + 30 * PX));
    expect(g.host.setBlocked).toHaveBeenLastCalledWith({ column: 2, start: t(13, 30), end: t(14, 30) });
    expect(g.selection()).toEqual({ roomId: 'b', start: t(13, 15), end: t(14, 15) });
    expect(g.onSelect).toHaveBeenCalledTimes(1);

    g.gesture.draft.onResponderRelease();
    expect(g.feedback.warn).toHaveBeenCalledTimes(1);
    expect(g.host.setBlocked).toHaveBeenLastCalledWith(null);
    expect(g.host.setDrag).toHaveBeenLastCalledWith(null);
    expect(g.selection()).toEqual({ roomId: 'b', start: t(13, 15), end: t(14, 15) });
  });

  test('見るだけの列から予約できる列へ戻れば、そこに置ける（離しても、知らせない）', () => {
    const g = setup({ selection: { roomId: 'b', start: t(13), end: t(14) } });
    const y = yOf(t(13, 30), rules);
    g.gesture.draft.onResponderGrant(page(W + 50, y));
    jest.advanceTimersByTime(PICK_UP);
    g.gesture.draft.onResponderMove(page(W * 2 + 50, y));
    g.gesture.draft.onResponderMove(page(W + 50, y));
    expect(g.host.setBlocked).toHaveBeenLastCalledWith(null);
    g.gesture.draft.onResponderRelease();
    expect(g.feedback.warn).not.toHaveBeenCalled();
    expect(g.selection()).toEqual({ roomId: 'b', start: t(13), end: t(14) });
  });
});

describe('枠の上下のつまみ', () => {
  const selection = { roomId: 'a', start: t(13), end: t(14) };

  test('終わりのつまみ: 刻みごとに動き、次の予約の所で止まる。短くても刻み 1 つ', () => {
    const g = setup({ selection });
    g.gesture.scrolledY(60);
    g.gesture.grab('end');
    expect(g.host.setDrag).toHaveBeenCalledWith({ edge: 'end', from: null, top: 60 });
    g.gesture.dragTo(30 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(13), end: t(14, 30) });
    g.gesture.dragTo(32 * PX);
    expect(g.onSelect).toHaveBeenCalledTimes(1);
    expect(g.feedback.tick).toHaveBeenCalledTimes(1);
    g.gesture.dragTo(600 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(13), end: t(15) });
    g.gesture.dragTo(-600 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(13), end: t(13, 15) });
    g.gesture.endDrag();
    expect(g.host.setDrag).toHaveBeenLastCalledWith(null);
    expect(g.feedback.warn).not.toHaveBeenCalled();
  });

  test('始まりのつまみ: 前の予約の終わりで止まる。動かす幅は、つまみに触れたときの時間から数える', () => {
    const g = setup({ selection });
    g.gesture.grab('start');
    expect(g.host.setDrag).toHaveBeenCalledWith({ edge: 'start', from: null, top: 0 });
    g.gesture.dragTo(-45 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(12, 15), end: t(14) });
    // 触れた所（13:00）から 15 分上（いまの 12:15 からではない）
    g.gesture.dragTo(-15 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(12, 45), end: t(14) });
    g.gesture.dragTo(-600 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'a', start: t(11), end: t(14) });
  });

  test('今日は、いまの時刻（刻みに切り上げ）より前へは動かせない', () => {
    const g = setup({ selection: { roomId: 'b', start: t(13), end: t(14) }, now: t(12, 20) });
    g.gesture.grab('start');
    g.gesture.dragTo(-600 * PX);
    expect(g.onSelect).toHaveBeenLastCalledWith({ roomId: 'b', start: t(12, 30), end: t(14) });
  });

  test('枠がなければ、つまみは何もしない', () => {
    const g = setup();
    g.gesture.grab('end');
    g.gesture.dragTo(30 * PX);
    g.gesture.endDrag();
    expect(g.host.setDrag).not.toHaveBeenCalled();
    expect(g.onSelect).not.toHaveBeenCalled();
  });
});

describe('枠を端へ寄せたときの横の送り', () => {
  /** 会議室 6 つ（見えているのは 3 列。横に 300 まで送れる） */
  const six = ['1', '2', '3', '4', '5', '6'].map((id) => room(id));
  const selection = { roomId: '2', start: t(13), end: t(14) };
  const y = yOf(t(13, 30), rules);
  const pickUp = (x: number) => {
    const g = setup({ rooms: six, byRoom: new Map(), selection });
    g.gesture.draft.onResponderGrant(page(x, y));
    jest.advanceTimersByTime(PICK_UP);
    return g;
  };

  test('右の端に寄せているあいだ、送りきるまで横に送り続け、枠は指の下の会議室へ移っていく', () => {
    const g = pickUp(W + 50);
    g.gesture.draft.onResponderMove(page(290, y));
    // 動かしたときに 1 コマ送る（指の下は 3 列目）
    expect(g.scrollTo).toHaveBeenCalledTimes(1);
    expect(g.scrollTo).toHaveBeenLastCalledWith(edgeScroll(290, 300, 0, 300));
    expect(g.selection()?.roomId).toBe('3');
    jest.runAllTimers();
    expect(g.scrollTo).toHaveBeenLastCalledWith(300);
    expect(g.gesture.scrollX()).toBe(300);
    expect(g.selection()).toEqual({ roomId: '6', start: t(13), end: t(14) });
    // 送りきったら止まる
    const calls = g.scrollTo.mock.calls.length;
    g.gesture.draft.onResponderMove(page(292, y));
    jest.runAllTimers();
    expect(g.scrollTo).toHaveBeenCalledTimes(calls);
  });

  test('枠を動かしているあいだは、遅れて届いた横の位置で戻さない（離したあとは、届いた位置を使う）', () => {
    const g = pickUp(W + 50);
    g.gesture.draft.onResponderMove(page(290, y));
    jest.runAllTimers();
    g.gesture.scrolled(40);
    expect(g.gesture.scrollX()).toBe(300);
    g.gesture.draft.onResponderRelease();
    g.gesture.scrolled(280);
    expect(g.gesture.scrollX()).toBe(280);
  });

  test('指を端から離す・離すと、送るのをやめる', () => {
    const away = pickUp(W + 50);
    away.gesture.draft.onResponderMove(page(290, y));
    away.gesture.draft.onResponderMove(page(200, y));
    jest.runAllTimers();
    // 動かしたときの 1 コマと、端から離れる前に待っていた次のコマまで
    expect(away.scrollTo.mock.calls.length).toBeLessThanOrEqual(2);

    const released = pickUp(W + 50);
    released.gesture.draft.onResponderMove(page(290, y));
    released.gesture.draft.onResponderRelease();
    jest.runAllTimers();
    expect(released.scrollTo).toHaveBeenCalledTimes(1);
  });

  test('持ち上げてから横に EDGE_ARM 動かすまでは、端の近くでも送らない', () => {
    const g = pickUp(290);
    g.gesture.draft.onResponderMove(page(290 + EDGE_ARM - 1, y));
    jest.runAllTimers();
    expect(g.scrollTo).not.toHaveBeenCalled();
    g.gesture.draft.onResponderMove(page(290 - EDGE_ARM, y));
    g.gesture.draft.onResponderMove(page(290, y));
    expect(g.scrollTo).toHaveBeenCalled();
  });
});

describe('読み上げ・予約の箱から', () => {
  test('book は新規予約を、open は予約の詳細を開く', () => {
    const g = setup();
    const span = { roomId: 'b', start: t(13), end: t(14) };
    g.gesture.book(span);
    expect(g.onBook).toHaveBeenCalledWith(span);
    const r = reservation('a', t(10), t(11));
    g.gesture.open(r);
    expect(g.onOpen).toHaveBeenCalledWith(r);
  });
});
