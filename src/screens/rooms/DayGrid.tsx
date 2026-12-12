// 会議室の 1 日の時間割（Google カレンダーの日の表示のような、縦の時間軸）。
// 会議室ごとに列を並べ（4 室より多いときは横に送る。上の会議室の名前の帯も一緒に動く）、予約を箱で出す（自分の予約は差し色）。
// 空いている所を長押しすると、その時刻から 1 時間（次の予約まで）の枠が出る。指を離さずに動かすと、枠ごと動く。
// 離したあとは、上下のつまみで始まり・終わりを変え、枠を長押しして全体を動かせる（刻みごと。つまみは隣の予約の所で止まる。全体を予約に重ねると赤）。
// 枠を押すか、下の帯（SelectionBar）の「予約する」で、その時間の新規予約を開く。空いている所を押すと、枠を消す。
// スクロールとぶつからないよう、地と枠は、指を止めて待ったときだけ受け取る（待つあいだに指が動けば、スクロールに渡す）。つまみは小さいので、触れたらすぐ受け取る。
// 予約の箱を押すと詳細（中身が公開されていない予約は開けない）。会議室の名前を押すと、その会議室の 1 日。
// 今日は過ぎた時間を薄くし、いまの時刻に赤い線を引き、いまの 1 時間前の所から見せる。過ぎた日は全体を薄くする。
// 見るだけの会議室・予約できない日は、長押ししても枠を出さない（見るだけの会議室は列を薄く塗る）。重なって赤い枠は、押しても予約を開かない。
// 日・拠点を変えても、時間割は作り直さず、見ていた縦・横の位置のまま読み込む（拠点を変えたときは、横は 1 室目から）。
// 読み上げでは、予約の箱と空き時間（押すと、その時間から 1 時間の新規予約）を、列ごとに時刻の順に読める（長押しとつまみは使えないので）。
// 文字を大きくする設定は、MAX_FONT_SCALE 倍まで（箱の高さが決まっているので、それより大きくすると字が切れる）。
// 依存を足さずに、React Native の Responder・PanResponder で書く（swipe.tsx と同じ）。指で枠を動かしているあいだは、縦・横のスクロールを止める。
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type PanResponderInstance,
  type ScrollViewInstance,
} from 'react-native';

import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules } from '../../models/rooms';
import { Icon } from '../../platform/icons';
import { freeSpans, hm, isBookable, overlaps, rangeText, shiftSpan, spanAt } from '../../rooms/roomRules';
import { blockBox, gridHeight, PAD, pointAt, PX, yOf } from './gridGeometry';
import { openReservation, shortDay } from './roomParts';

/** 時間割の上に出す説明（枠を選んでいるときは、ハンドルと移動の説明） */
export function gridHint(selected: boolean): string {
  return selected ? '上下のハンドルで時間を変更し、枠を長押しして移動できます。' : '空いている時間を長押しすると、予約する時間を選択できます。';
}

/** 選んだ時間（会議室と、始まり・終わりの分） */
export type GridSelection = { roomId: string; start: number; end: number };

type Span = { start: number; end: number };
type Edge = 'start' | 'end' | 'move';

/** 左の時刻の幅 */
const GUTTER = 48;
/** 横に送るときの列の幅（3 列半が見えるように。これより細くはしない） */
const MIN_COLUMN = 84;
/** これより多い会議室は、横に送る */
const FIT = 4;
/** 長押しと見なす時間（ミリ秒）: 空いている所（枠を出す。OS の長押しと同じ 0.5 秒）と、選んだ枠（動かす） */
const LONG_PRESS = 500;
const PICK_UP = 300;
/** 長押しを待つあいだに指が動いてよい幅（これより動けばスクロール。iOS の長押しと同じ） */
const SLOP = 10;
/** 下の帯の高さ（時間割の下をあける分） */
export const SELECTION_BAR_SPACE = 84;
/** 文字を大きくする設定を、何倍まで映すか */
const MAX_FONT_SCALE = 1.3;
/** 予約の箱の字の大きさと行の高さ（文字を大きくする設定の倍率は、箱で自分でかける） */
const BLOCK_TITLE = { size: 12, line: 15 };
const BLOCK_SUB = { size: 11, line: 14 };

const tick = () => void Haptics.selectionAsync().catch(() => undefined);
const thump = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);

