// 作り替えた画面で使う、共通の見た目の部品（地・カードの組・行・ボタン・入力欄・タブ・しるし）。
// 色は src/core/theme.ts、大きさは sizes。iOS の「設定」アプリのような、地の上に白いカードを並べる形にそろえる。
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { GlassButton, useGlass } from '../GlassButton';
import { UnavailableView } from '../UnavailableView';
import { Icon } from '../../platform/icons';
import { sizes, useColors } from '../../core/theme';
import { revealFocusedInput, useKeyboardOverlap } from './useKeyboard';
import type { LoadFailure } from './useServerData';

/**
 * この中の Button は、浮かせる操作の部品（下に固定したボタン・シートの中のボタン）として描く:
 * ガラスが使える端末では Liquid Glass のボタンにする（src/components/GlassButton.tsx。使えなければ、いままでのボタン）
 */
const Floating = createContext(false);

export function OnGlass({ children }: { children: ReactNode }) {
  return <Floating.Provider value>{children}</Floating.Provider>;
}

/**
 * 画面の下に浮かせたタブ（src/components/ui/tabBar.tsx）が覆う高さ。タブの中の画面は、一覧の下をこの高さだけあけ、
 * 下に固定するもの（footer）をタブの上に載せる。キーボードが出ているあいだは、タブはキーボードの陰になるので数えない
 */
export const BottomBarSpace = createContext(0);

/**
 * 画面の下に固定するもの。ガラスが使えるときは、帯を透明にして一覧の上に浮かせる（一覧はボタンの下まで流れる）。
 * 使えないときは、いままでどおり地の色の帯に線を引いて、一覧の下に置く。onHeight は、一覧の下にあける高さ。
 * キーボードが出ているあいだは、キーボードの上に載せる（keyboard は、キーボードが画面の下を覆う高さ）。
 * 下の余白は、ホームバーをよけるためのものなので、キーボードの上では詰める
 */
