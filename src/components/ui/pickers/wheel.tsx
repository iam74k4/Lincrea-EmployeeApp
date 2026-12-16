// 時刻・時間のシートの中の、回して選ぶ列（ダイヤル）。
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import * as Haptics from 'expo-haptics';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColors } from '../../../core/theme';

const DIAL_ROW = 44;
const DIAL_SHOWN = 5;
/**
 * 開いたときに作る行は、始めの位置の上下 FIRST_SPAN 行だけ。残りは、描いたあと 1 コマごとに上下 SPAN_STEP 行ずつ足す。
 * 時と分で 600 行ほどを一度に作ると、シートを開くのがそれだけ遅れる（2026-12-16 に開発用のビルドで測って、1 回の描画に約 0.2 秒）
 */
const FIRST_SPAN = 12;
const SPAN_STEP = 20;

/** ダイヤルの 1 行。真ん中から離れるほど、薄く、奥へ傾く。行ごとの動きは、行を作るときに一度だけ作る */
const WheelRow = memo(function WheelRow({ label, index, scrollY, color }: { label: string; index: number; scrollY: Animated.Value; color: string }) {
  const motion = useMemo(() => {
    const range = [(index - 2) * DIAL_ROW, index * DIAL_ROW, (index + 2) * DIAL_ROW];
    return {
      opacity: scrollY.interpolate({ inputRange: range, outputRange: [0.3, 1, 0.3], extrapolate: 'clamp' }),
      transform: [
        { perspective: 600 },
        { rotateX: scrollY.interpolate({ inputRange: range, outputRange: ['-50deg', '0deg', '50deg'], extrapolate: 'clamp' }) },
      ],
    };
  }, [index, scrollY]);
  return (
    <Animated.View style={[styles.wheelItem, motion]}>
      <Text style={[styles.wheelText, { color }]}>{label}</Text>
    </Animated.View>
  );
});

/**
 * 回して選ぶ列（ダイヤル）。端で止まらず、ぐるぐる回る（59 の下に 00。iPhone の時刻の選び方と同じ）。
 * 同じ並びを何回も続けて置き、止まったら真ん中の並びの同じ値へ、見た目を変えずに移る。
 * 真ん中に来た値が変わるたびに、小さく震えて知らせる
 */
