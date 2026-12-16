// シートを開く入口: カードの 1 行（PickerRow）と、行の中に並べる小さな欄（PickerChip）。
import { Pressable, StyleSheet, Text } from 'react-native';

import { Icon } from '../../../platform/icons';
import { useColors } from '../../../core/theme';
import { common } from './styles';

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
      style={({ pressed }) => [common.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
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

const styles = StyleSheet.create({
  label: { fontSize: 17, width: 110 },
  value: { flex: 1, fontSize: 17, textAlign: 'right' },
  bareValue: { flex: 1, fontSize: 17, fontWeight: '600' },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  // 時刻の札は、空（開始・選択など）でも入っていても同じ幅にする（入れたときに行がずれない）
  chipFixed: { minWidth: 78, justifyContent: 'center' },
  chipText: { fontSize: 17, fontVariant: ['tabular-nums'] },
  chipSmall: { fontSize: 15, flexShrink: 1 },
});