function FixedFooter({ children, onHeight, keyboard, bar }: { children: ReactNode; onHeight: (height: number) => void; keyboard: number; bar: number }) {
  const c = useColors();
  const glass = useGlass();
  // キーボードがなければ、下のタブの上に載せる（タブがホームバーをよけているので、下の余白は詰める）
  const below = keyboard > 0 ? keyboard : bar;
  return (
    <View
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      style={[
        styles.footer,
        below > 0 && styles.footerOnKeyboard,
        glass
          ? [styles.footerFloat, { bottom: below }]
          : { marginBottom: below, backgroundColor: c.background, borderTopColor: c.separator, borderTopWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <OnGlass>{children}</OnGlass>
    </View>
  );
}

/**
 * 画面の下の作り（下に固定した帯と、キーボード）。
 *   - space: 浮かせた帯のぶん、一覧の下をあける高さ（浮かせないときは 0）
 *   - lift: キーボードが出ているあいだ、一覧の枠の下をあける高さ。一覧はキーボード（と、その上に載せた帯）の上で終わる
 *     （帯の下まで流したままだと、選んだ欄を見せたときに帯の陰に入る）。浮かせない帯は一覧の下にあり、帯が一覧を持ち上げるので 0
 *   - 一覧の中で選んだ欄がキーボードや帯の陰になったら、見える所まで動かす（reveal を、一覧の口で呼ぶ）
 * root は画面の地（キーボードが、その下をどれだけ覆うかを測る）
 */
function useBottom(root: RefObject<ComponentRef<typeof View> | null>, footer: ReactNode, reveal: () => void) {
  const glass = useGlass();
  const keyboard = useKeyboardOverlap(root);
  const bar = useContext(BottomBarSpace);
  const [height, setHeight] = useState(0);
  const space = glass && footer ? height : 0;
  // 一覧の下をあける高さ: 浮かせた帯と、下のタブ（浮かせない帯は一覧の下にあり、タブの上に載るので、タブのぶんはあけない）
  const under = keyboard === 0 ? space + (footer && !glass ? 0 : bar) : 0;
  const lift = keyboard > 0 && !(footer && !glass) ? keyboard + space : 0;
  const revealRef = useRef(reveal);
  useEffect(() => {
    revealRef.current = reveal;
  });
  useEffect(() => {
    if (lift > 0 || keyboard > 0) revealRef.current();
  }, [keyboard, lift]);
  return {
    keyboard,
    bar,
    setFooterHeight: setHeight,
    /** 一覧の枠 */
    frameStyle: [styles.fill, lift > 0 && { marginBottom: lift }],
    /** 一覧の中身の下（浮かせた帯の下まで流すときだけ、帯のぶんをあける） */
    contentPadding: under > 0 ? { paddingBottom: under + 16 } : undefined,
    indicatorInsets: under > 0 ? { bottom: under } : undefined,
  };
}

/** 画面の地（縦に流れる）。refreshing と onRefresh を渡すと、下に引いて読み直せる */
export function Screen({
  children,
  refreshing,
  onRefresh,
  footer,
  onTouchStart,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** 画面の下に固定するもの（登録ボタンなど） */
  footer?: ReactNode;
  /** 中のどこかに触れたとき（スクロールの始まりも。開いたスワイプの行を閉じるのに使う） */
  onTouchStart?: () => void;
}) {
  const c = useColors();
  const root = useRef<ComponentRef<typeof View>>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const bottom = useBottom(root, footer, () => {
    const s = scroll.current;
    if (s) revealFocusedInput({ content: s.getInnerViewRef(), frame: s.getNativeScrollRef(), scrollTo: (y) => s.scrollTo({ y, animated: true }) });
  });
  return (
    <View ref={root} style={[styles.fill, { backgroundColor: c.background }]}>
      <ScrollView
        ref={scroll}
        style={bottom.frameStyle}
        contentContainerStyle={[styles.content, bottom.contentPadding]}
        scrollIndicatorInsets={bottom.indicatorInsets}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onTouchStart={onTouchStart}
        refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} /> : undefined}
      >
        {children}
      </ScrollView>
      {footer ? (
        <FixedFooter onHeight={bottom.setFooterHeight} keyboard={bottom.keyboard} bar={bottom.bar}>
          {footer}
        </FixedFooter>
      ) : null}
    </View>
  );
}

/**
 * 長い一覧の画面（承認待ち・自分の申請・ランキング・資格の検索結果）。FlatList で、見えている行だけを描く。
 * 見た目は Screen の中の Section と同じ1枚のカード。最初と最後の行が、カードの上下の角を丸める（MyAppRow と同じ）。
 * 絞り込み・見出し・読み込みの知らせ（Loaded）は header に入れる（一覧の上に、Screen と同じ間をあけて並ぶ）。
 * title は、カードの上の小見出し（行があるときだけ出す）。
 * renderItem は、行ごとに作り直さない関数を渡し、行は React.memo にする（打つたび・選ぶたびに、全部の行を描き直さない）
 * revealOn が変わったとき（検索し直したときなど）、行の見出しが画面の下半分にあれば、見出しが上に来るまで送る
 * （条件の欄が長いと、小さい画面では結果が下に隠れる）
 */
export function CardList<T>({
  items,
  keyExtractor,
  renderItem,
  header,
  title,
  refreshing,
  onRefresh,
  footer,
  revealOn,
  onEndReached,
  loadingMore,
}: {
  items: readonly T[];
  keyExtractor: (item: T, index: number) => string;
  /** 行（Row など）。first はカードの最初の行（上に線を引かない） */
  renderItem: (item: T, first: boolean) => ReactElement;
  header?: ReactNode;
  title?: string;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** 画面の下に固定するもの（Screen と同じ） */
  footer?: ReactNode;
  /** これが変わったら、行の見出しまで送る（上の説明） */
  revealOn?: unknown;
  /** 下の端まで送ったとき（一覧の続きを読む）。開いただけでは呼ばない（人が送ってから） */
  onEndReached?: () => void;
  /** 続きを読んでいるあいだ、一覧の下に読み込み中のしるしを出す */
  loadingMore?: boolean;
}) {
  const c = useColors();
  const root = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<FlatList<T>>(null);
  const head = useRef<ComponentRef<typeof View>>(null);
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  // 上のバーの下の高さ（一覧の中身が、どこから見え始めるか）。開いたとき、まだ送っていないうちに測る
  const topInset = useRef<number | null>(null);
  const measureTop = () => {
    const l = list.current;
    const content = l?.getScrollResponder()?.getInnerViewRef();
    const frame = l?.getNativeScrollRef();
    if (topInset.current !== null || !head.current || !content || !frame) return;
    head.current.measureLayout(
      content,
      (_x, top) => {
        head.current?.measureInWindow((_x2, y) => {
          frame.measureInWindow((_x3, frameY) => {
            // 送っていないとき、中身の top の点は frameY + top + 上のあき に見える
            topInset.current = y - frameY - top;
          });
        });
      },
      () => {},
    );
  };
  const hasItems = items.length > 0;
  useEffect(() => {
    if (revealOn === undefined || !hasItems) return;
    const id = requestAnimationFrame(() => {
      const l = list.current;
      const content = l?.getScrollResponder()?.getInnerViewRef();
      const frame = l?.getNativeScrollRef();
      const t = titleRef.current;
      if (!l || !content || !frame || !t) return;
      t.measureLayout(
        content,
        (_x, top) => {
          t.measureInWindow((_x2, y) => {
            frame.measureInWindow((_x3, frameY, _w, frameHeight) => {
              if (y < frameY + frameHeight / 2) return; // もう見えている
              l.scrollToOffset({ offset: top - (topInset.current ?? 0) - 8, animated: true });
            });
          });
        },
        () => {},
      );
    });
    return () => cancelAnimationFrame(id);
  }, [revealOn, hasItems]);
  const bottom = useBottom(root, footer, () => {
    const l = list.current;
    if (l) revealFocusedInput({ content: l.getScrollResponder()?.getInnerViewRef(), frame: l.getNativeScrollRef(), scrollTo: (y) => l.scrollToOffset({ offset: y, animated: true }) });
  });
  // 開いただけで下の端に届く短い一覧で、続きを読みに行かないよう、人が送ってからにする
  const dragged = useRef(false);
  const last = items.length - 1;
  const renderCell = useCallback(
    ({ item, index }: ListRenderItemInfo<T>) => (
      <View style={[styles.listCell, { backgroundColor: c.card }, index === 0 && styles.listFirst, index === last && styles.listLast]}>{renderItem(item, index === 0)}</View>
    ),
    [renderItem, c.card, last],
  );
  return (
    <View ref={root} style={[styles.fill, { backgroundColor: c.background }]}>
      <FlatList
        ref={list}
        style={bottom.frameStyle}
        data={items}
        keyExtractor={keyExtractor}
        renderItem={renderCell}
        ListHeaderComponent={
          <>
            <View ref={head} style={styles.listHead} onLayout={measureTop}>
              {header}
            </View>
            {items.length === 0 ? null : title ? (
              <Text ref={titleRef} style={[styles.sectionTitle, styles.listTitle, { color: c.textSecondary }]} accessibilityRole="header">
                {title}
              </Text>
            ) : (
              <View style={styles.listGap} />
            )}
          </>
        }
        contentContainerStyle={[styles.listContent, bottom.contentPadding]}
        scrollIndicatorInsets={bottom.indicatorInsets}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} /> : undefined}
        onScrollBeginDrag={() => {
          dragged.current = true;
        }}
        onEndReached={onEndReached ? () => dragged.current && onEndReached() : undefined}
        onEndReachedThreshold={0.5}
        ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.spinner} color={c.textSecondary} accessibilityLabel="読み込み中" /> : undefined}
      />
      {footer ? (
        <FixedFooter onHeight={bottom.setFooterHeight} keyboard={bottom.keyboard} bar={bottom.bar}>
          {footer}
        </FixedFooter>
      ) : null}
    </View>
  );
}

