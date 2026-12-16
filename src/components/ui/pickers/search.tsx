// 文字で探して選ぶ欄（押すとシートが開き、打った文字で探す。1 件を選ぶ・いくつも選ぶ）。
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '../../../platform/icons';
import { useColors } from '../../../core/theme';
import { OptionGroups } from './optionGroups';
import { list } from './optionList';
import { PickerRow } from './rows';
import { Sheet } from './sheet';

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
  // query: いま出ている結果を探した文字（打ち替えた直後は、まだ前の文字の結果が出ている）
  const [state, setState] = useState<{ items: Found<T>[]; error: string; loading: boolean; query: string }>({ items: [], error: '', loading: false, query: '' });
  // いくつも選ぶときに、印を付けたもの（押した順。まとめて選ぶ行は、その全員）
  const [picked, setPicked] = useState<FoundOne<T>[]>([]);
  const many = onPickMany !== undefined;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState((s) => ({ ...s, loading: true, error: '' }));
      search(text, controller.signal).then(
        (items) => !controller.signal.aborted && setState({ items, error: '', loading: false, query: text }),
        (e: unknown) => !controller.signal.aborted && setState({ items: [], error: e instanceof Error ? e.message : String(e), loading: false, query: text }),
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
    // 打ち替えてから探し終わるまでは、前の文字の結果が出ている。それを確定キーで選ばない
    if (state.loading || state.query !== text || state.items.length !== 1) return;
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
        <View style={list.searchBox}>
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
            style={[list.searchInput, { backgroundColor: c.card, color: c.text }]}
          />
        </View>
        <ScrollView contentContainerStyle={list.options} keyboardShouldPersistTaps="handled">
          {state.loading ? <ActivityIndicator style={styles.searchSpinner} /> : null}
          {state.error ? <Text style={[list.searchNote, { color: c.danger }]}>{state.error}</Text> : null}
          {!state.loading && !state.error && state.items.length === 0 ? <Text style={[list.searchNote, { color: c.textSecondary }]}>見つかりません</Text> : null}
          <OptionGroups
            items={state.items}
            keyOf={(o) => o.key}
            onPress={pick}
            spoken={(o) => (many ? { accessibilityRole: 'checkbox', accessibilityState: { checked: isPicked(o) } } : { accessibilityRole: 'button' })}
            before={(o) => (many ? <Icon name={isPicked(o) ? 'check-filled' : 'circle-empty'} size={22} tintColor={isPicked(o) ? c.accent : c.textSecondary} /> : null)}
          />
        </ScrollView>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  searchSpinner: { marginVertical: 16 },
});