type GridProps = {
  rooms: readonly Room[];
  byRoom: ReadonlyMap<string, Reservation[]>;
  rules: RoomRules;
  now: number | null;
  bookable: boolean;
  columnWidth: number;
  selection: GridSelection | null;
  onSelect: (s: GridSelection | null) => void;
  onBook: (s: GridSelection) => void;
};

/** 指の動き（手の動きの間に描き直さないよう、useState に入れたこのクラスに持つ。描くたびの値は update で受け取る） */
class GridGesture {
  private props: GridProps | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private down = { x: 0, y: 0, pageX: 0, pageY: 0 };
  /** いまの指の縦の位置と、枠を動かし始めた所（長押しになるまでに動いた分は、枠を動かさない） */
  private lastY = 0;
  private anchorY = 0;
  private drag: { roomId: string; origin: Span; edge: Edge; list: Reservation[] } | null = null;
  private current: Span | null = null;
  readonly start: PanResponderInstance;
  readonly end: PanResponderInstance;

  /** setDragging: 指で枠を動かしているあいだ true（縦・横のスクロールを止める） */
  constructor(private readonly setDragging: (v: boolean) => void) {
    this.start = this.handle('start');
    this.end = this.handle('end');
  }

  update(props: GridProps) {
    this.props = props;
  }

  /** 読み上げの空き時間・枠から、新規予約を開く */
  book = (s: GridSelection) => this.props?.onBook(s);

  /** 列の地（空いている所）: 長押しで枠を出す。押しただけなら枠を消す */
  readonly body = this.press(
    LONG_PRESS,
    () => this.longPress(),
    () => {
      if (this.props?.selection) this.props.onSelect(null);
    },
  );

  /** 選んだ枠: 長押しで持ち上げて動かす。押しただけなら新規予約を開く（予約と重なって赤いときは開かない。下の帯の「予約する」と同じ） */
  readonly draft = this.press(
    PICK_UP,
    () => this.pickUp(),
    () => {
      const p = this.props;
      const sel = p?.selection;
      if (!p || !sel) return;
      if ((p.byRoom.get(sel.roomId) ?? []).some((r) => overlaps(r, sel))) return;
      this.book(sel);
    },
  );

  /** 時間割を閉じたとき: 長押しの待ちと、動かしている途中の枠を片付ける（閉じた画面に、あとから枠を出さない） */
  dispose() {
    this.cancelTimer();
    this.drag = null;
    this.props = null;
  }

  /**
   * 指を止めて wait ミリ秒待つと hold、その前に離すと tap。待つあいだに指が SLOP より動けば何もしない
   * （スクロールが指を受け取り、ここは終わる。枠を動かしているあいだは、スクロールに渡さない）
   */
  private press(wait: number, hold: () => void, tap: () => void) {
    return {
      onStartShouldSetResponder: () => true,
      onResponderTerminationRequest: () => this.drag === null,
      onResponderGrant: (e: GestureResponderEvent) => {
        const { locationX, locationY, pageX, pageY } = e.nativeEvent;
        this.down = { x: locationX, y: locationY, pageX, pageY };
        this.lastY = pageY;
        this.cancelTimer();
        this.timer = setTimeout(() => {
          this.timer = null;
          hold();
        }, wait);
      },
      onResponderMove: (e: GestureResponderEvent) => {
        const { pageX, pageY } = e.nativeEvent;
        this.lastY = pageY;
        if (this.timer && (Math.abs(pageX - this.down.pageX) > SLOP || Math.abs(pageY - this.down.pageY) > SLOP)) this.cancelTimer();
        if (this.drag) this.dragTo(pageY - this.anchorY);
      },
      onResponderRelease: () => {
        const tapped = this.timer !== null;
        this.cancelTimer();
        this.endDrag();
        if (tapped) tap();
      },
      onResponderTerminate: () => {
        this.cancelTimer();
        this.endDrag();
      },
    };
  }

  private cancelTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private longPress() {
    const p = this.props;
    if (!p || !p.bookable) return;
    const at = pointAt(this.down.x, this.down.y, p.columnWidth, p.rules);
    const room = p.rooms[at.column];
    if (!room || !isBookable(room)) return;
    const list = p.byRoom.get(room.id) ?? [];
    const span = spanAt(at.minute, list, p.rules, p.now);
    if (!span) return;
    thump();
    this.drag = { roomId: room.id, origin: span, edge: 'move', list };
    this.current = span;
    this.anchorY = this.lastY;
    p.onSelect({ roomId: room.id, ...span });
    this.setDragging(true);
  }

