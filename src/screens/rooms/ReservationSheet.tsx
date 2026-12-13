// 時間割で予約の箱を押したときの、予約の詳細の下からのシート（画面を移らずに見る。予約一覧からは、予約の詳細の画面: ReservationScreen）。
// 種別・繰り返し・使用中／終了のしるし、日時と長さ・会議室・主催者・参加者・詳細を出す（長い詳細は、シートの中で送る）。
// 変えられる予約で、まだ終わっていなければ「取消」「変更」を出す。取消は確かめてから（取り消した予約は戻せない）。
// 変更は、シートを閉じ終えてから onChange（画面が、時間割の上で時間を動かすか、予約の変更の画面を開く: DayActions）。
import { useRef } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Badge, Button } from '../../components/ui/kit';
import { Sheet } from '../../components/ui/pickers';
import { confirm, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import type { Reservation, Room } from '../../models/rooms';
import { isPast, lengthText, nowOn, rangeText } from '../../rooms/roomRules';
import { cancelReservation } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';
import { cancelQuestion, shortDay } from './roomParts';

const TITLE = '会議室予約';
/** 詳細の行を出す高さの上限（画面の高さに対して。越えたら、シートの中で送る） */
const BODY_MAX = 0.5;

/**
 * 予約の詳細のシート。open のあいだ開く（item は、閉じていくあいだも出しておく。roomParts の useSheetItem）。
 * siteName は拠点の名前（取消の確かめに出す）。onCancelled は、取り消したあと（画面が、シートを閉じて知らせを出す）
 */
export function ReservationSheet({
  item,
  open,
  rooms,
  siteName,
  onClose,
  onChange,
  onCancelled,
}: {
  item: Reservation | null;
  open: boolean;
  rooms: readonly Room[];
  siteName: string;
  onClose: () => void;
  onChange: (r: Reservation) => void;
  onCancelled: (r: Reservation) => void;
}) {
  const after = useRef<(() => void) | null>(null);
  return (
    <Sheet
      compact
      visible={open && item !== null}
      title={item?.title ?? ''}
      onClose={onClose}
      onClosed={() => {
        const next = after.current;
        after.current = null;
        next?.();
      }}
    >
      {item ? (
        <Detail
          r={item}
          room={rooms.find((x) => x.id === item.roomId)}
          siteName={siteName}
          onChange={(r) => {
            after.current = () => onChange(r);
            onClose();
          }}
          onCancelled={onCancelled}
        />
      ) : null}
    </Sheet>
  );
}

function Detail({
  r,
  room,
  siteName,
  onChange,
  onCancelled,
}: {
  r: Reservation;
  room: Room | undefined;
  siteName: string;
  onChange: (r: Reservation) => void;
  onCancelled: (r: Reservation) => void;
}) {
  const c = useColors();
  const { session } = useSession();
  const { height } = useWindowDimensions();
  const { busy, run, guard } = useWrite();
  const today = todayString();
  const now = new Date();
  const past = isPast(r, today, now);
  const minute = nowOn(r.date, today, now);
  const inUse = minute !== null && r.start <= minute && minute < r.end;
  const canChange = r.editable && !past;
  const who = r.organizerIsMe ? `${r.organizer.name}（自分）` : r.organizer.name;

  const cancel = async () => {
    if (!(await confirm(TITLE, cancelQuestion(r, `${siteName} ${room?.name ?? ''}`.trim()), '取消', true))) return;
    if (await run(TITLE, () => cancelReservation(session!, r.id))) onCancelled(r);
  };

  return (
    <View style={styles.body}>
      <ScrollView style={{ maxHeight: height * BODY_MAX }} contentContainerStyle={styles.lines} showsVerticalScrollIndicator={false} alwaysBounceVertical={false}>
        <View style={styles.badges}>
          {r.kind.name ? <Badge text={r.kind.name} tone="plain" /> : null}
          {r.repeating ? <Badge text="繰り返し" tone="plain" /> : null}
          {inUse ? <Badge text="使用中" tone="ok" /> : past ? <Badge text="終了" tone="plain" /> : null}
        </View>
        <Line label="日時" value={`${shortDay(r.date)} ${rangeText(r.start, r.end)}（${lengthText(r.end - r.start)}）`} />
        <Line label="会議室" value={room?.name ?? ''} sub={room?.description || undefined} />
        <Line label="主催者" value={who} sub={r.organizer.dept || undefined} />
        {r.attendees.length > 0 ? <Line label="参加者" value={`${r.attendees.length}名`} sub={r.attendees.join('、')} /> : null}
        {r.detail ? (
          <View style={[styles.detail, { borderTopColor: c.separator }]}>
            <Text style={[styles.detailText, { color: c.text }]} selectable>
              {r.detail}
            </Text>
          </View>
        ) : null}
      </ScrollView>
      {canChange ? (
        <View style={styles.buttons}>
          <View style={styles.button}>
            <Button title="取消" kind="destructive" onPress={guard(cancel)} busy={busy} />
          </View>
          <View style={styles.button}>
            <Button title="変更" onPress={() => onChange(r)} disabled={busy} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** 見出しと中身の 1 行（sub は中身の下に小さく） */
function Line({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const c = useColors();
  return (
    <View style={styles.line} accessible accessibilityLabel={[label, value, sub].filter(Boolean).join('、')}>
      <Text style={[styles.lineLabel, { color: c.textSecondary }]}>{label}</Text>
      <View style={styles.lineValue}>
        <Text style={[styles.lineText, { color: c.text }]}>{value}</Text>
        {sub ? <Text style={[styles.lineSub, { color: c.textSecondary }]}>{sub}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, gap: 16 },
  lines: { gap: 12 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: -6 },
  line: { flexDirection: 'row', gap: 12 },
  lineLabel: { width: 52, fontSize: 15, lineHeight: 21 },
  lineValue: { flex: 1, gap: 2 },
  lineText: { fontSize: 16, lineHeight: 21, fontVariant: ['tabular-nums'] },
  lineSub: { fontSize: 13, lineHeight: 18 },
  detail: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  detailText: { fontSize: 15, lineHeight: 22 },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1 },
});
