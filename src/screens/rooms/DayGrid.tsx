// 会議室の 1 日の時間割（Google カレンダーの日の表示のような、縦の時間軸）。
// 会議室ごとに列を並べ（4 室より多いときは横に送る。上の会議室の名前の帯も一緒に動く）、予約を箱で出す（自分の予約は差し色）。
// 空いている所をタップすると、その時刻（30 分に切り下げ）から 1 時間（次の予約まで）の枠が出る。長押しでも出て、指を離さずに動かすと、枠ごと動く。
// 枠が出たら、上下のつまみで始まり・終わりを変え、枠を長押しして全体を動かせる（刻みごと。つまみは隣の予約の所で止まる。全体を予約に重ねると赤）。
// 枠ごと動かすときは、横にもなぞれて、指の下の会議室の列へ移る（列が替わるのは、指が隣の列に少し入ってから。縦に動かすつもりのぶれでは替わらない）。
// 持ち上げた枠は少し大きく影を付け、元の位置に点線を残し、上の会議室の名前の帯で移る先を光らせる。見えている端に寄せると、横に送る。
// 見るだけの会議室の列に入ると、枠を灰色の点線にし（selection は、最後に置けた所のまま）、離すとそこへ戻す。
// つまみは枠の上下の真ん中に置き、押せる範囲は枠の幅いっぱい・高さ 44pt。動かしているあいだは、左の時刻の欄と枠の横に、いまの時刻を大きく出す
// （会議室を並べた時間割で枠ごと動かすときは、枠の上に、移る先の会議室の名前と時間）。
// 下の帯（SelectionBar）でも、長さ（30 分〜2 時間）と、刻みごとのずらしを選べる（重なる長さ・ずらしは押せない）。会議室が 2 つ以上なら、会議室も選び直せる。
// 枠を押すか、下の帯の「予約する」で onBook（画面が予約のシートを開く）。予約の上・過ぎた時間を押すと、枠を消す。
// 予約を時間割の上で変えているとき（changing）は、画面がその予約を reservations から外して枠にする（下の帯は「変更する」。タップ・長押しで枠を出し直しても、長さは枠のまま）。
// 枠を出したり変えたりして、枠が下の帯に隠れるときは、見える所まで時間割を送る（指で動かしているあいだは送らない）。
// スクロールとぶつからないよう、地は、指を動かさずに離したとき（タップ）か、止めて待ったとき（長押し）だけ受け取り、枠は長押しだけ受け取る
// （待つあいだに指が動けば、スクロールに渡す）。つまみは、触れたらすぐ受け取る。
// 予約の箱を押すと onOpen（画面が詳細のシートを開く。中身が公開されていない予約は開けない）。会議室の名前を押すと、その会議室の 1 日。
// 今日は過ぎた時間を薄くし、いまの時刻に赤い線を引き、いまの 1 時間前の所から見せる。過ぎた日は全体を薄くする。
// 見るだけの会議室・予約できない日は、タップ・長押ししても枠を出さない（見るだけの会議室は列を薄く塗る）。重なって赤い枠は、押しても予約を開かない。
// 日・拠点を変えても、時間割は作り直さず、見ていた縦・横の位置のまま読み込む（拠点を変えたときは、横は 1 室目から）。
// 読み上げでは、予約の箱と空き時間（押すと、その時間から 1 時間で予約のシートを開く）を、列ごとに時刻の順に読める（長押しとつまみは使えないので）。
// 文字を大きくする設定は、MAX_FONT_SCALE 倍まで（箱の高さが決まっているので、それより大きくすると字が切れる）。
// 依存を足さずに、React Native の Responder・PanResponder で書く（swipe.tsx と同じ）。指で枠を動かしているあいだは、縦・横のスクロールを止める。
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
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
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type PanResponderInstance,
  type ScrollViewInstance,
} from 'react-native';

import { useColors } from '../../core/theme';
import type { Reservation, Room, RoomRules } from '../../models/rooms';
import { Icon } from '../../platform/icons';
import { freeSpans, hm, isBookable, lengthChoices, lengthText, nudgeSpan, overlaps, rangeText, shiftSpan, spanAt, tapSpanAt } from '../../rooms/roomRules';
import { blockBox, columnAt, edgeScroll, gridHeight, PAD, pointAt, PX, yOf } from './gridGeometry';
import { shortDay } from './roomParts';

/** 時間割の上に出す説明（枠を選んでいるときは、つまみ・下のボタンと移動の説明。manyRooms は、会議室を並べた時間割か） */
export function gridHint(selected: boolean, manyRooms = false): string {
  if (!selected) return '空いている時間をタップすると、予約する時間を選択できます。';
  return manyRooms ? 'つまみ・下のボタンで時間を変更、長押しで枠を別の時間・会議室へ移動できます。' : 'つまみ・下のボタンで時間を変更、長押しで枠を移動できます。';
}

/** 選んだ時間（会議室と、始まり・終わりの分） */
export type GridSelection = { roomId: string; start: number; end: number };

type Span = { start: number; end: number };
/** 指で動かしているもの（始まりのつまみ・終わりのつまみ・枠ごと） */
type Edge = 'start' | 'end' | 'move';
/**
 * 指で動かしているあいだ、時間割に出すもの: 動かしているものと、枠を持ち上げる前の所（空いている所の長押しで出した枠は null）、
 * 動かし始めたときの縦の位置（動かしているあいだは縦に送らないので、時刻の札の置き場を決めるのに使う）
 */