  /** 選んだ枠を持ち上げる（指を離すまで、なぞった分だけ動かす） */
  private pickUp() {
    const sel = this.props?.selection;
    if (!sel) return;
    thump();
    this.drag = { roomId: sel.roomId, origin: { start: sel.start, end: sel.end }, edge: 'move', list: this.props?.byRoom.get(sel.roomId) ?? [] };
    this.current = { start: sel.start, end: sel.end };
    this.anchorY = this.lastY;
    this.setDragging(true);
  }

  private dragTo(dy: number) {
    const d = this.drag;
    const p = this.props;
    if (!d || !p) return;
    const next = shiftSpan(d.origin, d.edge, dy / PX, d.list, p.rules, p.now);
    if (this.current && next.start === this.current.start && next.end === this.current.end) return;
    this.current = next;
    tick();
    p.onSelect({ roomId: d.roomId, ...next });
  }

  private endDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.setDragging(false);
  }

  /** 枠の上下のつまみ（触れたらすぐ受け取り、スクロールを止める） */
  private handle(edge: 'start' | 'end') {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const sel = this.props?.selection;
        if (!sel) return;
        this.drag = { roomId: sel.roomId, origin: { start: sel.start, end: sel.end }, edge, list: this.props?.byRoom.get(sel.roomId) ?? [] };
        this.current = { start: sel.start, end: sel.end };
        this.setDragging(true);
      },
      onPanResponderMove: (_, g) => this.dragTo(g.dy),
      onPanResponderRelease: () => this.endDrag(),
      onPanResponderTerminate: () => this.endDrag(),
    });
  }
}

/**
 * 1 日の時間割。rooms の順に列を並べる（1 室なら画面いっぱい）。
 * onOpenRoom を渡すと、上に会議室の名前の帯を出し、押すとその会議室の 1 日を開く。
 * bookable は、この日に予約できるか（過ぎた日・今日の予約できる時間を過ぎたあとは false）。pastDay は、過ぎた日（全体を薄くする）。
 * bottomSpace は、下にあける高さ（下のタブ・下の帯の分）
 */
