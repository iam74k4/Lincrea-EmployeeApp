// 選ぶ部品: 日付（月のカレンダー）・選択肢の一覧・時刻（HH:MM）・文字で探して選ぶ一覧。依存を足さずに、RN の部品だけで作る。
// 日付は 'YYYY-MM-DD'、時刻は 'HH:MM' の文字でやりとりする（空は ''）。
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassView } from 'expo-glass-effect';

import { useGlass } from '../GlassButton';
import { ReloginHost } from '../ReloginSheet';
import { Button, OnGlass } from './kit';
import { useKeyboardOverlap } from './useKeyboard';
import { Icon } from '../../platform/icons';
import { MODAL_REPORTS_DISMISS } from '../../platform/modal';
import { japanTime, todayString } from '../../core/clock';
import { matchesWords } from '../../core/text';
import { sizes, useColors } from '../../core/theme';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

/** 'YYYY-MM-DD' を「2026/12/09(水)」にする */
export function dateLabel(date: string): string {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  const w = new Date(y, m - 1, d).getDay();
  return `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}(${WEEK[w]})`;
}

function iso(y: number, m0: number, d: number): string {
  const dt = new Date(y, m0, d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/**
 * 見出しと、押すとシートを開く欄（カードの1行）。
 * bare は見出しを出さず、値を左から太く出す（工数のプロジェクトのように、カードの題になる欄。見出しは読み上げとシートの題にだけ使う）
 */
export function PickerRow({
  label,
  value,
  placeholder,
  onPress,
  first,
  disabled,
  bare,
}: {
  label: string;
  value: string;
  placeholder: string;
  onPress: () => void;
  first?: boolean;
  disabled?: boolean;
  bare?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}、${value || placeholder}`}
      style={({ pressed }) => [styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
    >
      {bare ? null : <Text style={[styles.label, { color: c.text }]}>{label}</Text>}
      <Text style={[bare ? styles.bareValue : styles.value, { color: value ? c.text : c.textSecondary }]} numberOfLines={1}>
        {value || (bare ? `${label}を${placeholder}` : placeholder)}
      </Text>
      {!disabled ? <Icon name="chevron-down" size={13} weight="semibold" tintColor={c.textSecondary} /> : null}
    </Pressable>
  );
}

/** 押すとシートを開く小さな欄（行の中に並べる: 時刻・時間・作業内訳）。地を少し沈めて、押せる欄だと分かるようにする */
export function PickerChip({
  label,
  value,
  placeholder,
  onPress,
  disabled,
  chevron,
  small,
}: {
  label: string;
  value: string;
  placeholder: string;
  onPress: () => void;
  disabled?: boolean;
  /** 右に ⌄ を出す（選択肢の欄） */
  chevron?: boolean;
  /** 字を一回り小さくする（長い名前の欄） */
  small?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}、${value || placeholder}`}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, !small && !chevron && styles.chipFixed, { backgroundColor: pressed && !disabled ? c.chipPressed : c.chip }]}
    >
      <Text style={[small ? styles.chipSmall : styles.chipText, { color: value ? c.text : c.textSecondary }]} numberOfLines={1}>
        {value || placeholder}
      </Text>
      {chevron && !disabled ? <Icon name="chevron-down" size={11} weight="semibold" tintColor={c.textSecondary} /> : null}
    </Pressable>
  );
}