type DragView = { edge: Edge; from: GridSelection | null; top: number };
/** 見るだけの会議室の列に入った枠（列の番号と時間。selection は、最後に置けた所のまま） */
type Blocked = { column: number; start: number; end: number };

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
/** 枠を見える所まで送るときに、枠の上下にあける間（時間割の上下の余白 PAD より狭く） */
const SCROLL_MARGIN = 8;
/** 下の帯の高さの見込み（画面は、測れるまでこの分だけ時間割の下をあける） */
export const SELECTION_BAR_SPACE = 236;
/** 文字を大きくする設定を、何倍まで映すか */
const MAX_FONT_SCALE = 1.3;
/** 予約の箱の字の大きさと行の高さ（文字を大きくする設定の倍率は、箱で自分でかける） */
const BLOCK_TITLE = { size: 12, line: 15 };
const BLOCK_SUB = { size: 11, line: 14 };

/** 枠を持ち上げてから、横にこれだけ動かすまでは、端に寄せても横に送らない（端の近くの列の枠を持ち上げただけで、送り始めないように） */
const EDGE_ARM = 16;

const tick = () => void Haptics.selectionAsync().catch(() => undefined);
const thump = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
const warn = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);

type GridProps = {
  rooms: readonly Room[];
  byRoom: ReadonlyMap<string, Reservation[]>;
  rules: RoomRules;
  now: number | null;
  bookable: boolean;
  columnWidth: number;
  /** 見えている時間割の幅（左の時刻の欄を除く） */
  viewWidth: number;
  /** 横に送る（指で枠を動かしているあいだは、スクロールを止めているので、ここで送る） */
  scrollTo: (x: number) => void;
  selection: GridSelection | null;
  /** タップ・長押しで出す枠の長さ（分） */
  tapLength: number;
  onSelect: (s: GridSelection | null) => void;
  onBook: (s: GridSelection) => void;
  onOpen: (r: Reservation) => void;
};

/** 時間割の側でする、指の動きの結果（描き直すための状態） */
type GridHost = {
  setDrag: (d: DragView | null) => void;
  setBlocked: (b: Blocked | null) => void;
};

/** 指の動き（手の動きの間に描き直さないよう、useState に入れたこのクラスに持つ。描くたびの値は update で受け取る） */
class GridGesture {
  private props: GridProps | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private down = { x: 0, y: 0, pageX: 0, pageY: 0 };
  /** いまの指の位置と、枠を動かし始めた所（長押しになるまでに動いた分は、枠を動かさない） */
  private lastX = 0;
  private lastY = 0;
  private anchorX = 0;
  private anchorY = 0;
  /**
   * 動かしている枠: 会議室と、動かし始めの時間、動かしているもの、その会議室の予約、いまの列、
   * 最後に置けた所（見るだけの会議室の列に入ったら、離すとここへ戻す）、見るだけの列に入っているか、端で横に送ってよいか
   */
  private drag: {
    roomId: string;
    origin: Span;
    edge: Edge;
    list: Reservation[];
    column: number;
    lastValid: GridSelection;
    blocked: boolean;
    armed: boolean;
  } | null = null;
  private current: Span | null = null;
  /** 見えている時間割の左端（画面の左から）と、いまの横・縦の位置 */
  private viewLeft = 0;
  private offset = 0;
  private offsetY = 0;
  /** 端で横に送るコマ */
  private frame: number | null = null;
  readonly start: PanResponderInstance;
  readonly end: PanResponderInstance;

  constructor(private readonly host: GridHost) {
    this.start = this.handle('start');
    this.end = this.handle('end');
  }

  update(props: GridProps) {
    this.props = props;
  }

  /** 見えている時間割の左端（画面の左から。時間割の画面を開いたとき・指で触れたときに測る） */
  measured(left: number) {
    this.viewLeft = left;
  }

  /** 横に送られた（指で枠を動かしているあいだは、自分で送った位置を使う。届くのが遅れた位置で戻さない） */
  scrolled(x: number) {
    if (!this.drag) this.offset = x;
  }

  /** 縦に送られた */
  scrolledY(y: number) {
    this.offsetY = y;
  }

  /** いまの横の位置 */
  scrollX(): number {
    return this.offset;
  }

  /** 読み上げの空き時間・枠から、新規予約を開く */
  book = (s: GridSelection) => this.props?.onBook(s);

  /** 予約の箱から、詳細を開く */
  open = (r: Reservation) => this.props?.onOpen(r);

