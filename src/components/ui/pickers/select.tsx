// 選択肢から 1 つ選ぶ欄（押すと一覧のシートが開く）。
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '../../../platform/icons';
import { matchesWords } from '../../../core/text';
import { useColors } from '../../../core/theme';
import { OptionGroups } from './optionGroups';
import { list } from './optionList';
import { PickerChip, PickerRow } from './rows';
import { Sheet } from './sheet';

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
  // 一覧（絞り込みと行）を作るのは、シートを開いてから閉じ終えるまでだけ。閉じているあいだは、欄を描き直しても、選択肢の数だけの行を作らない
  // （閉じる動きのあいだは、まだ見えているので残す）
  const [listed, setListed] = useState(false);
  const current = options.find((o) => o.value === value);
  const shown = !listed ? [] : searchHint ? options.filter((o) => matchesWords([o.label, o.detail ?? '', o.group ?? ''], text)) : options;
  const pick = (v: V) => {
    onChange(v);
    setOpen(false);
  };
  const openSheet = () => {
    setText('');
    setListed(true);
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
          // 閉じ終える前にまた開かれていたら（前の閉じ終えの知らせが遅れて届いた）、一覧は残す
          if (!open) setListed(false);
        }}
      >
        {listed ? (
          <>
            {searchHint ? (
              <View style={list.searchBox}>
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
                  style={[list.searchInput, { backgroundColor: c.card, color: c.text }]}
                />
              </View>
            ) : null}
            <ScrollView contentContainerStyle={list.options} keyboardShouldPersistTaps="handled">
              {shown.length === 0 ? (
                <Text style={[list.searchNote, { color: c.textSecondary }]}>見つかりません</Text>
              ) : (
                <OptionGroups
                  items={shown}
                  keyOf={(o) => o.value}
                  onPress={(o) => pick(o.value)}
                  spoken={(o) => ({ accessibilityRole: 'button', accessibilityState: { selected: o.value === value } })}
                  after={(o) => (o.value === value ? <Icon name="check" size={16} weight="semibold" tintColor={c.accent} /> : null)}
                />
              )}
              {extra ? (
                <View style={list.groupGap}>
                  <Text style={[list.groupTitle, { color: c.textSecondary }]} accessibilityRole="header">
                    {extra.title}
                  </Text>
                  <View style={[list.card, { backgroundColor: c.card }]}>
                    {extra.items.map((x, i) => (
                      <Pressable
                        key={x.key}
                        onPress={() => {
                          setExtraNext(x.key);
                          setOpen(false);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={x.label}
                        style={({ pressed }) => [list.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }, pressed && { backgroundColor: c.pressed }]}
                      >
                        <Text style={[list.optionLabel, list.optionText, { color: c.accent }]}>{x.label}</Text>
                        <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.textSecondary} />
                      </Pressable>
                    ))}
                  </View>
                  {extra.note ? <Text style={[styles.extraNote, { color: c.textSecondary }]}>{extra.note}</Text> : null}
                </View>
              ) : null}
            </ScrollView>
          </>
        ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  extraNote: { fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 8 },
});