export function Sheet({
  visible,
  title,
  onClose,
  onClosed,
  compact,
  action,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** 閉じ終えた（確かめ〔Alert〕を出してよい。src/platform/modal.ts） */
  onClosed?: () => void;
  /** 中身の高さだけの、下からのシートにする（日付・時刻・会議室の予約。後ろの画面が見えたまま選べる。後ろを押すと閉じる。キーボードが出たら、その上に上げる） */
  compact?: boolean;
  /** 見出しの右（閉じるの左）に出す押し手（いくつも選ぶシートの「追加」）。キーボードが出ていても押せるよう、下ではなく上に置く */
  action?: { title: string; onPress: () => void; disabled?: boolean };
  children: ReactNode;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const glass = useGlass();
  // 小さいシートに入力欄があるときは、キーボードの上に上げる（下の端からの余白の代わりに、キーボードに重なる高さ）
  const back = useRef<ComponentRef<typeof View>>(null);
  const keyboard = useKeyboardOverlap(back);
  // 小さいシートは、後ろを暗くしながら（フェード）、中身を下から出す
  const [rise] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!compact || !visible) return;
    rise.setValue(0);
    Animated.timing(rise, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [compact, visible, rise]);
  const closedRef = useRef(onClosed);
  useEffect(() => {
    closedRef.current = onClosed;
  }, [onClosed]);
  const wasVisible = useRef(visible);
  // 閉じ終えた知らせが届かない端末では、隠したときに知らせる
  useEffect(() => {
    if (wasVisible.current && !visible && !MODAL_REPORTS_DISMISS) closedRef.current?.();
    wasVisible.current = visible;
  }, [visible]);
  const close = (
    <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12}>
      <Icon name="close" size={17} weight="semibold" tintColor={c.text} />
    </Pressable>
  );
  const head = (
    <View style={styles.sheetHead}>
      <Text style={[styles.sheetTitle, { color: c.text }]} accessibilityRole="header">
        {title}
      </Text>
      {action ? (
        <View style={styles.sheetHeadEnd}>
          <Pressable
            onPress={action.onPress}
            disabled={action.disabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: Boolean(action.disabled) }}
            hitSlop={12}
          >
            <Text style={[styles.sheetAction, { color: action.disabled ? c.textSecondary : c.accent }]}>{action.title}</Text>
          </Pressable>
          {close}
        </View>
      ) : (
        close
      )}
    </View>
  );
  if (compact) {
    return (
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={onClose}
        onDismiss={MODAL_REPORTS_DISMISS ? () => closedRef.current?.() : undefined}
      >
        <View ref={back} style={styles.compactBack}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="閉じる" accessibilityRole="button" />
          {/* iOS 26 の小さいシートと同じく、下と左右を少しあけて浮かせる。ガラスが使えれば地を Liquid Glass に */}
          <Animated.View
            accessibilityViewIsModal
            style={[styles.compactWrap, { marginBottom: keyboard > 0 ? keyboard + 8 : Math.max(8, insets.bottom - 20) }, { transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [400, 0] }) }] }]}
          >
            {glass ? (
              <GlassView glassEffectStyle="regular" style={styles.compactCard}>
                {/* 中は地の色で塗る（ガラスは縁だけ）。透けると、後ろの画面の色（下に固定した青いボタンなど）が日付の行に写り、選んだ行のように見える */}
                <View style={[StyleSheet.absoluteFill, { backgroundColor: c.sheet }]} />
                {head}
                <OnGlass>{children}</OnGlass>
              </GlassView>
            ) : (
              // 細い線で縁を見せる
              <View style={[styles.compactCard, styles.compactPlain, { backgroundColor: c.sheet, borderColor: c.separator }]}>
                {head}
                <OnGlass>{children}</OnGlass>
              </View>
            )}
          </Animated.View>
          {/* シートを開いているあいだにログインが切れたら、このシートの上で入り直す（src/components/ReloginSheet.tsx） */}
          <ReloginHost />
        </View>
      </Modal>
    );
  }
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      onDismiss={MODAL_REPORTS_DISMISS ? () => closedRef.current?.() : undefined}
    >
      {/* 上の余白は、シートが状態バーに重なるときだけ付く（Android 15 からは端まで描くので重なる。iPhone のシートは重ならず 0） */}
      <SafeAreaView edges={['top']} style={[styles.sheet, { backgroundColor: c.background }]}>
        {head}
        <OnGlass>{children}</OnGlass>
        <ReloginHost />
      </SafeAreaView>
    </Modal>
  );
}

/** 日付の欄。押すと月のカレンダーが開く */
export function DateField({
  label,
  value,
  onChange,
  first,
  min,
  max,
  allowClear,
  disabled,
  isClosed,
}: {
  label: string;
  value: string;
  onChange: (date: string) => void;
  first?: boolean;
  min?: string;
  max?: string;
  allowClear?: boolean;
  disabled?: boolean;
  /** 選べない日（土日・祝日 など） */
  isClosed?: (date: string) => boolean;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PickerRow label={label} value={dateLabel(value)} placeholder="選択" onPress={() => setOpen(true)} first={first} disabled={disabled} />
      <Sheet compact visible={open} title={label} onClose={() => setOpen(false)}>
        <Calendar
          value={value}
          min={min}
          max={max}
          isClosed={isClosed}
          onPick={(d) => {
            onChange(d);
            setOpen(false);
          }}
        />
        {allowClear && value ? (
          <Pressable
            onPress={() => {
              onChange('');
              setOpen(false);
            }}
            accessibilityRole="button"
            style={styles.clear}
          >
            <Text style={[styles.clearText, { color: c.danger }]}>日付を消す</Text>
          </Pressable>
        ) : null}
      </Sheet>
    </>
  );
}

/**
 * 日をいくつも選ぶ欄（飛び飛びの日の有給など）。押すとカレンダーが開き、日を押すたびに選ぶ・外すを切り替える（「完了」で閉じる）。
 * 欄には選んだ日数を出す。values は日の順に並べて返す
 */