  /** 列の地（空いている所）: タップか長押しで枠を出す（長押しは、離すまで枠ごと動かせる）。予約の上・過ぎた時間などを押したら、枠を消す */
  readonly body = this.press(
    LONG_PRESS,
    () => this.longPress(),
    () => this.tap(),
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

  /** 時間割を閉じたとき: 長押しの待ちと、動かしている途中の枠・横の送りを片付ける（閉じた画面に、あとから枠を出さない） */
  dispose() {
    this.cancelTimer();
    this.stopScroll();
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
        this.lastX = pageX;
        this.lastY = pageY;
        this.cancelTimer();
        this.timer = setTimeout(() => {
          this.timer = null;
          hold();
        }, wait);
      },
      onResponderMove: (e: GestureResponderEvent) => {
        const { pageX, pageY } = e.nativeEvent;
        this.lastX = pageX;
        this.lastY = pageY;
        if (this.timer && (Math.abs(pageX - this.down.pageX) > SLOP || Math.abs(pageY - this.down.pageY) > SLOP)) this.cancelTimer();
        if (this.drag) {
          this.moveTo();
          this.autoScroll();
        }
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

  /** 地をタップした所に枠を出す（出せない所なら、出ている枠を消す） */
  private tap() {
    const p = this.props;
    if (!p) return;
    const at = pointAt(this.down.x, this.down.y, p.columnWidth, p.rules);
    const room = p.rooms[at.column];
    const span = p.bookable && room && isBookable(room) ? tapSpanAt(at.minute, p.byRoom.get(room.id) ?? [], p.rules, p.now, p.tapLength) : null;
    if (!span || !room) {
      if (p.selection) p.onSelect(null);
      return;
    }
    tick();
    p.onSelect({ roomId: room.id, ...span });
  }

  private longPress() {
    const p = this.props;
    if (!p || !p.bookable) return;
    const at = pointAt(this.down.x, this.down.y, p.columnWidth, p.rules);
    const room = p.rooms[at.column];
    if (!room || !isBookable(room)) return;
    const list = p.byRoom.get(room.id) ?? [];
    const span = spanAt(at.minute, list, p.rules, p.now, p.tapLength);
    if (!span) return;
    thump();
    this.lift({ roomId: room.id, ...span }, at.column, list);
    p.onSelect({ roomId: room.id, ...span });
    this.host.setDrag({ edge: 'move', from: null, top: this.offsetY });
  }

  /** 選んだ枠を持ち上げる（指を離すまで、なぞった分だけ動かす。横になぞれば、ほかの会議室へ） */
  private pickUp() {
    const p = this.props;
    const sel = p?.selection;
    const column = sel ? p.rooms.findIndex((r) => r.id === sel.roomId) : -1;
    if (!p || !sel || column < 0) return;
    thump();
    this.lift(sel, column, p.byRoom.get(sel.roomId) ?? []);
    this.host.setDrag({ edge: 'move', from: sel, top: this.offsetY });
  }

  /** 枠を持ち上げた: 動かし始めの所を覚える */
  private lift(sel: GridSelection, column: number, list: Reservation[]) {
    const span = { start: sel.start, end: sel.end };
    this.drag = { roomId: sel.roomId, origin: span, edge: 'move', list, column, lastValid: sel, blocked: false, armed: false };
    this.current = span;
    this.anchorX = this.lastX;
    this.anchorY = this.lastY;
  }

  /** 枠ごと動かす: 縦は時刻（刻みごと）、横は指の下の会議室の列 */
  private moveTo() {
    const d = this.drag;
    const p = this.props;
    if (!d || !p || d.edge !== 'move') return;
    const span = shiftSpan(d.origin, 'move', (this.lastY - this.anchorY) / PX, d.list, p.rules, p.now);
    const column = columnAt(this.lastX - this.viewLeft + this.offset, d.column, p.columnWidth, p.rooms.length);
    const room = p.rooms[column];
    if (!room) return;
    const blocked = !isBookable(room);
    const same = this.current !== null && span.start === this.current.start && span.end === this.current.end;
    if (same && column === d.column && blocked === d.blocked) return;
    d.column = column;
    d.blocked = blocked;
    this.current = span;
    tick();
    // 見るだけの会議室: 枠は灰色で出すだけ（選んだ時間は、最後に置けた所のまま）
    if (blocked) {
      this.host.setBlocked({ column, ...span });
      return;
    }
    this.host.setBlocked(null);
    d.roomId = room.id;
    d.list = p.byRoom.get(room.id) ?? [];
    d.lastValid = { roomId: room.id, ...span };
    p.onSelect(d.lastValid);
  }

  /** 枠を動かしている指が見えている端に寄ったら、横に送り続ける（離れる・送りきる・離すまで） */
  private autoScroll() {
    const d = this.drag;
    if (!d || d.edge !== 'move') return;
    if (!d.armed && Math.abs(this.lastX - this.anchorX) >= EDGE_ARM) d.armed = true;
    if (!d.armed || this.frame !== null) return;
    const step = () => {
      this.frame = null;
      const p = this.props;
      if (!this.drag || !p) return;
      const max = Math.max(0, p.columnWidth * p.rooms.length - p.viewWidth);
      const dx = edgeScroll(this.lastX - this.viewLeft, p.viewWidth, this.offset, max);
      if (dx === 0) return;
      this.offset += dx;
      p.scrollTo(this.offset);
      this.moveTo();
      this.frame = requestAnimationFrame(step);
    };
    step();
  }

  private stopScroll() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  /** 枠の端（つまみ）を動かす */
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

  /** 指を離した: 見るだけの会議室の列で離したら、最後に置けた所へ戻す（選んだ時間は、もうその所） */
  private endDrag() {
    this.stopScroll();
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.blocked) {
      warn();
      this.host.setBlocked(null);
    }
    this.host.setDrag(null);
  }

  /** 枠の上下のつまみ（触れたらすぐ受け取り、スクロールを止める） */
  private handle(edge: 'start' | 'end') {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const p = this.props;
        const sel = p?.selection;
        if (!p || !sel) return;
        const span = { start: sel.start, end: sel.end };
        const column = p.rooms.findIndex((r) => r.id === sel.roomId);
        this.drag = { roomId: sel.roomId, origin: span, edge, list: p.byRoom.get(sel.roomId) ?? [], column, lastValid: sel, blocked: false, armed: false };
        this.current = span;
        this.host.setDrag({ edge, from: null, top: this.offsetY });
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
 * bottomSpace は、下にあける高さ（下のタブ・下の帯の分）。changing は、予約を時間割の上で変えているか（枠は、変える予約の時間）
 */
export function DayGrid({
  rooms,
  reservations,
  rules,
  now,
  bookable,
  pastDay,
  selection,
  changing = false,
  onSelect,
  onBook,
  onOpen,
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
  changing?: boolean;
  onSelect: (s: GridSelection | null) => void;
  onBook: (s: GridSelection) => void;
  onOpen: (r: Reservation) => void;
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
  const horizontal = useRef<ScrollViewInstance>(null);
  const vertical = useRef<ScrollViewInstance>(null);
  /** 見えている時間割（横に送る所）。指で触れたときに、画面の左からの位置を測る */
  const viewport = useRef<ComponentRef<typeof View>>(null);
  /** 縦の位置と、見えている高さ（枠が下の帯に隠れたら送るため） */
  const scrollY = useRef(0);
  const viewHeight = useRef(0);
  /** 指で動かしているもの（と、動かし始めたときの縦の位置。動かしているあいだは縦に送らないので、時刻の札の置き場を決めるのに使う） */
  const [drag, setDrag] = useState<DragView | null>(null);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const dragEdge = drag?.edge ?? null;
  const dragging = drag !== null;
  const [gesture] = useState(() => new GridGesture({ setDrag, setBlocked }));
  const [scrollX] = useState(() => new Animated.Value(0));
  // 画面の左からの位置（下のタブの粒〔tabBar.tsx〕と同じく、指の pageX と比べる）
  const measureViewport = () => viewport.current?.measureInWindow((left) => gesture.measured(left));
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
  // 枠ごと動かしているあいだ: 移る先の列（上の会議室の名前を光らせる）と、持ち上げる前の所（点線で残す。動かしていれば）
  const moving = dragEdge === 'move';
  const markAt = !moving ? -1 : blocked ? blocked.column : selectedAt;
  const mark: NameMark = blocked ? 'blocked' : clash ? 'clash' : 'target';
  const from = moving ? (drag?.from ?? null) : null;
  const fromAt = from ? rooms.findIndex((r) => r.id === from.roomId) : -1;
  const moved = from !== null && fromAt >= 0 && (blocked !== null || from.roomId !== selection?.roomId || from.start !== selection?.start);
  const fromName = from && fromAt >= 0 && (blocked !== null || from.roomId !== selection?.roomId) ? rooms[fromAt].name : null;
  // 予約を変えているときは、タップ・長押しで枠を出し直しても、長さは枠のまま
  const tapLength = changing && selection ? selection.end - selection.start : 60;

  // 枠が下の帯（と下のタブ）に隠れる・上に切れるときは、見える所まで送る（指で動かしているあいだは、指と枠がずれるので送らない）
  const selStart = selection?.start;
  const selEnd = selection?.end;
  useEffect(() => {
    if (dragging || selStart === undefined || selEnd === undefined || viewHeight.current === 0) return;
    const top = yOf(selStart, rules) - SCROLL_MARGIN;
    const bottom = yOf(selEnd, rules) + SCROLL_MARGIN;
    const seen = viewHeight.current - bottomSpace;
    if (bottom > scrollY.current + seen) vertical.current?.scrollTo({ y: Math.min(top, bottom - seen), animated: true });
    else if (top < scrollY.current) vertical.current?.scrollTo({ y: Math.max(0, top), animated: true });
  }, [dragging, selStart, selEnd, bottomSpace, rules]);

  useEffect(() => {
    const scrollTo = (x: number) => horizontal.current?.scrollTo({ x, animated: false });
    gesture.update({ rooms, byRoom, rules, now, bookable: canBook, columnWidth, viewWidth: available, scrollTo, selection, tapLength, onSelect, onBook, onOpen });
  });
  useEffect(() => () => gesture.dispose(), [gesture]);
  // はじめに見せる縦の位置（contentOffset で開くと、スクロールの知らせが来ないことがある）
  useEffect(() => {
    if (scrollY.current === 0) scrollY.current = initialY;
    gesture.scrolledY(scrollY.current);
  }, [gesture, initialY]);
  // 選んだ会議室が替わり（下の帯で選び直した・端の列をタップした・枠を端へ動かして離した）、列が切れて見えるときは、見える所まで横に送る
  const selectedRoom = selection?.roomId;
  useEffect(() => {
    if (dragging || selectedRoom === undefined) return;
    const at = rooms.findIndex((r) => r.id === selectedRoom);
    if (at < 0 || columnWidth * rooms.length <= available) return;
    const left = at * columnWidth;
    const x = gesture.scrollX();
    if (left < x) horizontal.current?.scrollTo({ x: left, animated: true });
    else if (left + columnWidth > x + available + 0.5) horizontal.current?.scrollTo({ x: left + columnWidth - available, animated: true });
  }, [dragging, selectedRoom, rooms, columnWidth, available, gesture]);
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
              {rooms.map((room, i) => (
                <RoomName key={room.id} room={room} width={columnWidth} onPress={onOpenRoom} mark={i === markAt ? mark : null} />
              ))}
            </Animated.View>
          </View>
        </View>
      ) : null}
      <ScrollView
        ref={vertical}
        style={styles.fill}
        contentOffset={{ x: 0, y: initialY }}
        onLayout={(e) => {
          viewHeight.current = e.nativeEvent.layout.height;
        }}
        onScroll={(e) => {
          scrollY.current = e.nativeEvent.contentOffset.y;
          gesture.scrolledY(e.nativeEvent.contentOffset.y);
        }}
        scrollEventThrottle={32}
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
            {blocked ? (
              <GutterTime minutes={blocked.start} rules={rules} muted />
            ) : selection && dragEdge ? (
              <GutterTime minutes={dragEdge === 'end' ? selection.end : selection.start} rules={rules} />
            ) : null}
          </View>
          <View ref={viewport} style={styles.fill} onLayout={measureViewport} onTouchStart={measureViewport}>
          <Animated.ScrollView
            ref={horizontal}
            horizontal
            scrollEnabled={!dragging}
            showsHorizontalScrollIndicator={false}
            alwaysBounceHorizontal={false}
            scrollEventThrottle={16}
            onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
              useNativeDriver: true,
              listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => gesture.scrolled(e.nativeEvent.contentOffset.x),
            })}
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
                  onOpen={gesture.open}
                />
              ))}
              {pastTo !== null && pastTo > rules.open ? (
                <View pointerEvents="none" style={[styles.past, { height: yOf(pastTo, rules), backgroundColor: c.background }]} />
              ) : null}
              {nowY !== null ? <View pointerEvents="none" style={[styles.nowLine, { top: nowY - 1, backgroundColor: c.danger }]} /> : null}
              {moved && drag?.from ? <Origin from={drag.from} column={fromAt} width={columnWidth} rules={rules} /> : null}
              {selection && selectedAt >= 0 ? (
                <Draft
                  selection={selection}
                  left={selectedAt * columnWidth}
                  width={columnWidth}
                  rules={rules}
                  clash={clash}
                  scale={scale}
                  gesture={gesture}
                  active={dragEdge}
                  changing={changing}
                  // 見るだけの会議室の列に入っているあいだは隠す（指を受けている枠なので、外さずに見えなくする）
                  hidden={blocked !== null}
                />
              ) : null}
              {blocked ? <BlockedDraft at={blocked} width={columnWidth} rules={rules} scale={scale} /> : null}
              {blocked ? (
                <DragTime
                  selection={{ roomId: rooms[blocked.column]?.id ?? '', start: blocked.start, end: blocked.end }}
                  edge="move"
                  column={blocked.column}
                  columnWidth={columnWidth}
                  total={columnWidth * rooms.length}
                  rules={rules}
                  state="blocked"
                  scale={scale}
                  roomName={rooms[blocked.column]?.name ?? ''}
                  fromName={fromName}
                  visibleTop={drag?.top ?? 0}
                />
              ) : selection && selectedAt >= 0 && dragEdge ? (
                <DragTime
                  selection={selection}
                  edge={dragEdge}
                  column={selectedAt}
                  columnWidth={columnWidth}
                  total={columnWidth * rooms.length}
                  rules={rules}
                  state={clash ? 'clash' : 'ok'}
                  scale={scale}
                  roomName={rooms[selectedAt]?.name ?? ''}
                  fromName={fromName}
                  visibleTop={drag?.top ?? 0}
                />
              ) : null}
            </View>
          </Animated.ScrollView>
          </View>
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