export type LoadedProps<T> = {
  data: T | null;
  failure: LoadFailure | null;
  loading: boolean;
  onRetry: () => void;
  children: (data: T) => ReactNode;
};

/**
 * 読み込み中・読めなかったときの中身。data があれば children(data) を出す。読み直しの失敗は、上に小さく知らせる。
 * signIn は、サインインのシートを閉じて読めなかったとき（failure.kind が 'signIn'）に出す文: 「いま使えません」ではなく、
 * サインインが要ることと「サインイン」の押し手を出す（押すと読み直し、シートが開く）。会議室予約と金券が渡す
 */
export function Loaded<T>({ data, failure, loading, onRetry, children, signIn }: LoadedProps<T> & { signIn?: string }) {
  const c = useColors();
  if (data === null) {
    if (failure?.kind === 'signIn' && signIn) {
      return (
        <View style={styles.signIn}>
          <Text style={[styles.signInTitle, { color: c.text }]} accessibilityRole="header">
            サインインが必要です
          </Text>
          <Text style={[styles.signInText, { color: c.textSecondary }]}>{signIn}</Text>
          <Button title="サインイン" onPress={onRetry} />
        </View>
      );
    }
    if (failure) return <UnavailableView kind={failure.kind === 'offline' ? 'offline' : 'server'} message={failure.message} onRetry={onRetry} />;
    return <ActivityIndicator style={styles.spinner} color={c.textSecondary} accessibilityLabel="読み込み中" />;
  }
  return (
    <>
      {failure ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={`新しくできませんでした。${failure.message}。もう一度読み込む`}
          style={[styles.staleNote, { backgroundColor: c.card }]}
        >
          <Text style={[styles.staleTitle, { color: c.danger }]}>新しくできませんでした</Text>
          <Text style={[styles.note, { color: c.textSecondary }]}>{failure.message}</Text>
          <Text style={[styles.link, { color: c.accent }]}>もう一度読み込む</Text>
        </Pressable>
      ) : null}
      {children(data)}
    </>
  );
}

