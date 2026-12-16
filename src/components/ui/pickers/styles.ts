// 選ぶ部品のいくつかで共通に使う見た目: カードの 1 行（PickerRow・TimeRange）と、小さいシートの下の文字の押し手（日付を消す・完了・時刻を消す）。
import { StyleSheet } from 'react-native';

export const common = StyleSheet.create({
  row: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  clear: { alignItems: 'center', padding: 20 },
  clearText: { fontSize: 17, fontWeight: '600' },
});