/** 枠ごと動かしているあいだの、移る先の会議室の名前の印（移れる・予約と重なる・見るだけで移れない） */
type NameMark = 'target' | 'clash' | 'blocked';

/** 上の会議室の名前（押すと、その会議室の 1 日）。mark は、枠ごと動かしているあいだの、移る先の印 */
function RoomName({ room, width, onPress, mark }: { room: Room; width: number; onPress: (roomId: string) => void; mark: NameMark | null }) {
  const c = useColors();
  const viewOnly = !isBookable(room);
  const markColor = mark === 'target' ? c.accent : mark === 'clash' ? c.dangerFill : mark === 'blocked' ? c.textSecondary : null;
  return (
    <Pressable
      onPress={() => onPress(room.id)}
      accessibilityRole="button"
      accessibilityLabel={`${room.name}${viewOnly ? '、閲覧のみ' : ''}`}
      accessibilityHint="この会議室の予約を表示します"
      style={({ pressed }) => [styles.name, { width }, pressed && { backgroundColor: c.pressed }]}
    >
      <Text
        style={[styles.nameText, { color: markColor ? c.onAccent : c.text }, markColor && [styles.nameMark, { backgroundColor: markColor }]]}
        numberOfLines={2}
        maxFontSizeMultiplier={MAX_FONT_SCALE}
      >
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
  onOpen,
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
  onOpen: (r: Reservation) => void;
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
        return r && box ? <Block key={r.id} r={r} room={room} top={box.top} height={box.height} scale={scale} onOpen={onOpen} /> : null;
      })}
    </View>
  );
});

