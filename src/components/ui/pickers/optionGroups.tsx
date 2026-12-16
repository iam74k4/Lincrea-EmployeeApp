// 選択肢の一覧の中身（SelectField・SearchField のシートの中で同じ）: 小見出しごとのカードと、その行。
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type PressableProps } from 'react-native';

import { useColors } from '../../../core/theme';
import { groupsOf, list } from './optionList';

/**
 * 小見出し（group）ごとに 1 枚のカードにして、行を並べる。行は、名前（label）と、その下の小さい字（detail）。
 * before・after は、行の左・右に置く印（選んだ印 など。いくつも選ぶ一覧は、押すと選べると分かるように、はじめから丸を出す）。
 * spoken は、読み上げの役割と状態
 */
export function OptionGroups<T extends { label: string; detail?: string; group?: string }>({
  items,
  keyOf,
  onPress,
  spoken,
  before,
  after,
}: {
  items: readonly T[];
  keyOf: (o: T) => string;
  onPress: (o: T) => void;
  spoken: (o: T) => Pick<PressableProps, 'accessibilityRole' | 'accessibilityState'>;
  before?: (o: T) => ReactNode;
  after?: (o: T) => ReactNode;
}) {
  const c = useColors();
  return groupsOf(items).map((g, gi) => (
    <View key={`${gi}:${g.title ?? ''}`} style={gi > 0 && list.groupGap}>
      {g.title ? (
        <Text style={[list.groupTitle, { color: c.textSecondary }]} accessibilityRole="header">
          {g.title}
        </Text>
      ) : null}
      <View style={[list.card, { backgroundColor: c.card }]}>
        {g.items.map((o, i) => (
          <Pressable
            key={keyOf(o)}
            onPress={() => onPress(o)}
            {...spoken(o)}
            accessibilityLabel={[o.label, o.detail].filter(Boolean).join('、')}
            style={({ pressed }) => [list.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
          >
            {before?.(o)}
            <View style={list.optionText}>
              <Text style={[list.optionLabel, { color: c.text }]}>{o.label}</Text>
              {o.detail ? <Text style={[list.optionDetail, { color: c.textSecondary }]}>{o.detail}</Text> : null}
            </View>
            {after?.(o)}
          </Pressable>
        ))}
      </View>
    </View>
  ));
}
