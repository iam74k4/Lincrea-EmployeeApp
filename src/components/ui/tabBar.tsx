// 画面の下に浮かせるタブ（勤怠 TiMS の 勤務表・工数・申請・承認）。RN で描く（OS のタブの部品は使わない）。
// 板は GlassSurface（iOS 26 は Liquid Glass、ほかはカードの色の板）。選んだタブは、薄い差し色の粒で囲み、押すとばねで動く。
// 板を横になぞると、粒が指の下に来てついて動き、速さに合わせて少し横に伸びる（ぐにゅっと）。離すと近いタブに吸い付いて、そのタブを開く。
// キーボードが出ているあいだは隠す（Android ではキーボードの上に押し上げられて、入力欄に重なる）。
// タブの画面を並べる入れ物は TabScreens: 一度開いたタブは消さずに隠し、一覧の下を板の分あける（BottomBarSpace。src/components/ui/kit.tsx）。
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassSurface } from '../GlassButton';
import { useColors } from '../../core/theme';
import { Icon, type IconName } from '../../platform/icons';
import { BottomBarSpace } from './kit';
import { useKeyboardShown } from './useKeyboard';
import { ScreenVisible } from './useServerData';

/** 板の高さ・左右の余白・中の余白 */
const HEIGHT = 62;
const SIDE = 16;
const INSET = 4;
/** ホームバーのない端末で、画面の下からあける高さ */
const MIN_BOTTOM = 12;

export type TabItem<K extends string> = { key: K; label: string; icon: IconName; badge?: number };

/** 板の下の端（画面の下から） */
function useBarBottom(): number {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, MIN_BOTTOM);
}

/** タブが画面の下を覆う高さ（一覧の下をあける高さ。板と、その上の少しの間） */
export function useTabBarSpace(): number {
  return useBarBottom() + HEIGHT + 8;
}

/**
 * タブの板の上では、なぞって前の画面に戻らない（板をなぞってタブを切り替える。iOS 26 は画面のどこを右へなぞっても戻る）。
 * タブを持つ画面の Stack.Screen の gestureResponseDistance に渡す（端からの戻るは、そのまま）
 */
export function useTabBarBackDistance(): { bottom: number } {
  const space = useTabBarSpace();
  return { bottom: useWindowDimensions().height - space };
}

/**
 * タブの画面と、下の板。一度開いたタブは消さずに隠す（戻ったときに、スクロールや入力がそのまま）。
 * 隠すときは大きさを保ったまま透明にする（display: none だと、Android でスクロールが先頭に戻る）。
 * 隠れているタブは読み直さず、見えたときに読み直す（ScreenVisible）。どのタブを開いているかは、呼ぶ側が持つ
 */
export function TabScreens<K extends string>({
  items,
  value,
  onChange,
  screens,
}: {
  items: readonly TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  screens: Record<K, () => ReactNode>;
}) {
  const [opened, setOpened] = useState<readonly K[]>([value]);
  if (!opened.includes(value)) setOpened([...opened, value]);
  const barSpace = useTabBarSpace();
  return (
    <BottomBarSpace.Provider value={barSpace}>
      <View style={styles.screens}>
        {items
          .filter((t) => opened.includes(t.key))
          .map(({ key }) => {
            const visible = key === value;
            return (
              <View
                key={key}
                style={[StyleSheet.absoluteFill, !visible && styles.hiddenScreen]}
                pointerEvents={visible ? 'auto' : 'none'}
                accessibilityElementsHidden={!visible}
                importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
              >
                <ScreenVisible.Provider value={visible}>{screens[key]()}</ScreenVisible.Provider>
              </View>
            );
          })}
        <TabBar items={items} value={value} onChange={onChange} />
      </View>
    </BottomBarSpace.Provider>
  );
}

/**
 * 板をなぞる動き（src/components/ui/swipe.tsx と同じく、PanResponder と Animated で、依存を足さずに書く）。
 * 粒は指の下に寄ってきて、そのあとは指の真下についていく（離れたタブからなぞり始めても、指と粒がずれたままにならない）。
 * なぞる速さで少し横に伸びる。端より外はゴムのように 3 割だけ動く。離すと近いタブ（はじいたら一つ先）へ吸い付く
 */
class TabDrag {
  /** 粒の左の位置 */
  readonly x = new Animated.Value(0);
  /** 粒の伸び（1 で元の形） */
  readonly stretch = new Animated.Value(1);
  private cell = 0;
  private index = 0;
  private keys: string[] = [];
  private onChange: (key: string) => void = () => {};
  private now = 0;
  /** 指を置いたときの、粒と指の下とのずれ（なぞり始めに少しずつ詰める） */
  private gap = 0;
  /** 板の左の端（画面の座標） */
  private origin = 0;
  private over = -1;
  readonly pan;