/** 予約の箱（押すと詳細） */
function Block({ r, room, top, height, scale, onOpen }: { r: Reservation; room: Room; top: number; height: number; scale: number; onOpen: (r: Reservation) => void }) {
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
      onPress={() => onOpen(r)}
      // 中身が公開されていない予約は開けない。指は箱を素通りさせ、下の地が受け取る（箱が受けると、地の長押しが
      // 指の位置を箱から測ってしまい、違う会議室・時刻を選ぶ。予約の上なので、長押ししても何も選ばない）
      disabled={r.hidden}
      pointerEvents={r.hidden ? 'none' : 'auto'}
      accessibilityRole={r.hidden ? 'text' : 'button'}
      accessibilityLabel={spoken}
      accessibilityHint={r.hidden ? undefined : '予約の詳細を表示します'}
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

/**
 * 選んだ時間の枠と、上下のつまみ。つまみは枠の上下の真ん中に描き、押せる範囲は枠の幅いっぱい・高さ HANDLE
 * （枠の外にはみ出すので、枠の隣に置く。短い枠でも、枠そのものを押す・長押しする所を真ん中に残す）
 */
function Draft({
  selection,
  left,
  width,
  rules,
  clash,
  scale,
  gesture,
  active,
  changing,
  hidden,
}: {
  selection: GridSelection;
  left: number;
  width: number;
  rules: RoomRules;
  clash: boolean;
  scale: number;
  gesture: GridGesture;
  /** 指で動かしているもの（そのつまみを大きくする） */
  active: Edge | null;
  /** 予約を変えている（押すと、変更のシート） */
  changing: boolean;
  /** 見えなくする（見るだけの会議室の列に入っているあいだ。指を受けているので外さない） */
  hidden: boolean;
}) {
  const c = useColors();
  const top = yOf(selection.start, rules);
  const bottom = yOf(selection.end, rules);
  const color = clash ? c.danger : c.accent;
  const range = rangeText(selection.start, selection.end);
  // つまみの押せる範囲のうち、枠の内側に入る分
  const inside = Math.min(HANDLE_INSIDE, (bottom - top) / 3);
  const zone = { left: left + 2, width: width - 4, height: HANDLE };
  return (
    <>
      <View
        {...gesture.draft}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`選択中の時間 ${range}${clash ? '、重複あり' : ''}`}
        accessibilityHint={clash ? undefined : changing ? 'この時間に変更します' : 'この時間で予約します'}
        style={[
          styles.draft,
          { left: left + 2, width: width - 4, top, height: bottom - top },
          // 枠ごと持ち上げているあいだは、少し大きくして影を付ける（Android の影は地の色が要る）
          active === 'move' && [styles.lifted, { backgroundColor: c.card, shadowColor: '#000' }],
          hidden && styles.hidden,
        ]}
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
      <View {...gesture.start.panHandlers} accessible={false} style={[styles.handle, zone, { top: top - (HANDLE - inside) }, hidden && styles.hidden]}>
        <Grip at={HANDLE - inside} width={zone.width} color={color} active={active === 'start'} />
      </View>
      <View {...gesture.end.panHandlers} accessible={false} style={[styles.handle, zone, { top: bottom - inside }, hidden && styles.hidden]}>
        <Grip at={inside} width={zone.width} color={color} active={active === 'end'} />
      </View>
    </>
  );
}

