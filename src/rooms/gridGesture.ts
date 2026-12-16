// 会議室の時間割（src/screens/rooms/DayGrid.tsx）の、指の動きの決まり: タップ・長押し・枠ごとの移動・つまみ・端での横の送り。
// 描く部品（React・React Native）から切り離して、テストで確かめる。時間の決まり（刻み・隣の予約で止める）は roomRules.ts。
// 時間割の寸法は gridGeometry.ts。震えて知らせる道具（expo-haptics）と、つまみの PanResponder は、画面の側が渡す・作る。
import type { Reservation, Room, RoomRules } from '../models/rooms';
import { columnAt, edgeScroll, pointAt, PX } from './gridGeometry';
import { isBookable, overlaps, shiftSpan, spanAt, tapSpanAt } from './roomRules';

/** 選んだ時間（会議室と、始まり・終わりの分） */
export type GridSelection = { roomId: string; start: number; end: number };

type Span = { start: number; end: number };
/** 指で動かしているもの（始まりのつまみ・終わりのつまみ・枠ごと） */
export type Edge = 'start' | 'end' | 'move';
/**
 * 指で動かしているあいだ、時間割に出すもの: 動かしているものと、枠を持ち上げる前の所（空いている所の長押しで出した枠は null）、
 * 動かし始めたときの縦の位置（動かしているあいだは縦に送らないので、時刻の札の置き場を決めるのに使う）
 */
export type DragView = { edge: Edge; from: GridSelection | null; top: number };
/** 見るだけの会議室の列に入った枠（列の番号と時間。selection は、最後に置けた所のまま） */
export type Blocked = { column: number; start: number; end: number };

/** 長押しと見なす時間（ミリ秒）: 空いている所（枠を出す。OS の長押しと同じ 0.5 秒）と、選んだ枠（動かす） */
export const LONG_PRESS = 500;
export const PICK_UP = 300;
/** 長押しを待つあいだに指が動いてよい幅（これより動けばスクロール。iOS の長押しと同じ） */
export const SLOP = 10;

/** 枠を持ち上げてから、横にこれだけ動かすまでは、端に寄せても横に送らない（端の近くの列の枠を持ち上げただけで、送り始めないように） */
export const EDGE_ARM = 16;

export type GridProps = {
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
export type GridHost = {
  setDrag: (d: DragView | null) => void;
  setBlocked: (b: Blocked | null) => void;
};

/** 震えて知らせる: 時間・列が変わった（tick）、枠を持ち上げた（thump）、置けない所で離した（warn） */
export type GridFeedback = { tick: () => void; thump: () => void; warn: () => void };

/** 指の位置（React Native の GestureResponderEvent のうち、ここで読むものだけ） */
export type GridTouch = { nativeEvent: { locationX: number; locationY: number; pageX: number; pageY: number } };

/** 指の動き（手の動きの間に描き直さないよう、useState に入れたこのクラスに持つ。描くたびの値は update で受け取る） */
export class GridGesture {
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

  constructor(
    private readonly host: GridHost,
    private readonly feedback: GridFeedback,
  ) {}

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
      onResponderGrant: (e: GridTouch) => {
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
      onResponderMove: (e: GridTouch) => {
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
    this.feedback.tick();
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
    this.feedback.thump();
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
    this.feedback.thump();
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
    this.feedback.tick();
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

  /**
   * 枠の上下のつまみに触れた（触れたらすぐ受け取り、スクロールを止める。受け取るのは、画面の側の PanResponder）。
   * そのあと、指の縦の動き（触れた所からの dy）を dragTo に、離したら endDrag に渡す
   */
  grab(edge: 'start' | 'end') {
    const p = this.props;
    const sel = p?.selection;
    if (!p || !sel) return;
    const span = { start: sel.start, end: sel.end };
    const column = p.rooms.findIndex((r) => r.id === sel.roomId);
    this.drag = { roomId: sel.roomId, origin: span, edge, list: p.byRoom.get(sel.roomId) ?? [], column, lastValid: sel, blocked: false, armed: false };
    this.current = span;
    this.host.setDrag({ edge, from: null, top: this.offsetY });
  }

  /** 枠の端（つまみ）を動かす */
  dragTo(dy: number) {
    const d = this.drag;
    const p = this.props;
    if (!d || !p) return;
    const next = shiftSpan(d.origin, d.edge, dy / PX, d.list, p.rules, p.now);
    if (this.current && next.start === this.current.start && next.end === this.current.end) return;
    this.current = next;
    this.feedback.tick();
    p.onSelect({ roomId: d.roomId, ...next });
  }

  /** 指を離した: 見るだけの会議室の列で離したら、最後に置けた所へ戻す（選んだ時間は、もうその所） */
  endDrag() {
    this.stopScroll();
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.blocked) {
      this.feedback.warn();
      this.host.setBlocked(null);
    }
    this.host.setDrag(null);
  }
}