/** カードの組（見出し・下の説明つき）。trailing は見出しの右に置くもの（合計など） */
export function Section({ title, footer, trailing, children, style }: { title?: string; footer?: string; trailing?: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const head = title ? (
    <Text style={[styles.sectionTitle, { color: c.textSecondary }]} accessibilityRole="header">
      {title}
    </Text>
  ) : null;
  return (
    <View style={[styles.section, style]}>
      {trailing ? (
        <View style={styles.sectionHead}>
          {/* 見出しがなくても、右に寄せる */}
          {head ?? <View />}
          {trailing}
        </View>
      ) : (
        head
      )}
      <View style={[styles.card, { backgroundColor: c.card }]}>{children}</View>
      {footer ? <Text style={[styles.sectionFooter, { color: c.textSecondary }]}>{footer}</Text> : null}
    </View>
  );
}

/** カードの中の1行。onPress があれば押せて、右に ›。value は右寄せ、detail は下に小さく */
export function Row({
  label,
  value,
  detail,
  onPress,
  tint,
  accessory,
  trailing,
  first,
  disabled,
  spoken,
}: {
  label: string;
  value?: string;
  detail?: string;
  /** 読み上げの文（見た目と違うことを読ませたいとき。ないときは label・value・detail） */
  spoken?: string;
  onPress?: () => void;
  /** value の色（状態の色など） */
  tint?: string;
  /** 左に置くもの（アイコンなど） */
  accessory?: ReactNode;
  /** 右に置くもの（状態のしるしなど） */
  trailing?: ReactNode;
  /** カードの最初の行（上に線を引かない） */
  first?: boolean;
  disabled?: boolean;
}) {
  const c = useColors();
  const body = (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}>
      {accessory}
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: disabled ? c.textSecondary : c.text }]}>{label}</Text>
        {detail ? <Text style={[styles.rowDetail, { color: c.textSecondary }]}>{detail}</Text> : null}
      </View>
      {value !== undefined ? (
        <Text style={[styles.rowValue, { color: tint ?? c.textSecondary }]} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {trailing}
      {onPress ? <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.textSecondary} /> : null}
    </View>
  );
  const a11y = spoken ?? [label, value, detail].filter(Boolean).join('、');
  if (!onPress) return <View accessible accessibilityLabel={a11y}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => pressed && { backgroundColor: c.pressed }}
    >
      {body}
    </Pressable>
  );
}