/** つまみを押せる範囲の高さ（指で押しやすい 44pt）と、そのうち枠の内側に入る分の上限 */
const HANDLE = 44;
const HANDLE_INSIDE = 14;
/** つまみの絵の大きさ（動かしているあいだは大きく） */
const GRIP = { width: 36, height: 14 };
const GRIP_ACTIVE = { width: 46, height: 18 };

/** つまみの絵（押せる範囲の中の、枠の縁 at の所に、横の真ん中に描く） */
function Grip({ at, width, color, active }: { at: number; width: number; color: string; active: boolean }) {
  const c = useColors();
  const size = active ? GRIP_ACTIVE : GRIP;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.grip,
        { left: (width - size.width) / 2, top: at - size.height / 2, width: size.width, height: size.height, borderRadius: size.height / 2 },
        { backgroundColor: color, borderColor: c.card },
      ]}
    >
      <View style={[styles.gripLine, { backgroundColor: c.onAccent }]} />
      <View style={[styles.gripLine, { backgroundColor: c.onAccent }]} />
    </View>
  );
}

/** 指で動かしているあいだ、左の時刻の欄に出す、動かしている所の時刻 */
function GutterTime({ minutes, rules, muted = false }: { minutes: number; rules: RoomRules; muted?: boolean }) {
  const c = useColors();
  return (
    <View
      pointerEvents="none"
      style={[styles.gutterTime, { top: yOf(minutes, rules) - GUTTER_TIME_HEIGHT / 2, backgroundColor: muted ? c.textSecondary : c.accentFill }]}
    >
      <Text maxFontSizeMultiplier={1} style={[styles.gutterTimeText, { color: c.onAccent }]}>
        {hm(minutes)}
      </Text>
    </View>
  );
}

const GUTTER_TIME_HEIGHT = 22;
/** 枠の横に出す時刻の札の幅・高さ（文字を大きくする設定の倍率をかける前）と、枠からの間。枠ごと会議室をまたいで動かすときの札の幅 */
const TIP = { width: 128, height: 70, gap: 8, moveWidth: 140 };

/**
 * 指で動かしているあいだ、動かしている所に引く線と、時刻の札（指の下に隠れないように）。
 * つまみと、会議室が 1 つの時間割で枠ごと動かすとき: 札は枠の右に置き、入らなければ左に。どちらにも入らない（列が 1 つだけ）ときは、列の中の右の、線の上に。
 * 下の行は、つまみなら長さ、枠ごと動かすなら時間の範囲。
 * 会議室を並べた時間割で枠ごと動かすとき: 札は枠の上に置き（横に置くと、移りたい隣の列が隠れる。下は指を持つ手で隠れる）、
 * 見えている所の上に入らなければ、枠の横に。札は、移る先の会議室の名前を大きく出し、上の行に移る前の会議室（「〇〇から」）、下の行に時間の範囲。
 * 重なっていれば下の行は「重複あり」、見るだけの会議室なら「閲覧のみ」。札の幅に収まる長さにしておく
 */