export function DayGrid({
  rooms,
  reservations,
  rules,
  now,
  bookable,
  pastDay,
  selection,
  onSelect,
  onBook,
  onOpenRoom,
  refreshing,
  onRefresh,
  loading = false,
  bottomSpace,
}: {
  rooms: readonly Room[];
  reservations: readonly Reservation[];
  rules: RoomRules;
  /** 今日ならいまの時刻（分）。ほかの日は null */
  now: number | null;
  bookable: boolean;
  pastDay: boolean;
  selection: GridSelection | null;
  onSelect: (s: GridSelection | null) => void;
  onBook: (s: GridSelection) => void;
  onOpenRoom?: (roomId: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
  /** 日・拠点を変えて読み込んでいる（予約はまだない。時間割は残したまま、読み込み中を出し、時間を選ばせない） */
  loading?: boolean;
  bottomSpace: number;
}) {
  const c = useColors();
  const { width, fontScale } = useWindowDimensions();
  const scale = Math.min(fontScale, MAX_FONT_SCALE);
  const [dragging, setDragging] = useState(false);
  const [gesture] = useState(() => new GridGesture(setDragging));
  const [scrollX] = useState(() => new Animated.Value(0));
  const horizontal = useRef<ScrollViewInstance>(null);
  const canBook = bookable && !loading;
  // 今日は、いまの 1 時間前の所から見せる（はじめに開いたときだけ）
  const [initialY] = useState(() => (now === null ? 0 : Math.max(0, yOf(Math.min(Math.max(now, rules.open), rules.close) - 60, rules) - PAD)));
  const byRoom = useMemo(() => {
    const m = new Map<string, Reservation[]>();
    for (const r of reservations) {
      const list = m.get(r.roomId);
      if (list) list.push(r);
      else m.set(r.roomId, [r]);
    }
    return m;
  }, [reservations]);

  const count = Math.max(rooms.length, 1);
  const available = width - GUTTER;
  const columnWidth = rooms.length <= FIT ? available / count : Math.max(MIN_COLUMN, available / 3.5);
  const height = gridHeight(rules);
  const hours: number[] = [];
  for (let h = Math.ceil(rules.open / 60) * 60; h <= rules.close; h += 60) hours.push(h);
  const pastTo = pastDay ? rules.close : now !== null ? Math.min(Math.max(now, rules.open), rules.close) : null;
  const nowY = now !== null && now >= rules.open && now <= rules.close ? yOf(now, rules) : null;
  const selectedAt = selection ? rooms.findIndex((r) => r.id === selection.roomId) : -1;
  const clash = selection ? (byRoom.get(selection.roomId) ?? []).some((r) => overlaps(r, selection)) : false;

  useEffect(() => {
    gesture.update({ rooms, byRoom, rules, now, bookable: canBook, columnWidth, selection, onSelect, onBook });
  });
  useEffect(() => () => gesture.dispose(), [gesture]);
  // 拠点を変えたら（会議室が替わったら）、横は 1 室目から（縦の時刻の位置は、そのまま）
  const roomKey = rooms.map((r) => r.id).join(',');
  useEffect(() => {
    horizontal.current?.scrollTo({ x: 0, animated: false });
  }, [roomKey]);

  return (
    <View style={styles.fill}>
      {onOpenRoom ? (
        <View style={[styles.names, { borderBottomColor: c.separator }]}>
          <View style={styles.gutter} />
          <View style={styles.namesClip}>
            <Animated.View style={[styles.row, { transform: [{ translateX: Animated.multiply(scrollX, -1) }] }]}>
              {rooms.map((room) => (
                <RoomName key={room.id} room={room} width={columnWidth} onPress={onOpenRoom} />
              ))}
            </Animated.View>
          </View>
        </View>
      ) : null}
      <ScrollView
        style={styles.fill}
        contentOffset={{ x: 0, y: initialY }}
        scrollEnabled={!dragging}
        contentContainerStyle={{ paddingBottom: bottomSpace }}
        scrollIndicatorInsets={{ bottom: bottomSpace }}
        // 時間を選んでいるあいだは、引っぱって読み直さない（Android は、いちばん上でつまみ・枠を下へ動かすと、読み直しが指を取ってしまう。
        // スクロールを止めても止まらない。iPhone は、スクロールを止めれば引っぱれないので、enabled は見ない）
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} enabled={selection === null && !dragging} />}
      >
        <View style={[styles.row, { height }]}>
          <View style={styles.gutter} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {hours.map((h) => (
              <Text key={h} maxFontSizeMultiplier={1} style={[styles.hour, { top: yOf(h, rules) - 7, color: c.textSecondary }]}>
                {hm(h)}
              </Text>
            ))}
            {nowY !== null ? <View style={[styles.nowDot, { top: nowY - 4, backgroundColor: c.danger }]} /> : null}
          </View>
          <Animated.ScrollView
            ref={horizontal}
            horizontal
            scrollEnabled={!dragging}
            showsHorizontalScrollIndicator={false}
            alwaysBounceHorizontal={false}
            scrollEventThrottle={16}
            onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: true })}
          >
            <View style={{ width: columnWidth * rooms.length, height, backgroundColor: c.card }} {...gesture.body}>
              {hours.map((h) => (
                <View key={h} pointerEvents="none" style={[styles.hourLine, { top: yOf(h, rules), backgroundColor: c.separator }]} />
              ))}
              {rooms.map((room, i) => (
                <Column
                  key={room.id}
                  room={room}
                  left={i * columnWidth}
                  width={columnWidth}
                  first={i === 0}
                  list={byRoom.get(room.id) ?? EMPTY}
                  rules={rules}
                  now={now}
                  bookable={canBook}
                  scale={scale}
                  onBook={gesture.book}
                />
              ))}
              {pastTo !== null && pastTo > rules.open ? (
                <View pointerEvents="none" style={[styles.past, { height: yOf(pastTo, rules), backgroundColor: c.background }]} />
              ) : null}
              {nowY !== null ? <View pointerEvents="none" style={[styles.nowLine, { top: nowY - 1, backgroundColor: c.danger }]} /> : null}
              {selection && selectedAt >= 0 ? (
                <Draft selection={selection} left={selectedAt * columnWidth} width={columnWidth} rules={rules} clash={clash} scale={scale} gesture={gesture} />
              ) : null}
            </View>
          </Animated.ScrollView>
        </View>
      </ScrollView>
      {loading ? (
        <View pointerEvents="none" style={[styles.loading, onOpenRoom ? styles.loadingBelowNames : null]}>
          <ActivityIndicator color={c.textSecondary} accessibilityLabel="読み込み中" />
        </View>
      ) : null}
    </View>
  );
}

