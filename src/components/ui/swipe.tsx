// 左へスワイプして消せる行（休憩・工数、勤務表の日）。依存を足さずに、React Native の PanResponder と Animated で書く。
// 少し引くと、行の右に赤い「削除」が出る。高さは行の高さから上下 10 ずつ引いたもの（時刻の行の札と同じ余白）で、角の丸みは札と同じ 10。
// 休憩の行では時刻の札と同じ 36 になり、何段もある工数の行では、かたまりの高さいっぱいになる。後ろはカードの地のまま。
// 行の半分より先まで引いて離すと、そのまま消す。開いているときに行を触る、ほかの行を開く、画面のほかの所を触る（スクロールも）と閉じる。
// 区切りの線は、動く行ではなくこの外枠に引く（行と一緒に線が動かないように。中の行には first を渡して線を引かせない）。
// 読み上げでは、閉じていても「削除」のボタンを読める（スワイプできなくても消せる）。
// keep の行（勤務表の日）は、消しても行が残る（未登録の行になる）ので、横へ流して詰めずに、閉じてから onDelete を呼ぶ（呼ぶ側が確かめてから消す）。
// lead を渡すと、右へもスワイプでき、行の左に青い操作（勤務表の日の「申請」）が出る。押すか、行の半分より先まで引いて離すと、閉じてから呼ぶ。
// 消せない行（enabled が false）でも、lead があれば右へは引ける。
import * as Haptics from 'expo-haptics';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Animated, LayoutAnimation, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import { useColors } from '../../core/theme';

/** 「削除」「申請」の幅と、端の余白 */
const BUTTON = 64;
const EDGE = 16;
/** 開いたときに行が横へ動く幅 */
const OPEN = BUTTON + EDGE;
/** 札の上下の余白（時刻の行の上下の余白と同じ） */
const INSET = 10;
/** 低い行（勤務表の登録のない休日）の札の上下の余白（札がつぶれて、文字がはみ出さないように） */
const COMPACT_INSET = 4;
/** 行の幅のこの割合より先まで引いて離したら、そのまま消す */
const FULL = 0.5;

/** 同じ画面のスワイプの行をまとめる（開くのは 1 つだけ。ほかの所を触ったら閉じる） */
class SwipeGroupState {
  private open: { row: object; close: () => void } | null = null;
  private touched: object | null = null;

  /** 行が開いた。前に開いていた行は閉じる */
  opened(row: object, close: () => void) {
    if (this.open && this.open.row !== row) this.open.close();
    this.open = { row, close };
  }

  closed(row: object) {
    if (this.open?.row === row) this.open = null;
  }

  /** 開いている行を閉じる（画面の外のボタン〔見出しの右上など〕を押したとき。画面の onTouchStart が届かない） */
  closeOpen() {
    this.open?.close();
    this.open = null;
  }

  /** 行の中に触れた（画面の onTouchStart より先に呼ばれる） */
  touch(row: object) {
    this.touched = row;
  }

  /** 画面のどこかに触れた。開いている行の外なら閉じる */
  screenTouch() {
    if (this.open && this.touched !== this.open.row) {
      this.open.close();
      this.open = null;
    }
    this.touched = null;
  }
}

const SwipeGroupContext = createContext<SwipeGroupState | null>(null);

/** 画面に 1 つ持つ。返す onTouchStart を画面（Screen）に渡す */
export function useSwipeGroup() {
  const [group] = useState(() => new SwipeGroupState());
  return { group, onTouchStart: () => group.screenTouch(), close: () => group.closeOpen() };
}

export function SwipeGroup({ group, children }: { group: SwipeGroupState; children: ReactNode }) {
  return <SwipeGroupContext.Provider value={group}>{children}</SwipeGroupContext.Provider>;
}

/** 1 つの行の動き（手の動きの間に描き直さないよう、useState に入れたこのクラスに持つ） */
class SwipeState {
  x = new Animated.Value(0);
  base = 0;
  now = 0;
  past = false;
  width = 0;
  group: SwipeGroupState | null = null;
  onDelete: () => void = () => undefined;
  /** 左へ引いて消せるか */
  enabled = true;
  /** 右へ引いたときの操作（なければ右へは引けない） */
  onLead: (() => void) | null = null;
  keep = false;
  readonly pan;