export const Wheel = memo(function Wheel({
  values,
  value,
  onPick,
  name,
}: {
  values: { label: string; value: number }[];
  value: number;
  onPick: (v: number) => void;
  name: string;
}) {
  const c = useColors();
  // 回すたびに親が描き直しても、行を作り直さないように、最新の onPick は ref で持つ
  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  });
  const n = values.length;
  const copies = Math.max(5, Math.ceil(12000 / (n * DIAL_ROW))) | 1;
  const mid = Math.floor(copies / 2);
  // 始めの位置は、開いたときの値で一度だけ決める（回すたびに value が変わっても、位置を動かし直さない）
  const [startIndex] = useState(() => mid * n + Math.max(0, values.findIndex((v) => v.value === value)));
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const at = useRef(startIndex);
  const [scrollY] = useState(() => new Animated.Value(startIndex * DIAL_ROW));
  const rows = useMemo(() => Array.from({ length: copies * n }, (_, i) => values[i % n]), [copies, n, values]);
  // 止まる位置は、行ごとの位置で渡す（snapToInterval は Android で画素に丸めた幅を足していくので、遠い行ほどずれる）
  const stops = useMemo(() => rows.map((_, i) => i * DIAL_ROW), [rows]);

  // 真ん中に来た値が変わったら、選んだことにして、小さく震える
  useEffect(() => {
    const id = scrollY.addListener(({ value: y }) => {
      const i = Math.round(y / DIAL_ROW);
      if (i === at.current || i < 0 || i >= rows.length) return;
      at.current = i;
      void Haptics.selectionAsync().catch(() => undefined);
      pickRef.current(rows[i].value);
    });
    return () => scrollY.removeListener(id);
  }, [scrollY, rows]);

  // 作る行の範囲（始めの位置の上下 span 行）。全部の行がそろうまで、1 コマごとに広げる。
  // まだ作っていない上と下は、同じ高さの空きを置く（中身の高さと行の位置は、始めから変わらない）
  const [span, setSpan] = useState(FIRST_SPAN);
  const from = Math.max(0, startIndex - span);
  const to = Math.min(rows.length, startIndex + span + 1);
  useEffect(() => {
    if (from === 0 && to === rows.length) return;
    const id = requestAnimationFrame(() => setSpan((n) => n + SPAN_STEP));
    return () => cancelAnimationFrame(id);
  }, [from, to, rows.length]);
  // 回すたびに親が描き直しても、行の並びを作り直さない（行そのものも、WheelRow が覚えている）
  const items = useMemo(
    () => rows.slice(from, to).map((v, k) => <WheelRow key={from + k} label={v.label} index={from + k} scrollY={scrollY} color={c.text} />),
    [rows, from, to, scrollY, c.text],
  );

  // 指が触れているあいだ（合わせ直さない）
  const dragging = useRef(false);
  // 自分で動かした（scrollTo）あとの「止まった」の知らせ（onMomentumScrollEnd）を、一度だけ聞き流す。
  // React Native は scrollTo で動かし終えたとき（途中で止められたときも）にもこの知らせを出すので、
  // そこでまた合わせ直すと、合わせ直しが前の合わせ直しを途中で止めて、また知らせが来る、の輪になり、
  // 行の途中で止まったまま、指で回しても動かなくなる
  const moved = useRef(false);
  const settle = (y: number) => {
    if (dragging.current) return;
    const i = Math.round(y / DIAL_ROW);
    const k = ((i % n) + n) % n;
    const centered = mid * n + k;
    // 真ん中の写しへ戻す。Android は 1 行（44）がちょうどの画素にならず、遠い行ほど止まる所が半行ずれるので、
    // 同じ行でも、ずれていれば行にぴったり合わせ直す
    if (centered !== i) {
      moved.current = true;
      ref.current?.scrollTo({ y: centered * DIAL_ROW + (y - i * DIAL_ROW), animated: false });
    }
    if (Math.abs(y - i * DIAL_ROW) > 0.5) {
      moved.current = true;
      ref.current?.scrollTo({ y: centered * DIAL_ROW, animated: true });
    }
    at.current = centered;
  };
  // 止まる前に続けてはじくと、止まったときの戻し（settle）が来ないまま進み、並びの端に着いて回らなくなる。
  // 指を置いたときに、真ん中の並びから離れていたら、同じ値の真ん中の行へ、見た目を変えずに移す
  const recenter = (y: number) => {
    const i = Math.round(y / DIAL_ROW);
    if (Math.abs(i - (mid * n + (((i % n) + n) % n))) < n) return;
    const centered = mid * n + (((i % n) + n) % n);
    ref.current?.scrollTo({ y: centered * DIAL_ROW + (y - i * DIAL_ROW), animated: false });
    at.current = centered;
  };
  const step = (d: number) => {
    const k = (((at.current + d) % n) + n) % n;
    const i = mid * n + k;
    at.current = i;
    ref.current?.scrollTo({ y: i * DIAL_ROW, animated: true });
    onPick(values[k].value);
  };

  return (
    <View
      style={styles.wheel}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={name}
      accessibilityValue={{ text: values.find((v) => v.value === value)?.label }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      {/* 選んでいる行の帯。シートの面とカードが同じ色（ダーク）のときは、押した色にして見えるようにする */}
      <View pointerEvents="none" style={[styles.wheelBand, { backgroundColor: c.sheet === c.card ? c.pressed : c.card }]} />
      <Animated.ScrollView
        ref={ref}
        showsVerticalScrollIndicator={false}
        snapToOffsets={stops}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: startIndex * DIAL_ROW }}
        onLayout={() => ref.current?.scrollTo({ y: at.current * DIAL_ROW, animated: false })}
        contentContainerStyle={{ paddingVertical: ((DIAL_SHOWN - 1) / 2) * DIAL_ROW }}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
        onScrollBeginDrag={(e) => {
          dragging.current = true;
          recenter(e.nativeEvent.contentOffset.y);
        }}
        onMomentumScrollEnd={(e) => {
          if (moved.current) {
            moved.current = false;
            return;
          }
          settle(e.nativeEvent.contentOffset.y);
        }}
        onScrollEndDrag={(e) => {
          dragging.current = false;
          // はじかずに指を離したとき（惰性がない）は、ここで止まる
          if (!e.nativeEvent.velocity?.y) settle(e.nativeEvent.contentOffset.y);
        }}
      >
        <View style={{ height: from * DIAL_ROW }} />
        {items}
        <View style={{ height: (rows.length - to) * DIAL_ROW }} />
      </Animated.ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  wheel: { flex: 1, height: DIAL_ROW * DIAL_SHOWN, justifyContent: 'center' },
  wheelBand: { position: 'absolute', left: 0, right: 0, top: ((DIAL_SHOWN - 1) / 2) * DIAL_ROW, height: DIAL_ROW, borderRadius: 10 },
  wheelItem: { height: DIAL_ROW, alignItems: 'center', justifyContent: 'center' },
  wheelText: { fontSize: 24, fontVariant: ['tabular-nums'] },
});
