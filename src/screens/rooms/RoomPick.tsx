// 下の帯の会議室を押すと出す、会議室を選び直すシート（枠を長押しして横に動かす代わり。遠くの会議室へ移すときや、読み上げで使う）。
// 選んでいる時間のまま、拠点の会議室ごとに「空き」「重複あり」「閲覧のみ」を出し、空いている会議室だけ選べる（roomRules の roomChoices）。
// 選んだら、時間割の枠がその会議室の列へ移る（列が切れて見えるときは、時間割が横に送る）。
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Sheet } from '../../components/ui/pickers';
import { sizes, useColors } from '../../core/theme';
import type { Reservation, Room } from '../../models/rooms';
import { Icon } from '../../platform/icons';
import { rangeText, roomChoices, type RoomState } from '../../rooms/roomRules';
import type { GridSelection } from './DayGrid';
import { shortDay } from './roomParts';

const STATE_LABEL: Record<RoomState, string> = { free: '空き', clash: '重複あり', view: '閲覧のみ' };

/**
 * 会議室を選び直すシート。open のあいだ開く（item は、閉じていくあいだも出しておく: roomParts の useSheetItem）。
 * reservations は、その日の予約（予約を変えているときは、変える予約そのものを外したもの）
 */
export function RoomPickSheet({
  item,
  open,
  rooms,
  reservations,
  date,
  onPick,
  onClose,
}: {
  item: GridSelection | null;
  open: boolean;
  rooms: readonly Room[];
  reservations: readonly Reservation[];
  date: string;
  onPick: (roomId: string) => void;
  onClose: () => void;
}) {
  const c = useColors();
  const { height } = useWindowDimensions();
  return (
    <Sheet compact visible={open && item !== null} title="会議室を選択" onClose={onClose}>
      {item ? (
        <View style={styles.body}>
          <Text style={[styles.summary, { color: c.textSecondary }]}>{`${shortDay(date)} ${rangeText(item.start, item.end)}`}</Text>
          {/* 会議室が多い拠点でも、シートが画面の上まで伸びないように */}
          <ScrollView style={{ maxHeight: height * 0.55 }} bounces={false}>
            <View style={[styles.card, { backgroundColor: c.card }]}>
              {roomChoices(item, rooms, reservations).map(({ room, state }, i) => {
                const current = room.id === item.roomId;
                const ok = state === 'free' || current;
                const tag = state === 'free' ? c.available : state === 'clash' ? c.stopped : { text: c.textSecondary, background: c.chip };
                return (
                  <Pressable
                    key={room.id}
                    onPress={() => (current ? onClose() : onPick(room.id))}
                    disabled={!ok}
                    accessibilityRole="button"
                    accessibilityLabel={`${room.name}、${STATE_LABEL[state]}`}
                    accessibilityState={{ selected: current, disabled: !ok }}
                    style={({ pressed }) => [
                      styles.row,
                      i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
                      pressed && { backgroundColor: c.pressed },
                    ]}
                  >
                    <Text style={[styles.name, { color: ok ? c.text : c.textSecondary }]} numberOfLines={1}>
                      {room.name}
                    </Text>
                    {current ? <Icon name="check" size={16} weight="semibold" tintColor={c.accent} /> : null}
                    <View style={[styles.tag, { backgroundColor: tag.background }]}>
                      <Text style={[styles.tagText, { color: tag.text }]} numberOfLines={1}>
                        {STATE_LABEL[state]}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, gap: 10 },
  summary: { marginTop: -8, paddingHorizontal: 4, fontSize: 15, fontVariant: ['tabular-nums'] },
  card: { borderRadius: sizes.cardRadius, overflow: 'hidden' },
  row: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, fontSize: 17 },
  tag: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  tagText: { fontSize: 13, fontWeight: '600' },
});
