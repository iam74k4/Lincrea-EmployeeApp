// 選択肢の一覧（SelectField・SearchField のシートの中）で共通のもの: 小見出しごとのまとめ方と、一覧・行・探す欄の見た目。
import { StyleSheet } from 'react-native';

import { sizes } from '../../../core/theme';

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

export const list = StyleSheet.create({
  options: { padding: 16, paddingBottom: 40 },
  card: { borderRadius: sizes.cardRadius, overflow: 'hidden' },
  option: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  optionText: { flex: 1, gap: 2 },
  optionLabel: { fontSize: 17 },
  optionDetail: { fontSize: 13 },
  searchBox: { paddingHorizontal: 16, paddingBottom: 4 },
  searchInput: { fontSize: 17, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  searchNote: { fontSize: 15, textAlign: 'center', paddingVertical: 16 },
  groupGap: { marginTop: 20 },
  groupTitle: { fontSize: 13, fontWeight: '600', marginLeft: 16, marginBottom: 6 },
});