/** 大きなボタン。primary は塗り、secondary は薄い地、destructive は赤い文字 */
export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  busy,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'destructive';
  disabled?: boolean;
  busy?: boolean;
}) {
  const c = useColors();
  const floating = useContext(Floating);
  const glass = useGlass();
  const background = kind === 'primary' ? c.accent : c.card;
  const color = kind === 'primary' ? c.onAccent : kind === 'destructive' ? c.danger : c.accent;
  // 浮かせるボタンは Liquid Glass（主なボタンは差し色を透かす。ほかは色のないガラスに、差し色・赤の字）
  if (floating && glass) {
    // 押せないときは、色のないガラスに薄い字（GlassButton）
    const glassColor = disabled && !busy ? c.textSecondary : kind === 'primary' ? color : kind === 'destructive' ? c.danger : c.accent;
    return (
      <GlassButton onPress={onPress} disabled={disabled || busy} busy={busy} accessibilityLabel={title} tint={kind === 'primary' ? c.accent : null}>
        {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, styles.glassText, { color: glassColor }]}>{title}</Text>}
      </GlassButton>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      style={({ pressed }) => [styles.button, { backgroundColor: background }, (pressed || disabled) && styles.dim]}
    >
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, { color }]}>{title}</Text>}
    </Pressable>
  );
}

/**
 * 見出しつきの入力欄（カードの1行）。空のときは、欄だと分かるように「入力」と薄く出す（placeholder を渡せば、それを出す）。
 * 打った字は、選ぶ欄（SelectField・DateField）の値と同じく右に寄せる。絞り込み・検索の欄は align="left"。
 * unit を渡すと、数の欄として後ろに単位を出す（ほかの行の数と、右でそろう）
 */
export function Field({ label, first, unit, align = 'right', ...input }: { label: string; first?: boolean; unit?: string; align?: 'left' | 'right' } & TextInputProps) {
  const c = useColors();
  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}>
      <Text style={[styles.fieldLabel, { color: c.text }]}>{label}</Text>
      <TextInput
        placeholder="入力"
        {...input}
        accessibilityLabel={label}
        placeholderTextColor={c.textSecondary}
        style={[styles.fieldInput, { color: c.text }, align === 'right' && !input.multiline && styles.fieldRight, unit !== undefined && styles.fieldNumber, input.multiline && styles.multiline]}
      />
      {unit ? <Text style={[styles.rowLabel, styles.fieldUnit, { color: c.textSecondary }]}>{unit}</Text> : null}
    </View>
  );
}

/** 何行も書く入力欄（理由・コメント）。カードの組の中に、1枚の箱として置く */
export function TextArea({
  label,
  value,
  onChangeText,
  placeholder,
  maxLength = 255,
  editable = true,
}: {
  /** 読み上げの名前 */
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  maxLength?: number;
  editable?: boolean;
}) {
  const c = useColors();
  return (
    <View style={[styles.textBox, { backgroundColor: c.card }]}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        multiline
        maxLength={maxLength}
        placeholder={editable ? placeholder : undefined}
        placeholderTextColor={c.textSecondary}
        accessibilityLabel={label}
        editable={editable}
        style={[styles.textArea, { color: c.text }]}
      />
    </View>
  );
}