const EMPTY: Reservation[] = [];

/** 上の会議室の名前（押すと、その会議室の 1 日） */
function RoomName({ room, width, onPress }: { room: Room; width: number; onPress: (roomId: string) => void }) {
  const c = useColors();
  const viewOnly = !isBookable(room);
  return (
    <Pressable
      onPress={() => onPress(room.id)}
      accessibilityRole="button"
      accessibilityLabel={`${room.name}${viewOnly ? '、閲覧のみ' : ''}`}
      accessibilityHint="この会議室の予約を表示します"
      style={({ pressed }) => [styles.name, { width }, pressed && { backgroundColor: c.pressed }]}
    >
      <Text style={[styles.nameText, { color: c.text }]} numberOfLines={2} maxFontSizeMultiplier={MAX_FONT_SCALE}>
        {room.name}
      </Text>
      {viewOnly ? (
        <Text style={[styles.nameSub, { color: c.textSecondary }]} maxFontSizeMultiplier={MAX_FONT_SCALE}>
          閲覧のみ
        </Text>
      ) : null}
    </Pressable>
  );
}

/** 1 つの会議室の列: 予約の箱と、読み上げ用の空き時間（読み上げで時刻の順に読むよう、時刻の順に並べる） */
const Column = memo(function Column({
  room,
  left,
  width,
  first,
  list,
  rules,
  now,
  bookable,
  scale,
  onBook,
}: {
  room: Room;
  left: number;
  width: number;
  first: boolean;
  list: readonly Reservation[];
  rules: RoomRules;
  now: number | null;
  bookable: boolean;
  scale: number;
  onBook: (s: GridSelection) => void;
}) {
  const c = useColors();
  const viewOnly = !isBookable(room);
  const free = bookable && !viewOnly ? freeSpans(list, rules, now) : [];
  const items = [...free.map((s) => ({ start: s.start, free: s, r: null })), ...list.map((r) => ({ start: r.start, free: null, r }))].sort(
    (a, b) => a.start - b.start || (a.r ? 1 : -1),
  );
  return (
    <View pointerEvents="box-none" style={[styles.column, { left, width }, !first && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.separator }]}>
      {viewOnly ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.viewOnly, { backgroundColor: c.textSecondary }]} /> : null}
      {items.map(({ free: s, r }) => {
        if (s) {
          // 読み上げだけの空き時間（指では押せない。長押しの邪魔をしない）
          return (
            <View
              key={`free-${s.start}`}
              pointerEvents="none"
              accessible
              accessibilityRole="button"
              accessibilityLabel={`${room.name}、空き時間 ${rangeText(s.start, s.end)}`}
              accessibilityHint="この時間から 1 時間の新規予約を作成します"
              accessibilityActions={[{ name: 'activate' }]}
              onAccessibilityAction={(e) => {
                if (e.nativeEvent.actionName === 'activate') onBook({ roomId: room.id, start: s.start, end: Math.min(s.start + 60, s.end) });
              }}
              style={[styles.freeSpot, { top: yOf(s.start, rules), height: yOf(s.end, rules) - yOf(s.start, rules) }]}
            />
          );
        }
        const box = r ? blockBox(r, rules) : null;
        return r && box ? <Block key={r.id} r={r} room={room} top={box.top} height={box.height} scale={scale} /> : null;
      })}
    </View>
  );
});