  constructor() {
    this.pan = PanResponder.create({
      // 開いているときは、行の中の欄を押させず、触れたら閉じる
      onStartShouldSetPanResponderCapture: () => this.base !== 0,
      // 横にはっきり引いたときだけ受け取る（縦のスクロールや、欄を押すのは邪魔しない）。閉じているときは、操作のある向きだけ
      onMoveShouldSetPanResponderCapture: (_, g) =>
        Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5 && (this.base !== 0 || (g.dx < 0 ? this.enabled : this.onLead !== null)),
      onPanResponderGrant: () => {
        this.past = false;
      },
      onPanResponderMove: (_, g) => {
        const v = Math.min(this.onLead ? this.width : 0, Math.max(this.enabled ? -this.width : 0, this.base + g.dx));
        this.now = v;
        this.x.setValue(v);
        const past = Math.abs(v) > this.width * FULL;
        if (past !== this.past) {
          this.past = past;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
      },
      onPanResponderRelease: (_, g) => this.settle(g.dx, g.dy, g.vx),
      onPanResponderTerminate: () => this.settle(0, 99, 0),
      onPanResponderTerminationRequest: () => false,
    });
  }

  /** 描くたびに変わる値を受け取る（手の動きの中で使う） */
  update(group: SwipeGroupState | null, onDelete: () => void, enabled: boolean, keep: boolean, onLead: (() => void) | null) {
    this.group = group;
    this.onDelete = onDelete;
    this.enabled = enabled;
    this.keep = keep;
    this.onLead = onLead;
  }

  measured(width: number) {
    this.width = width;
  }

  to(v: number) {
    this.base = v;
    this.now = v;
    if (v === 0) this.group?.closed(this);
    else this.group?.opened(this, () => this.to(0));
    Animated.spring(this.x, { toValue: v, useNativeDriver: true, speed: 20, bounciness: 0 }).start();
  }

  remove() {
    if (this.keep) {
      this.to(0);
      this.onDelete();
      return;
    }
    this.base = 0;
    this.group?.closed(this);
    Animated.timing(this.x, { toValue: -this.width, duration: 160, useNativeDriver: true }).start(() => {
      // 下の行が飛ばずに詰まるように
      LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
      this.onDelete();
      // 消した行がそのまま残る（同じ key で描き直す。1 つだけの工数を空にしたとき）ときのために、閉じた位置へ戻す
      this.x.setValue(0);
      this.now = 0;
    });
  }

  /** 右の操作: 閉じてから呼ぶ */
  lead() {
    this.to(0);
    this.onLead?.();
  }

  settle(dx: number, dy: number, vx: number) {
    // 開いているときに行を触っただけなら閉じる
    if (this.base !== 0 && Math.abs(dx) < 6 && Math.abs(dy) < 6) return this.to(0);
    if (this.now < -this.width * FULL) return this.remove();
    if (this.now > this.width * FULL) return this.lead();
    if (this.now > 0) {
      if (vx < -0.3) return this.to(0);
      return this.to(this.now > OPEN / 2 || vx > 0.5 ? OPEN : 0);
    }
    if (vx > 0.3) return this.to(0);
    this.to(this.now < -OPEN / 2 || vx < -0.5 ? -OPEN : 0);
  }
}

/**
 * 左へスワイプして消せる行。
 * first はカードの最初の行（上に区切りの線を引かない）。
 * label は読み上げの「削除」のボタンの名前（例「休憩1 を削除」）。enabled が false なら、引けず「削除」も出さない。
 * title は、そのボタンに見える文字（既定は「削除」。一覧から外すだけの行は「外す」）。
 * keep は、消しても行が残るとき（上の説明）。
 * compact は、低い行（札の上下の余白を小さくする）。
 * lead は、右へ引いたときに左に出す操作（title は見える名前、label は読み上げの名前。例「12/08(火) の新規申請」）。
 */
export function SwipeToDelete({
  children,
  onDelete,
  label,
  title = '削除',
  first,
  enabled = true,
  keep = false,
  compact = false,
  lead,
}: {
  children: ReactNode;
  onDelete: () => void;
  label: string;
  title?: string;
  first?: boolean;
  enabled?: boolean;
  keep?: boolean;
  compact?: boolean;
  lead?: { title: string; label: string; onPress: () => void };
}) {
  const c = useColors();
  const group = useContext(SwipeGroupContext);
  const [s] = useState(() => new SwipeState());
  const sync = () => s.update(group, onDelete, enabled, keep, lead?.onPress ?? null);
  const movable = enabled || lead !== undefined;

  return (
    <View
      onLayout={(e) => s.measured(e.nativeEvent.layout.width)}
      onTouchStart={() => {
        sync();
        group?.touch(s);
      }}
      style={[styles.frame, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}
    >
      {lead ? (
        <View style={[StyleSheet.absoluteFill, styles.underLead, compact && styles.compact]} pointerEvents="box-none">
          <Pressable
            onPress={() => {
              sync();
              s.lead();
            }}
            accessibilityRole="button"
            accessibilityLabel={lead.label}
            style={({ pressed }) => [styles.button, { backgroundColor: c.accent, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[styles.buttonText, { color: c.onAccent }]}>{lead.title}</Text>
          </Pressable>
        </View>
      ) : null}
      {enabled ? (
        <View style={[StyleSheet.absoluteFill, styles.under, compact && styles.compact]} pointerEvents="box-none">
          <Pressable
            onPress={() => {
              sync();
              s.remove();
            }}
            accessibilityRole="button"
            accessibilityLabel={label}
            style={({ pressed }) => [styles.button, { backgroundColor: c.dangerFill, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[styles.buttonText, { color: c.onAccent }]}>{title}</Text>
          </Pressable>
        </View>
      ) : null}
      <Animated.View {...(movable ? s.pan.panHandlers : null)} style={{ backgroundColor: c.card, transform: [{ translateX: s.x }] }}>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
  under: { alignItems: 'flex-end', paddingRight: EDGE, paddingVertical: INSET },
  underLead: { alignItems: 'flex-start', paddingLeft: EDGE, paddingVertical: INSET },
  compact: { paddingVertical: COMPACT_INSET },
  button: { flex: 1, width: BUTTON, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