/** 見出しとスイッチの行（カードの1行） */
export function SwitchRow({
  label,
  value,
  onValueChange,
  disabled,
  spoken,
  first,
}: {
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  /** 読み上げの名前（ないときは label） */
  spoken?: string;
  first?: boolean;
}) {
  const c = useColors();
  return (
    <View style={[styles.switchRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}>
      <Text style={[styles.rowLabel, { color: c.text }]}>{label}</Text>
      {/* RN の Switch は iOS で alignSelf: 'flex-start' を自分で付け、行の上に寄るので、真ん中に戻す */}
      <Switch value={value} onValueChange={onValueChange} disabled={disabled} trackColor={{ false: c.switchOff, true: undefined }} accessibilityLabel={spoken ?? label} style={styles.switchControl} />
    </View>
  );
}

/** タブ（2〜5 個）。選んでいる物を塗る */
export function Segmented<K extends string>({ items, value, onChange }: { items: readonly { key: K; label: string }[]; value: K; onChange: (key: K) => void }) {
  const c = useColors();
  return (
    <View style={[styles.segments, { backgroundColor: c.card }]} accessibilityRole="tablist">
      {items.map((item) => {
        const selected = item.key === value;
        return (
          <Pressable
            key={item.key}
            onPress={() => onChange(item.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={item.label}
            style={[styles.segment, selected && { backgroundColor: c.accent }]}
          >
            <Text style={[styles.segmentText, { color: selected ? c.onAccent : c.text }]} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 状態のしるし（承認済・未登録 など） */
export function Badge({ text, tone }: { text: string; tone: 'ok' | 'wait' | 'stop' | 'plain' }) {
  const c = useColors();
  const colors =
    tone === 'ok' ? c.available : tone === 'wait' ? c.developing : tone === 'stop' ? c.stopped : { text: c.textSecondary, background: c.pressed };
  return (
    <View style={[styles.badge, { backgroundColor: colors.background }]}>
      <Text style={[styles.badgeText, { color: colors.text }]}>{text}</Text>
    </View>
  );
}

/** 何もないときの一言 */
export function Empty({ text }: { text: string }) {
  const c = useColors();
  return <Text style={[styles.empty, { color: c.textSecondary }]}>{text}</Text>;
}

/** 説明の文（カードの外） */
export function Note({ text }: { text: string }) {
  const c = useColors();
  return <Text style={[styles.note, styles.noteOutside, { color: c.textSecondary }]}>{text}</Text>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: 16, paddingBottom: 40, gap: 20 },
  footer: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 28 },
  footerFloat: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  footerOnKeyboard: { paddingBottom: 10 },
  spinner: { marginTop: 48 },
  signIn: { paddingHorizontal: 16, paddingVertical: 40, gap: 12 },
  signInTitle: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  signInText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  section: { gap: 6 },
  sectionTitle: { fontSize: 13, fontWeight: '600', marginLeft: 16 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginRight: 16 },
  sectionFooter: { fontSize: 13, lineHeight: 18, marginHorizontal: 16 },
  card: { borderRadius: sizes.cardRadius, overflow: 'hidden' },
  row: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { fontSize: 17 },
  rowDetail: { fontSize: 13, lineHeight: 18 },
  rowValue: { fontSize: 17, maxWidth: '55%', textAlign: 'right' },
  button: { minHeight: sizes.control, borderRadius: sizes.control / 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  buttonText: { fontSize: 17, fontWeight: '600' },
  glassText: { paddingHorizontal: 20 },
  dim: { opacity: 0.55 },
  // 幅は 96 から。字の幅は端末で違う（Android は広く、12/10（木）が 96 で折れる）ので、見出しの長さまで伸ばす
  fieldLabel: { fontSize: 17, minWidth: 96, maxWidth: '60%', marginRight: 8 },
  fieldInput: { flex: 1, fontSize: 17, paddingVertical: 4 },
  fieldRight: { textAlign: 'right' },
  fieldNumber: { fontVariant: ['tabular-nums'] },
  // 数のすぐ後ろに置く（行の間あき 10 より詰める）
  fieldUnit: { marginLeft: -6 },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  // 行の文字と左をそろえる（行は左右 16）
  textBox: { borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  textArea: { fontSize: 17, minHeight: 72, textAlignVertical: 'top' },
  switchRow: { minHeight: 50, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switchControl: { alignSelf: 'center' },
  segments: { flexDirection: 'row', borderRadius: 12, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  segmentText: { fontSize: 14, fontWeight: '600' },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 13, fontWeight: '600' },
  empty: { fontSize: 15, textAlign: 'center', paddingVertical: 24 },
  note: { fontSize: 13, lineHeight: 18 },
  noteOutside: { marginHorizontal: 16 },
  staleNote: { borderRadius: sizes.cardRadius, padding: 14, gap: 4 },
  staleTitle: { fontSize: 15, fontWeight: '600' },
  link: { fontSize: 15, fontWeight: '600' },
  // CardList: 上は Screen の content と同じ余白と間。行は左右 16 あけて、カードの地を敷く
  listContent: { paddingBottom: 40 },
  listHead: { paddingHorizontal: 16, paddingTop: 16, gap: 20 },
  listGap: { height: 20 },
  listTitle: { marginLeft: 32, marginTop: 20, marginBottom: 6 },
  listCell: { marginHorizontal: 16, overflow: 'hidden' },
  listFirst: { borderTopLeftRadius: sizes.cardRadius, borderTopRightRadius: sizes.cardRadius },
  listLast: { borderBottomLeftRadius: sizes.cardRadius, borderBottomRightRadius: sizes.cardRadius },
});