/** 予約の箱（押すと詳細） */
function Block({ r, room, top, height, scale }: { r: Reservation; room: Room; top: number; height: number; scale: number }) {
  const c = useColors();
  const title = r.hidden ? '非公開の予約' : r.title;
  const who = r.hidden ? null : `${r.organizer.name}${r.organizerIsMe ? '（自分）' : ''}`;
  const spoken = [room.name, rangeText(r.start, r.end), title, r.hidden ? null : r.kind.name, who].filter(Boolean).join('、');
  const color = r.mine ? c.onAccent : c.text;
  const box = height - 2;
  // 文字を大きくしているときは、行の高さもその分だけ高い（入る行の数を、その高さで数える）。字の大きさと行の高さは
  // 倍率をかけて自分で決め、端末には大きくさせない（Android は maxFontSizeMultiplier を行の高さに効かせず、
  // 端末の倍率のままの行の高さになって、数えた行が箱に入らない）
  const titleLine = BLOCK_TITLE.line * scale;
  const showWho = box >= 44 * scale && !!who;
  return (
    <Pressable
      onPress={() => openReservation(r.id)}
      // 中身が公開されていない予約は開けない。指は箱を素通りさせ、下の地が受け取る（箱が受けると、地の長押しが
      // 指の位置を箱から測ってしまい、違う会議室・時刻を選ぶ。予約の上なので、長押ししても何も選ばない）
      disabled={r.hidden}
      pointerEvents={r.hidden ? 'none' : 'auto'}
      accessibilityRole={r.hidden ? 'text' : 'button'}
      accessibilityLabel={spoken}
      // 自分の予約は、白い小さな字が読める濃さの差し色（accentFill）
      style={({ pressed }) => [styles.block, { top: top + 1, height: Math.max(box, 4) }, r.mine && { backgroundColor: c.accentFill }, pressed && styles.pressed]}
    >
      {r.mine ? null : <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.othersFill, { backgroundColor: c.textSecondary }]} />}
      {box >= 14 * scale ? (
        <Text
          style={[styles.blockTitle, { color, fontSize: BLOCK_TITLE.size * scale, lineHeight: titleLine }]}
          allowFontScaling={false}
          numberOfLines={Math.max(1, Math.floor((box - 4) / titleLine) - (showWho ? 1 : 0))}
        >
          {title}
        </Text>
      ) : null}
      {showWho ? (
        <Text
          style={[styles.blockSub, { color, fontSize: BLOCK_SUB.size * scale, lineHeight: BLOCK_SUB.line * scale }]}
          allowFontScaling={false}
          numberOfLines={1}
        >
          {who}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** 選んだ時間の枠と、上下のつまみ（つまみは枠の外にはみ出すので、枠の隣に置く） */
function Draft({
  selection,
  left,
  width,
  rules,
  clash,
  scale,
  gesture,
}: {
  selection: GridSelection;
  left: number;
  width: number;
  rules: RoomRules;
  clash: boolean;
  scale: number;
  gesture: GridGesture;
}) {
  const c = useColors();
  const top = yOf(selection.start, rules);
  const bottom = yOf(selection.end, rules);
  const color = clash ? c.danger : c.accent;
  const range = rangeText(selection.start, selection.end);
  return (
    <>
      <View
        {...gesture.draft}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`選択中の時間 ${range}${clash ? '、重複あり' : ''}`}
        accessibilityHint={clash ? undefined : 'この時間で新規予約を作成します'}
        style={[styles.draft, { left: left + 2, width: width - 4, top, height: bottom - top }]}
      >
        {/* 下の予約の字が透けないよう、地の色を敷いてから色を重ねる */}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.draftBase, { backgroundColor: c.card }]} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.draftFill, { backgroundColor: color }]} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.draftBorder, { borderColor: color }]} />
        {/* 列が細いので、高さがあれば始まりと終わりを 2 行に分ける */}
        {bottom - top >= 34 * scale ? (
          <Text pointerEvents="none" style={[styles.draftText, { color }]} maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={2}>
            {`${hm(selection.start)}〜\n${hm(selection.end)}`}
          </Text>
        ) : bottom - top >= 16 * scale ? (
          <Text pointerEvents="none" style={[styles.draftText, { color }]} maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={1}>
            {hm(selection.start)}〜
          </Text>
        ) : null}
      </View>
      <View {...gesture.start.panHandlers} accessible={false} style={[styles.handle, { left: left + width - HANDLE - 2, top: top - HANDLE / 2 }]}>
        <View style={[styles.knob, { borderColor: color, backgroundColor: c.card }]} />
      </View>
      <View {...gesture.end.panHandlers} accessible={false} style={[styles.handle, { left: left + 2, top: bottom - HANDLE / 2 }]}>
        <View style={[styles.knob, { borderColor: color, backgroundColor: c.card }]} />
      </View>
    </>
  );
}