  constructor(private readonly setHover: (i: number | null) => void) {
    this.x.addListener(({ value }) => {
      this.now = value;
    });
    this.pan = PanResponder.create({
      // 横に動いたら、タブのボタンから指を引き取る（押すだけなら、ボタンがそのまま受ける）
      onMoveShouldSetPanResponderCapture: (_, g) => this.cell > 0 && Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (_, g) => {
        this.x.stopAnimation();
        this.gap = this.now - this.under(g.x0);
        this.over = this.slot(this.now);
        this.setHover(this.over);
      },
      onPanResponderMove: (_, g) => {
        const min = INSET;
        const max = INSET + (this.keys.length - 1) * this.cell;
        // 指の真下（粒の真ん中が指に来る位置）へ、最初の 40 ほど動くあいだに寄せきる
        let v = this.under(g.moveX) + this.gap * Math.max(0, 1 - Math.abs(g.dx) / 40);
        if (v < min) v = min - (min - v) * 0.3;
        if (v > max) v = max + (v - max) * 0.3;
        this.x.setValue(v);
        this.stretch.setValue(1 + Math.min(Math.abs(g.vx) * 0.1, 0.15));
        const s = this.slot(v);
        if (s !== this.over) {
          this.over = s;
          this.setHover(s);
          void Haptics.selectionAsync().catch(() => undefined);
        }
      },
      onPanResponderRelease: (_, g) => {
        const to = this.slot(this.now + g.vx * 80);
        this.setHover(null);
        Animated.spring(this.stretch, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 12 }).start();
        Animated.spring(this.x, { toValue: INSET + to * this.cell, velocity: g.vx, useNativeDriver: true, speed: 16, bounciness: 9 }).start();
        if (to !== this.index) this.onChange(this.keys[to]);
      },
      onPanResponderTerminate: () => {
        this.setHover(null);
        Animated.spring(this.stretch, { toValue: 1, useNativeDriver: true }).start();
        Animated.spring(this.x, { toValue: INSET + this.index * this.cell, useNativeDriver: true }).start();
      },
    });
  }

  /** 描くたびに変わる値を受け取る（手の動きの中で使う） */
  update(cell: number, index: number, keys: string[], onChange: (key: string) => void) {
    this.cell = cell;
    this.index = index;
    this.keys = keys;
    this.onChange = onChange;
  }

  /** 板の左の端の位置（画面の座標）を受け取る */
  setOrigin(x: number) {
    this.origin = x;
  }

  /** 指が画面の pageX にあるとき、粒の真ん中が指に来る粒の左の位置 */
  private under(pageX: number): number {
    return pageX - this.origin - this.cell / 2;
  }

  /** 粒の位置にいちばん近いタブ */
  private slot(v: number): number {
    return Math.max(0, Math.min(this.keys.length - 1, Math.round((v - INSET) / this.cell)));
  }
}

export function TabBar<K extends string>({ items, value, onChange }: { items: readonly TabItem<K>[]; value: K; onChange: (key: K) => void }) {
  const c = useColors();
  const bottom = useBarBottom();
  const keyboard = useKeyboardShown();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, items.findIndex((t) => t.key === value));
  const cell = width > 0 ? (width - INSET * 2) / items.length : 0;
  // なぞっている間に粒の下にあるタブ（離すまでは開かず、色だけ変える）
  const [hover, setHover] = useState<number | null>(null);
  const [drag] = useState(() => new TabDrag(setHover));
  const { x, stretch } = drag;
  const placed = useRef(false);
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    drag.update(cell, index, items.map((t) => t.key), onChange as (key: string) => void);
  });
  useEffect(() => {
    if (cell === 0) return;
    const to = INSET + index * cell;
    // 最初の位置は動かさずに置く（開いたときに粒が端から滑ってこないように）
    if (!placed.current) {
      placed.current = true;
      x.setValue(to);
      return;
    }
    Animated.spring(x, { toValue: to, useNativeDriver: true, speed: 18, bounciness: 7 }).start();
  }, [x, index, cell]);
  if (keyboard) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      <GlassSurface style={styles.bar}>
        <View
          ref={rowRef}
          accessibilityRole="tablist"
          style={styles.row}
          onLayout={(e) => {
            setWidth(e.nativeEvent.layout.width);
            rowRef.current?.measureInWindow((left) => drag.setOrigin(left));
          }}
          {...drag.pan.panHandlers}
        >
          {cell > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.pill,
                {
                  width: cell,
                  backgroundColor: c.iconTile,
                  transform: [
                    { translateX: x },
                    { scaleX: stretch },
                    { scaleY: stretch.interpolate({ inputRange: [1, 1.15], outputRange: [1, 0.92], extrapolate: 'clamp' }) },
                  ],
                },
              ]}
            />
          ) : null}
          {items.map((t, i) => {
            const on = hover === null ? t.key === value : i === hover;
            const tint = on ? c.accent : c.text;
            return (
              <Pressable
                key={t.key}
                onPress={() => {
                  if (on) return;
                  Haptics.selectionAsync().catch(() => {});
                  onChange(t.key);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.badge ? `${t.label}、${t.badge}件` : t.label}
                style={styles.item}
              >
                <View>
                  <Icon name={t.icon} size={22} weight={on ? 'semibold' : 'regular'} tintColor={tint} />
                  {t.badge ? (
                    <View style={[styles.badge, { backgroundColor: c.dangerFill }]}>
                      <Text style={[styles.badgeText, { color: c.onAccent }]} maxFontSizeMultiplier={1.3}>{t.badge > 99 ? '99+' : t.badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.label, { color: tint }, on && styles.labelOn]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  screens: { flex: 1 },
  hiddenScreen: { opacity: 0 },
  wrap: { position: 'absolute', left: SIDE, right: SIDE, alignItems: 'center' },
  bar: { width: '100%', maxWidth: 520, height: HEIGHT, borderRadius: HEIGHT / 2 },
  row: { flex: 1, flexDirection: 'row', paddingHorizontal: INSET },
  pill: { position: 'absolute', left: 0, top: INSET, bottom: INSET, borderRadius: (HEIGHT - INSET * 2) / 2 },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { fontSize: 11, fontWeight: '500' },
  labelOn: { fontWeight: '700' },
  badge: { position: 'absolute', top: -4, left: 14, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 11, fontWeight: '700' },
});