function DragTime({
  selection,
  edge,
  column,
  columnWidth,
  total,
  rules,
  state,
  scale,
  roomName,
  fromName,
  visibleTop,
}: {
  selection: GridSelection;
  edge: Edge;
  column: number;
  columnWidth: number;
  /** 時間割の地の幅（列の幅 × 会議室の数） */
  total: number;
  rules: RoomRules;
  /** 移れる・予約と重なる・見るだけの会議室で移れない */
  state: 'ok' | 'clash' | 'blocked';
  scale: number;
  /** 枠のある会議室の名前と、持ち上げる前の会議室の名前（会議室が替わっていなければ null） */
  roomName: string;
  fromName: string | null;
  /** 見えている所の上の端（時間割の地の上から） */
  visibleTop: number;
}) {
  const c = useColors();
  const at = edge === 'end' ? selection.end : selection.start;
  const y = yOf(at, rules);
  const crossing = edge === 'move' && total > columnWidth;
  const width = (crossing ? TIP.moveWidth : TIP.width) * scale;
  const height = TIP.height * scale;
  const above = yOf(selection.start, rules) - height - TIP.gap * 1.5;
  const right = (column + 1) * columnWidth + TIP.gap;
  const leftSide = column * columnWidth - TIP.gap - width;
  const beside = right + width <= total || leftSide >= 0;
  let left = right + width <= total ? right : leftSide >= 0 ? leftSide : total - width - TIP.gap;
  let top = beside ? Math.max(4, y - height / 2) : y - height - 24 >= 4 ? y - height - 24 : y + 24;
  if (crossing && above >= visibleTop + 4) {
    left = Math.min(Math.max(column * columnWidth + columnWidth / 2 - width / 2, 4), total - width - 4);
    top = above;
  }
  const color = state === 'clash' ? c.danger : state === 'blocked' ? c.textSecondary : c.accent;
  const label = crossing ? (fromName ? `${fromName}から` : '移動') : edge === 'start' ? '開始' : edge === 'end' ? '終了' : '移動';
  const sub =
    state === 'blocked'
      ? '閲覧のみ'
      : state === 'clash'
        ? '重複あり'
        : edge === 'move'
          ? rangeText(selection.start, selection.end)
          : lengthText(selection.end - selection.start);
  return (
    <>
      <View pointerEvents="none" style={[styles.dragLine, { top: y - 0.5, backgroundColor: color }]} />
      <View pointerEvents="none" style={[styles.tip, { left, top, width, backgroundColor: c.chip, borderColor: c.separator, shadowColor: '#000' }]}>
        <Text style={[styles.tipLabel, { color: c.textSecondary }]} maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={1}>
          {label}
        </Text>
        <Text
          style={[styles.tipTime, { color: state === 'blocked' ? c.textSecondary : c.text }]}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          numberOfLines={1}
          // 会議室の名前は長いことがあるので、札の幅に収まるまで小さくする
          adjustsFontSizeToFit={crossing}
          minimumFontScale={0.6}
        >
          {crossing ? roomName : hm(at)}
        </Text>
        <Text style={[styles.tipSub, { color: state === 'ok' ? c.textSecondary : color }]} maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={1}>
          {sub}
        </Text>
      </View>
    </>
  );
}

/** 枠を持ち上げる前の所（点線で残す。枠を動かしているあいだだけ） */
function Origin({ from, column, width, rules }: { from: GridSelection; column: number; width: number; rules: RoomRules }) {
  const c = useColors();
  const top = yOf(from.start, rules);
  const height = yOf(from.end, rules) - top;
  return (
    <View pointerEvents="none" style={[styles.origin, { left: column * width + 2, width: width - 4, top, height, borderColor: c.accent }]}>
      {height >= 18 ? (
        <Text style={[styles.originText, { color: c.accent }]} maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={1}>
          元の位置
        </Text>
      ) : null}
    </View>
  );
}

/** 見るだけの会議室の列に入った枠（灰色の点線。離すと、最後に置けた所へ戻る） */
function BlockedDraft({ at, width, rules, scale }: { at: Blocked; width: number; rules: RoomRules; scale: number }) {
  const c = useColors();
  const top = yOf(at.start, rules);
  const height = yOf(at.end, rules) - top;
  return (
    <View
      pointerEvents="none"
      style={[styles.draft, styles.lifted, styles.blocked, { left: at.column * width + 2, width: width - 4, top, height, backgroundColor: c.card, borderColor: c.textSecondary, shadowColor: '#000' }]}
    >
      {height >= 16 * scale ? (
        <Text style={[styles.draftText, { color: c.textSecondary }]} maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={2}>
          閲覧のみ
        </Text>
      ) : null}
    </View>
  );
}

/**
 * 画面の下に浮かせる、選んだ時間の帯: 日・会議室（onPickRoom を渡すと、押して選び直せる）・選択の解除、時間（‹ › で刻みごとにずらす）、長さ（30 分〜2 時間）、「予約する」。
 * 予約を時間割の上で変えているときは、heading（「〇〇」を変更）と action（変更する）を渡す。
 * 予約に重なるずらし・長さは押せない。枠を全体で動かして重なっていれば「重複あり」と出し、予約させない。
 * reservations は、その日の予約（ほかの会議室の分が入っていてもよい）。now は今日のいまの時刻（分。ほかの日は null）
 */