/** つまみを押せる広さ */
const HANDLE = 32;

/** 画面の下に浮かせる、選んだ時間の帯: 日・時間・会議室（重なっていれば「重複あり」）、選択の解除、「予約する」 */
export function SelectionBar({
  selection,
  rooms,
  reservations,
  date,
  bottom,
  onBook,
  onClear,
}: {
  selection: GridSelection;
  rooms: readonly Room[];
  reservations: readonly Reservation[];
  date: string;
  /** 画面の下からの高さ（下のタブ・ホームバーの分） */
  bottom: number;
  onBook: (s: GridSelection) => void;
  onClear: () => void;
}) {
  const c = useColors();
  const room = rooms.find((r) => r.id === selection.roomId);
  const clash = reservations.some((r) => r.roomId === selection.roomId && overlaps(r, selection));
  return (
    <View style={[styles.bar, { bottom: bottom + 8, backgroundColor: c.card, shadowColor: '#000' }]}>
      <View style={styles.barText}>
        <Text style={[styles.barTitle, { color: c.text }]} numberOfLines={1}>
          {`${shortDay(date)} ${rangeText(selection.start, selection.end)}`}
        </Text>
        <Text style={[styles.barSub, { color: clash ? c.danger : c.textSecondary }]} numberOfLines={1}>
          {[room?.name, clash ? '重複あり' : null].filter(Boolean).join('・')}
        </Text>
      </View>
      <Pressable onPress={onClear} accessibilityRole="button" accessibilityLabel="選択を解除" hitSlop={8} style={({ pressed }) => [styles.barClose, { backgroundColor: c.chip }, pressed && styles.pressed]}>
        <Icon name="close" size={14} weight="semibold" tintColor={c.textSecondary} />
      </Pressable>
      <Pressable
        onPress={() => onBook(selection)}
        disabled={clash}
        accessibilityRole="button"
        accessibilityState={{ disabled: clash }}
        style={({ pressed }) => [styles.barButton, { backgroundColor: c.accent }, (pressed || clash) && styles.pressed]}
      >
        <Text style={[styles.barButtonText, { color: c.onAccent }]}>予約する</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row' },
  gutter: { width: GUTTER },
  names: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  namesClip: { flex: 1, overflow: 'hidden' },
  name: { minHeight: 44, paddingHorizontal: 4, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  nameText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  nameSub: { fontSize: 11, marginTop: 1 },
  hour: { position: 'absolute', right: 8, fontSize: 11, fontVariant: ['tabular-nums'] },
  hourLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  nowDot: { position: 'absolute', right: -4, width: 8, height: 8, borderRadius: 4 },
  nowLine: { position: 'absolute', left: 0, right: 0, height: 2 },
  past: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0.55 },
  column: { position: 'absolute', top: 0, bottom: 0 },
  viewOnly: { opacity: 0.16 },
  freeSpot: { position: 'absolute', left: 0, right: 0 },
  block: { position: 'absolute', left: 2, right: 2, borderRadius: 6, overflow: 'hidden', paddingHorizontal: 5, paddingVertical: 2 },
  othersFill: { opacity: 0.22 },
  blockTitle: { fontWeight: '600' },
  blockSub: { opacity: 0.85 },
  pressed: { opacity: 0.6 },
  draft: { position: 'absolute', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  draftBase: { borderRadius: 6 },
  draftFill: { borderRadius: 6, opacity: 0.18 },
  draftBorder: { borderRadius: 6, borderWidth: 2 },
  draftText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  handle: { position: 'absolute', width: HANDLE, height: HANDLE, alignItems: 'center', justifyContent: 'center' },
  knob: { width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  bar: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: 16,
    paddingLeft: 16,
    paddingRight: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  barText: { flex: 1, gap: 2 },
  barTitle: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barSub: { fontSize: 13 },
  barClose: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  barButton: { borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11 },
  barButtonText: { fontSize: 15, fontWeight: '600' },
  loading: { position: 'absolute', left: 0, right: 0, top: 24, alignItems: 'center' },
  loadingBelowNames: { top: 68 },
});