export function MultiDateField({ label, values, onChange, first, min }: { label: string; values: readonly string[]; onChange: (dates: string[]) => void; first?: boolean; min?: string }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const toggle = (d: string) => onChange(values.includes(d) ? values.filter((x) => x !== d) : [...values, d].sort());
  return (
    <>
      <PickerRow label={label} value={values.length > 0 ? `${values.length}日` : ''} placeholder="選択" onPress={() => setOpen(true)} first={first} />
      <Sheet compact visible={open} title={label} onClose={() => setOpen(false)}>
        <Calendar value={values[0] ?? ''} selected={values} min={min} onPick={toggle} />
        <Pressable onPress={() => setOpen(false)} accessibilityRole="button" style={styles.clear}>
          <Text style={[styles.clearText, { color: c.accent }]}>完了</Text>
        </Pressable>
      </Sheet>
    </>
  );
}

/**
 * 月のカレンダー（前の月・次の月へ送れる）。selected を渡すと、value ではなくその日々に印を付ける（いくつも選ぶとき）。
 * min・max の外と isClosed の日は選べない
 */
export function Calendar({
  value,
  onPick,
  min,
  max,
  selected: picked,
  isClosed,
}: {
  value: string;
  onPick: (date: string) => void;
  min?: string;
  max?: string;
  selected?: readonly string[];
  isClosed?: (date: string) => boolean;
}) {
  const c = useColors();
  // 今日は、端末の時間帯によらず日本の暦の日
  const today = todayString();
  const start = value || today;
  const [year, setYear] = useState(Number(start.slice(0, 4)));
  const [month0, setMonth0] = useState(Number(start.slice(5, 7)) - 1);
  const cells = useMemo(() => {
    const first = new Date(year, month0, 1).getDay();
    const days = new Date(year, month0 + 1, 0).getDate();
    const list: (string | null)[] = Array.from({ length: first }, () => null);
    for (let d = 1; d <= days; d++) list.push(iso(year, month0, d));
    while (list.length % 7) list.push(null);
    return list;
  }, [year, month0]);
  const move = (delta: number) => {
    const d = new Date(year, month0 + delta, 1);
    setYear(d.getFullYear());
    setMonth0(d.getMonth());
  };
  return (
    <View style={styles.calendar}>
      <View style={styles.calHead}>
        <Pressable onPress={() => move(-1)} accessibilityRole="button" accessibilityLabel="前の月" hitSlop={12}>
          <Icon name="back" size={18} weight="semibold" tintColor={c.accent} />
        </Pressable>
        <Text style={[styles.calTitle, { color: c.text }]}>{`${year}年${month0 + 1}月`}</Text>
        <Pressable onPress={() => move(1)} accessibilityRole="button" accessibilityLabel="次の月" hitSlop={12}>
          <Icon name="chevron-forward" size={18} weight="semibold" tintColor={c.accent} />
        </Pressable>
      </View>
      <View style={styles.week}>
        {WEEK.map((w, i) => (
          <Text key={w} style={[styles.weekDay, { color: i === 0 ? c.danger : i === 6 ? c.accent : c.textSecondary }]}>
            {w}
          </Text>
        ))}
      </View>
      {/* 7 日ずつの行に分ける（幅の % で折り返すと、Android は丸めで 7 つめが次の行へ落ちる） */}
      <View style={styles.grid}>
        {Array.from({ length: Math.ceil(cells.length / 7) }, (_, r) => (
          <View key={r} style={styles.gridRow}>
            {cells.slice(r * 7, r * 7 + 7).map((d, j) => {
              const i = r * 7 + j;
              if (!d) return <View key={`e${i}`} style={styles.cell} />;
              const out = (min && d < min) || (max && d > max) || isClosed?.(d);
              const selected = picked ? picked.includes(d) : d === value;
              return (
                <Pressable
                  key={d}
                  onPress={() => onPick(d)}
                  disabled={Boolean(out)}
                  accessibilityRole="button"
                  accessibilityLabel={dateLabel(d)}
                  accessibilityState={{ selected, disabled: Boolean(out) }}
                  style={styles.cell}
                >
                  <View style={[styles.day, selected && { backgroundColor: c.accent }, !selected && d === today && { borderWidth: 1, borderColor: c.accent }]}>
                    <Text style={[styles.dayText, { color: selected ? c.onAccent : out ? c.separator : i % 7 === 0 ? c.danger : i % 7 === 6 ? c.accent : c.text }]}>{Number(d.slice(8))}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

/** 選択肢（group は小見出し。同じ group が続く行を 1 枚のカードにまとめ、上に出す） */
export type Option<V extends string> = { value: V; label: string; detail?: string; group?: string };

/** 選択肢の欄。押すと一覧が開く */
export function SelectField<V extends string>({
  label,
  value,
  options,
  onChange,
  first,
  placeholder = '選択',
  disabled,
  chip,
  searchHint,
  extra,
}: {
  label: string;
  value: V | '';
  options: readonly Option<V>[];
  onChange: (value: V) => void;
  first?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** 行ではなく、行の中に並べる小さな欄にする（PickerChip） */
  chip?: boolean;
  /** 渡すと、シートの上に文字で絞り込む欄を出す（その欄の薄い字。選択肢の名前・detail・group から、空白で区切った語を全部含むものを残す） */
  searchHint?: string;
  /**
   * 選択肢の下に出す、ほかの画面へ進む行（小見出し・行・下の注記）。押すと、シートを閉じ終えてから onPick を呼ぶ
   * （日の画面の休暇の欄の「この日の休暇を申請」。選べる休暇がないときに、申請へ進めるように）
   */
  extra?: { title: string; items: readonly { key: string; label: string }[]; note?: string; onPick: (key: string) => void };
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  // extra の行で選んだ物（閉じ終えてから onPick）
  const [extraNext, setExtraNext] = useState<string | null>(null);
  const current = options.find((o) => o.value === value);
  const shown = searchHint ? options.filter((o) => matchesWords([o.label, o.detail ?? '', o.group ?? ''], text)) : options;
  const pick = (v: V) => {
    onChange(v);
    setOpen(false);
  };
  const openSheet = () => {
    setText('');
    setOpen(true);
  };
  return (
    <>
      {chip ? (
        <PickerChip label={label} value={current?.label ?? ''} placeholder={`${label}を${placeholder}`} onPress={openSheet} disabled={disabled} chevron small />
      ) : (
        <PickerRow label={label} value={current?.label ?? ''} placeholder={placeholder} onPress={openSheet} first={first} disabled={disabled} />
      )}
      <Sheet
        visible={open}
        title={label}
        onClose={() => setOpen(false)}
        onClosed={() => {
          if (extraNext !== null) extra?.onPick(extraNext);
          setExtraNext(null);
        }}
      >
        {searchHint ? (
          <View style={styles.searchBox}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={searchHint}
              placeholderTextColor={c.textSecondary}
              autoCorrect={false}
              autoCapitalize="none"
              clearButtonMode="while-editing"
              returnKeyType="search"
              onSubmitEditing={() => shown.length === 1 && pick(shown[0].value)}
              accessibilityLabel={searchHint}
              style={[styles.searchInput, { backgroundColor: c.card, color: c.text }]}
            />
          </View>
        ) : null}
        <ScrollView contentContainerStyle={styles.options} keyboardShouldPersistTaps="handled">
          {shown.length === 0 ? (
            <Text style={[styles.searchNote, { color: c.textSecondary }]}>見つかりません</Text>
          ) : (
            groupsOf(shown).map((g, gi) => (
              <View key={`${gi}:${g.title ?? ''}`} style={gi > 0 && styles.groupGap}>
                {g.title ? (
                  <Text style={[styles.groupTitle, { color: c.textSecondary }]} accessibilityRole="header">
                    {g.title}
                  </Text>
                ) : null}
                <View style={[styles.card, { backgroundColor: c.card }]}>
                  {g.items.map((o, i) => (
                    <Pressable
                      key={o.value}
                      onPress={() => pick(o.value)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: o.value === value }}
                      accessibilityLabel={[o.label, o.detail].filter(Boolean).join('、')}
                      style={({ pressed }) => [styles.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
                    >
                      <View style={styles.optionText}>
                        <Text style={[styles.optionLabel, { color: c.text }]}>{o.label}</Text>
                        {o.detail ? <Text style={[styles.optionDetail, { color: c.textSecondary }]}>{o.detail}</Text> : null}
                      </View>
                      {o.value === value ? <Icon name="check" size={16} weight="semibold" tintColor={c.accent} /> : null}
                    </Pressable>
                  ))}
                </View>
              </View>
            ))
          )}
          {extra ? (
            <View style={styles.groupGap}>
              <Text style={[styles.groupTitle, { color: c.textSecondary }]} accessibilityRole="header">
                {extra.title}
              </Text>
              <View style={[styles.card, { backgroundColor: c.card }]}>
                {extra.items.map((x, i) => (
                  <Pressable
                    key={x.key}
                    onPress={() => {
                      setExtraNext(x.key);
                      setOpen(false);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={x.label}
                    style={({ pressed }) => [styles.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
                  >
                    <Text style={[styles.optionLabel, styles.optionText, { color: c.accent }]}>{x.label}</Text>
                    <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.textSecondary} />
                  </Pressable>
                ))}
              </View>
              {extra.note ? <Text style={[styles.extraNote, { color: c.textSecondary }]}>{extra.note}</Text> : null}
            </View>
          ) : null}
        </ScrollView>
      </Sheet>
    </>
  );
}

/**
 * 探して選ぶ一覧の1件（group は小見出し。同じ group が続く行を 1 枚のカードにまとめ、上に出す）。
 * value の代わりに members を持つ行は、まとめて選ぶ行（いくつも選ぶときだけ出す。組織の全員など）: 押すと members の全員に印を付け、
 * 全員に付いていれば全員から外す
 */
export type Found<T> = { key: string; label: string; detail?: string; group?: string } & ({ value: T; members?: undefined } | { members: FoundOne<T>[]; value?: undefined });
/** 1 件だけを選ぶ行 */
export type FoundOne<T> = Extract<Found<T>, { value: T }>;

/**
 * 文字で探して選ぶ欄（プロジェクト・承認者など）。押すとシートが開き、打った文字で search を呼ぶ（空の文字でも呼ぶ）。
 * search の失敗は、シートの中に文を出す。キーボードの検索のキーを押したとき、1 件に絞れていれば、それに決める。
 * onPick の代わりに onPickMany を渡すと、いくつも選べる: 行を押すたびに印を付け外しし（探す文字を変えても、付けた印は残る）、
 * 右上の「追加」でまとめて決める。閉じる（×）と、選んだものは捨てる。検索のキーは、1 件に絞れていれば印を付けて、探す文字を空にする
 */
export function SearchField<T>({
  label,
  value,
  search,
  onPick,
  onPickMany,
  first,
  placeholder = '選択',
  hint = '名前で探す',
  disabled,
  bare,
}: {
  label: string;
  value: string;
  search: (text: string, signal: AbortSignal) => Promise<Found<T>[]>;
  first?: boolean;
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  /** 見出しを出さず、値を左から太く出す（PickerRow の bare） */
  bare?: boolean;
} & ({ onPick: (value: T) => void; onPickMany?: undefined } | { onPickMany: (values: T[]) => void; onPick?: undefined })) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [state, setState] = useState<{ items: Found<T>[]; error: string; loading: boolean }>({ items: [], error: '', loading: false });
  // いくつも選ぶときに、印を付けたもの（押した順。まとめて選ぶ行は、その全員）
  const [picked, setPicked] = useState<FoundOne<T>[]>([]);
  const many = onPickMany !== undefined;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState((s) => ({ ...s, loading: true, error: '' }));
      search(text, controller.signal).then(
        (items) => !controller.signal.aborted && setState({ items, error: '', loading: false }),
        (e: unknown) => !controller.signal.aborted && setState({ items: [], error: e instanceof Error ? e.message : String(e), loading: false }),
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, text, search]);
  const has = (ps: readonly FoundOne<T>[], o: FoundOne<T>) => ps.some((p) => p.key === o.key);
  const isPicked = (o: Found<T>) => (o.members ? o.members.length > 0 && o.members.every((m) => has(picked, m)) : has(picked, o));
  const toggle = (o: Found<T>) =>
    setPicked((ps) => {
      const ones = o.members ?? [o];
      // まとめて選ぶ行は、全員に印が付いていれば全員を外し、そうでなければ、まだの人に付ける
      if (ones.every((m) => has(ps, m))) return ps.filter((p) => !ones.some((m) => m.key === p.key));
      return [...ps, ...ones.filter((m) => !has(ps, m))];
    });
  const pick = (o: Found<T>) => {
    if (many) return toggle(o);
    if (o.members) return;
    onPick?.(o.value);
    setOpen(false);
  };
  const submit = () => {
    if (state.loading || state.items.length !== 1) return;
    const only = state.items[0];
    if (!many) return pick(only);
    // 次の人をすぐ打てるように、探す文字を空にする（印はもう付いていれば外さない）
    if (!isPicked(only)) toggle(only);
    setText('');
  };
  const finish = () => {
    const values = picked.map((p) => p.value);
    setOpen(false);
    setPicked([]);
    // 次に開いたとき、絞り込んだままでなく全員から選べるように
    setText('');
    onPickMany?.(values);
  };
  const close = () => {
    setOpen(false);
    setPicked([]);
  };
  return (
    <>
      <PickerRow label={label} value={value} placeholder={placeholder} onPress={() => setOpen(true)} first={first} disabled={disabled} bare={bare} />
      <Sheet
        visible={open}
        title={label}
        onClose={close}
        action={many ? { title: picked.length > 0 ? `追加（${picked.length}）` : '追加', onPress: finish, disabled: picked.length === 0 } : undefined}
      >
        <View style={styles.searchBox}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={hint}
            placeholderTextColor={c.textSecondary}
            autoCorrect={false}
            autoCapitalize="none"
            clearButtonMode="while-editing"
            returnKeyType="search"
            // いくつも選ぶときは、検索のキーでキーボードを閉じない（続けて次の人を打つ）
            submitBehavior={many ? 'submit' : undefined}
            onSubmitEditing={submit}
            accessibilityLabel={hint}
            style={[styles.searchInput, { backgroundColor: c.card, color: c.text }]}
          />
        </View>
        <ScrollView contentContainerStyle={styles.options} keyboardShouldPersistTaps="handled">
          {state.loading ? <ActivityIndicator style={styles.searchSpinner} /> : null}
          {state.error ? <Text style={[styles.searchNote, { color: c.danger }]}>{state.error}</Text> : null}
          {!state.loading && !state.error && state.items.length === 0 ? <Text style={[styles.searchNote, { color: c.textSecondary }]}>見つかりません</Text> : null}
          {groupsOf(state.items).map((g, gi) => (
            <View key={`${gi}:${g.title ?? ''}`} style={gi > 0 && styles.groupGap}>
              {g.title ? (
                <Text style={[styles.groupTitle, { color: c.textSecondary }]} accessibilityRole="header">
                  {g.title}
                </Text>
              ) : null}
              <View style={[styles.card, { backgroundColor: c.card }]}>
                {g.items.map((o, i) => (
                  <Pressable
                    key={o.key}
                    onPress={() => pick(o)}
                    accessibilityRole={many ? 'checkbox' : 'button'}
                    accessibilityState={many ? { checked: isPicked(o) } : undefined}
                    accessibilityLabel={[o.label, o.detail].filter(Boolean).join('、')}
                    style={({ pressed }) => [styles.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
                  >
                    {/* いくつも選ぶときは、はじめから丸を出す（押すと選べると分かるように） */}
                    {many ? (
                      isPicked(o) ? (
                        <Icon name="check-filled" size={22} tintColor={c.accent} />
                      ) : (
                        <Icon name="circle-empty" size={22} tintColor={c.textSecondary} />
                      )
                    ) : null}
                    <View style={styles.optionText}>
                      <Text style={[styles.optionLabel, { color: c.text }]}>{o.label}</Text>
                      {o.detail ? <Text style={[styles.optionDetail, { color: c.textSecondary }]}>{o.detail}</Text> : null}
                    </View>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}

/** 続けて同じ group の行を、1 つにまとめる（group のない行は、小見出しなしのまとまり） */
export function groupsOf<T extends { group?: string }>(items: readonly T[]): { title?: string; items: T[] }[] {
  const groups: { title?: string; items: T[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.title === item.group) last.items.push(item);
    else groups.push({ title: item.group, items: [item] });
  }
  return groups;
}

/** 分 → 'HH:MM' */
function hhmmOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 'HH:MM' → 分（空・読めないときは null） */
function minutesIn(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** いまの時刻（日本の時刻）を 5 分に丸めた分（終わりの時刻を空から開いたときの始めの値。いま帰る） */
export function nowMinutes(now: Date = new Date()): number {
  return Math.min(23 * 60 + 55, Math.round(japanTime(now).minutes / 5) * 5);
}

const DIAL_ROW = 44;
/** 時刻・時間の上限（24:00） */
const DIAL_MAX = 24 * 60;
const DIAL_SHOWN = 5;

/**
 * 回して選ぶ列（ダイヤル）。端で止まらず、ぐるぐる回る（59 の下に 00。iPhone の時刻の選び方と同じ）。
 * 同じ並びを何回も続けて置き、止まったら真ん中の並びの同じ値へ、見た目を変えずに移る。
 * 真ん中に来た値が変わるたびに、小さく震えて知らせる
 */
const Wheel = memo(function Wheel({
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

  // 行ごとの傾きと濃さは、並びが変わらない限り一度だけ作る（回すたびに作り直すと、何百もの動きを作り直して、
  // 速く回し続けたときに追いつかなくなり、ホイールが止まる）
  const items = useMemo(
    () =>
      rows.map((v, i) => {
        const range = [(i - 2) * DIAL_ROW, i * DIAL_ROW, (i + 2) * DIAL_ROW];
        return (
          <Animated.View
            key={i}
            style={[
              styles.wheelItem,
              {
                opacity: scrollY.interpolate({ inputRange: range, outputRange: [0.3, 1, 0.3], extrapolate: 'clamp' }),
                transform: [
                  { perspective: 600 },
                  { rotateX: scrollY.interpolate({ inputRange: range, outputRange: ['-50deg', '0deg', '50deg'], extrapolate: 'clamp' }) },
                ],
              },
            ]}
          >
            <Text style={[styles.wheelText, { color: c.text }]}>{v.label}</Text>
          </Animated.View>
        );
      }),
    [rows, scrollY, c.text],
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
        {items}
      </Animated.ScrollView>
    </View>
  );
});

/**
 * 時刻・時間の欄。押すと、キーボードではなく、時と分を回して選ぶシートを出す（前の版の勤怠のダイヤルと同じ）。
 * 空の欄を開いたときは startAt（分）から始める。時は 0〜24。ページと同じく 24:00 が上限（ページの chkTime は、越えると
 * 「入力時刻の上限は24:00です。」と出して 24:00 に直す）なので、24 時を選んだら分は 00 にする。
 * duration は時刻ではなく長さ（工数の時間: 「2 時間 30 分」と読む）
 */
export function TimeField({
  label,
  value,
  onChange,
  first,
  disabled,
  startAt = 9 * 60,
  duration,
  chip,
  placeholder = '選択',
  step = 1,
}: {
  label: string;
  value: string;
  onChange: (time: string) => void;
  first?: boolean;
  disabled?: boolean;
  startAt?: number;
  duration?: boolean;
  /** 分の刻み（会議室の予約は 15 分。1 なら 00〜59 のすべて）。60 を割り切れる数 */
  step?: number;
  /** 行ではなく、行の中に並べる小さな欄にする（PickerChip。TimeRange が使う） */
  chip?: boolean;
  /** 空のときの字（何を入れる欄か。日付の欄と同じく「選択」、範囲は「開始」「終了」）。読むだけのときは「—」 */
  placeholder?: string;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const begin = () => {
    const cur = minutesIn(value);
    // 刻みのある欄は、刻みにそろえてから開く（ダイヤルにない分から始めない）
    setPicked(Math.min(DIAL_MAX, Math.round((cur ?? Math.max(0, startAt)) / step) * step));
    setOpen(true);
  };
  const h = Math.floor(picked / 60);
  const m = picked % 60;
  const hours = useMemo(() => Array.from({ length: 25 }, (_, i) => ({ label: duration ? String(i) : String(i).padStart(2, '0'), value: i })), [duration]);
  const minutes = useMemo(() => Array.from({ length: Math.floor(60 / step) }, (_, i) => ({ label: String(i * step).padStart(2, '0'), value: i * step })), [step]);
  const pickHour = useCallback((v: number) => setPicked((p) => v * 60 + (p % 60)), []);
  const pickMinute = useCallback((v: number) => setPicked((p) => Math.floor(p / 60) * 60 + v), []);
  const shown = duration && value ? `${Number(value.slice(0, value.indexOf(':')))}:${value.slice(-2)}` : value;
  return (
    <>
      {chip ? (
        <PickerChip label={label} value={shown} placeholder={disabled ? '—' : placeholder} onPress={begin} disabled={disabled} />
      ) : (
        <PickerRow label={label} value={shown} placeholder={disabled ? '—' : placeholder} onPress={begin} first={first} disabled={disabled} />
      )}
      <Sheet compact visible={open} title={label} onClose={() => setOpen(false)}>
        {open ? (
          <View style={styles.dial}>
            <Wheel name={duration ? '時間' : '時'} values={hours} value={h} onPick={pickHour} />
            <Text style={[styles.dialSep, { color: c.text }]}>{duration ? '時間' : ':'}</Text>
            <Wheel name="分" values={minutes} value={m} onPick={pickMinute} />
            {duration ? <Text style={[styles.dialSep, { color: c.text }]}>分</Text> : null}
          </View>
        ) : null}
        <View style={styles.dialFoot}>
          <Button
            title="決定"
            onPress={() => {
              setOpen(false);
              const t = hhmmOf(Math.min(DIAL_MAX, picked));
              if (t !== value) onChange(t);
            }}
          />
          {value ? (
            <Pressable
              onPress={() => {
                setOpen(false);
                onChange('');
              }}
              accessibilityRole="button"
              style={styles.clear}
            >
              <Text style={[styles.clearText, { color: c.danger }]}>{duration ? '時間を消す' : '時刻を消す'}</Text>
            </Pressable>
          ) : null}
        </View>
      </Sheet>
    </>
  );
}

/** 時刻の欄（TimeField）の始まりと終わり */
/** placeholder は空のときの字（省くと、範囲では「開始」「終了」、時刻 1 つでは「選択」） */
export type TimeEnd = { label: string; value: string; onChange: (time: string) => void; startAt?: number; placeholder?: string; step?: number };

/**
 * 始まりと終わりの時刻を 1 行に並べる欄（勤務 09:00 〜 18:00）。押した側の時刻のダイヤルが開く（題は from・to の label）。
 * to を省くと、時刻が 1 つの行（遅刻の出勤 09:30）。勤怠実績も申請も、時刻はこの行の形にそろえる。
 * trailing は右の端に置くもの（休憩の行を消す × など）
 */
export function TimeRange({ label, from, to, first, disabled, trailing }: { label: string; from: TimeEnd; to?: TimeEnd; first?: boolean; disabled?: boolean; trailing?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}>
      <Text style={[styles.rangeLabel, { color: c.text }]} numberOfLines={1}>
        {label}
      </Text>
      <TimeField chip label={from.label} value={from.value} onChange={from.onChange} startAt={from.startAt} step={from.step} disabled={disabled} placeholder={from.placeholder ?? (to ? '開始' : '選択')} />
      {to ? (
        <>
          <Text style={[styles.rangeSep, { color: c.textSecondary }]} accessible={false}>
            〜
          </Text>
          <TimeField chip label={to.label} value={to.value} onChange={to.onChange} startAt={to.startAt} step={to.step} disabled={disabled} placeholder={to.placeholder ?? '終了'} />
        </>
      ) : null}
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 17, width: 110 },
  value: { flex: 1, fontSize: 17, textAlign: 'right' },
  bareValue: { flex: 1, fontSize: 17, fontWeight: '600' },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  // 時刻の札は、空（開始・選択など）でも入っていても同じ幅にする（入れたときに行がずれない）
  chipFixed: { minWidth: 78, justifyContent: 'center' },
  chipText: { fontSize: 17, fontVariant: ['tabular-nums'] },
  chipSmall: { fontSize: 15, flexShrink: 1 },
  rangeLabel: { flex: 1, fontSize: 17 },
  rangeSep: { fontSize: 15 },
  dial: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 24 },
  dialSep: { fontSize: 22, fontWeight: '600', marginHorizontal: 8 },
  dialFoot: { padding: 16, gap: 4 },
  wheel: { flex: 1, height: DIAL_ROW * DIAL_SHOWN, justifyContent: 'center' },
  wheelBand: { position: 'absolute', left: 0, right: 0, top: ((DIAL_SHOWN - 1) / 2) * DIAL_ROW, height: DIAL_ROW, borderRadius: 10 },
  wheelItem: { height: DIAL_ROW, alignItems: 'center', justifyContent: 'center' },
  wheelText: { fontSize: 24, fontVariant: ['tabular-nums'] },
  sheet: { flex: 1 },
  compactBack: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  compactWrap: { marginHorizontal: 8 },
  compactCard: { borderRadius: 36, overflow: 'hidden', paddingBottom: 16 },
  compactPlain: { borderWidth: StyleSheet.hairlineWidth },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20 },
  sheetTitle: { fontSize: 20, fontWeight: '700' },
  sheetHeadEnd: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  sheetAction: { fontSize: 17, fontWeight: '600' },
  calendar: { paddingHorizontal: 12 },
  calHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8 },
  calTitle: { fontSize: 18, fontWeight: '600' },
  week: { flexDirection: 'row', marginTop: 8 },
  weekDay: { flex: 1, textAlign: 'center', fontSize: 13, fontWeight: '600' },
  grid: { marginTop: 4 },
  gridRow: { flexDirection: 'row' },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dayText: { fontSize: 17 },
  clear: { alignItems: 'center', padding: 20 },
  clearText: { fontSize: 17, fontWeight: '600' },
  options: { padding: 16, paddingBottom: 40 },
  card: { borderRadius: sizes.cardRadius, overflow: 'hidden' },
  option: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  optionText: { flex: 1, gap: 2 },
  optionLabel: { fontSize: 17 },
  optionDetail: { fontSize: 13 },
  searchBox: { paddingHorizontal: 16, paddingBottom: 4 },
  searchInput: { fontSize: 17, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  searchSpinner: { marginVertical: 16 },
  searchNote: { fontSize: 15, textAlign: 'center', paddingVertical: 16 },
  groupGap: { marginTop: 20 },
  groupTitle: { fontSize: 13, fontWeight: '600', marginLeft: 16, marginBottom: 6 },
  extraNote: { fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 8 },
});