export function SelectionBar({
  selection,
  rooms,
  reservations,
  date,
  rules,
  now,
  bottom,
  onChange,
  onBook,
  onClear,
  onLayout,
  heading,
  action = '予約する',
  clearLabel = '選択を解除',
  onPickRoom,
}: {
  selection: GridSelection;
  rooms: readonly Room[];
  reservations: readonly Reservation[];
  date: string;
  rules: RoomRules;
  now: number | null;
  /** 画面の下からの高さ（下のタブ・ホームバーの分） */
  bottom: number;
  onChange: (s: GridSelection) => void;
  onBook: (s: GridSelection) => void;
  onClear: () => void;
  /** 帯の大きさ（画面は、その分だけ時間割の下をあける） */
  onLayout?: (e: LayoutChangeEvent) => void;
  /** 帯の見出し（ないときは、日・会議室） */
  heading?: string;
  /** 下のボタンの字と、× の読み上げ */
  action?: string;
  clearLabel?: string;
  /** 会議室を選び直す（会議室が 2 つ以上の時間割。渡すと、見出しの右に会議室の押し手を出す） */
  onPickRoom?: () => void;
}) {
  const c = useColors();
  const room = rooms.find((r) => r.id === selection.roomId);
  const list = reservations.filter((r) => r.roomId === selection.roomId);
  const clash = list.some((r) => overlaps(r, selection));
  const earlier = nudgeSpan(selection, -rules.step, list, rules, now);
  const later = nudgeSpan(selection, rules.step, list, rules, now);
  const length = selection.end - selection.start;
  const range = rangeText(selection.start, selection.end);
  const shift = (span: { start: number; end: number } | null) => (span ? () => onChange({ ...selection, ...span }) : undefined);
  return (
    <View onLayout={onLayout} style={[styles.bar, { bottom: bottom + 8, backgroundColor: c.card, borderColor: c.separator, shadowColor: '#000' }]}>
      <View style={styles.barHead}>
        <Text style={[styles.barTitle, { color: c.text }]} numberOfLines={1}>
          {heading ?? (onPickRoom ? shortDay(date) : [shortDay(date), room?.name].filter(Boolean).join('・'))}
        </Text>
        {onPickRoom && room ? (
          <Pressable
            onPress={onPickRoom}
            accessibilityRole="button"
            accessibilityLabel={`会議室 ${room.name}${clash ? '、重複あり' : ''}`}
            accessibilityHint="会議室を選び直します"
            hitSlop={6}
            style={({ pressed }) => [styles.barRoom, { backgroundColor: c.chip }, pressed && styles.pressed]}
          >
            <Text style={[styles.barRoomText, { color: clash ? c.danger : c.text }]} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
              {room.name}
            </Text>
            <Icon name="chevron-down" size={12} weight="semibold" tintColor={c.textSecondary} />
          </Pressable>
        ) : null}
        <Pressable onPress={onClear} accessibilityRole="button" accessibilityLabel={clearLabel} hitSlop={8} style={({ pressed }) => [styles.barClose, { backgroundColor: c.chip }, pressed && styles.pressed]}>
          <Icon name="close" size={14} weight="semibold" tintColor={c.textSecondary} />
        </Pressable>
      </View>
      <View style={styles.barTime}>
        <ShiftButton icon="chevron-backward" label={`${rules.step}分前にずらす`} onPress={shift(earlier)} />
        <View style={styles.barRange} accessible accessibilityLabel={`${range}、${clash ? '重複あり' : lengthText(length)}`}>
          <Text style={[styles.barRangeText, { color: clash ? c.danger : c.text }]} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
            {range}
          </Text>
          <Text style={[styles.barSub, { color: clash ? c.danger : c.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
            {clash ? '重複あり' : lengthText(length)}
          </Text>
        </View>
        <ShiftButton icon="chevron-forward" label={`${rules.step}分後にずらす`} onPress={shift(later)} />
      </View>
      <View style={styles.lengths}>
        {lengthChoices(selection, list, rules).map((l) => {
          const on = l.minutes === length;
          return (
            <Pressable
              key={l.minutes}
              onPress={() => onChange({ ...selection, end: selection.start + l.minutes })}
              disabled={!l.ok}
              accessibilityRole="button"
              accessibilityLabel={`長さ ${l.label}${l.ok ? '' : '、重複あり'}`}
              accessibilityState={{ selected: on, disabled: !l.ok }}
              style={({ pressed }) => [styles.length, { backgroundColor: on ? c.accent : c.chip }, !l.ok && styles.off, pressed && styles.pressed]}
            >
              <Text style={[styles.lengthText, { color: on ? c.onAccent : c.text }]} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
                {l.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Pressable
        onPress={() => onBook(selection)}
        disabled={clash}
        accessibilityRole="button"
        accessibilityState={{ disabled: clash }}
        style={({ pressed }) => [styles.barButton, { backgroundColor: c.accent }, (pressed || clash) && styles.pressed]}
      >
        <Text style={[styles.barButtonText, { color: c.onAccent }]} maxFontSizeMultiplier={MAX_FONT_SCALE}>
          {action}
        </Text>
      </Pressable>
    </View>
  );
}

/** 時間を刻みごとにずらす押し手（ずらせないときは onPress がなく、押せない） */
function ShiftButton({ icon, label, onPress }: { icon: 'chevron-backward' | 'chevron-forward'; label: string; onPress?: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      style={({ pressed }) => [styles.shift, { backgroundColor: c.chip }, !onPress && styles.off, pressed && styles.pressed]}
    >
      <Icon name={icon} size={16} weight="semibold" tintColor={c.text} />
    </Pressable>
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
  nameMark: { borderRadius: 10, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 2 },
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
  lifted: { transform: [{ scale: 1.04 }], shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
  hidden: { opacity: 0 },
  blocked: { borderWidth: 2, borderStyle: 'dashed' },
  origin: { position: 'absolute', borderRadius: 6, borderWidth: 1.5, borderStyle: 'dashed', opacity: 0.8, paddingHorizontal: 5, paddingVertical: 2 },
  originText: { fontSize: 11, fontWeight: '600' },
  handle: { position: 'absolute' },
  grip: { position: 'absolute', borderWidth: 2, alignItems: 'center', justifyContent: 'center', gap: 2 },
  gripLine: { width: '45%', height: 1.5, borderRadius: 1 },
  gutterTime: { position: 'absolute', left: 3, right: 3, height: GUTTER_TIME_HEIGHT, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  gutterTimeText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  dragLine: { position: 'absolute', left: 0, right: 0, height: 1, opacity: 0.7 },
  tip: {
    position: 'absolute',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 7,
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  tipLabel: { fontSize: 12 },
  tipTime: { fontSize: 22, lineHeight: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tipSub: { fontSize: 12, fontVariant: ['tabular-nums'] },
  bar: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 10,
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 2 },
  barTitle: { flex: 1, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barClose: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  barRoom: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '55%', minHeight: 30, borderRadius: 15, paddingHorizontal: 12 },
  barRoomText: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
  barTime: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barRange: { flex: 1, alignItems: 'center' },
  barRangeText: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  barSub: { fontSize: 13 },
  shift: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  lengths: { flexDirection: 'row', gap: 8 },
  length: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  lengthText: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  off: { opacity: 0.35 },
  barButton: { minHeight: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  barButtonText: { fontSize: 17, fontWeight: '600' },
  loading: { position: 'absolute', left: 0, right: 0, top: 24, alignItems: 'center' },
  loadingBelowNames: { top: 68 },
});
