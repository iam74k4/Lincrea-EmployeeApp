// 時間割で選んだ時間を、画面を移らずに予約する: 件名・種別を入れる下からのシート（QuickBookSheet）と、予約したあとの知らせ（BookedToast）。
// シートには会議室・日・時間が出ているので、確かめのダイアログは出さない。予約したら、時間割に自分の予約として出し、しばらく「取り消す」を出す
// （CoCoToru は予約の番号を返さないので、取り消すときにその会議室のその日の予約を読み、同じ時間の自分の予約を消す）。
// 件名は、最近使ったもの（src/rooms/recentTitles.ts）を押して入れられる。種別は、会議室の最初のものから選び直せる。
// 詳細も入れたいときは「詳細も入力する」で、入れた件名・種別のまま、新規予約の画面を開く（シートを閉じ終えてから）。
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';

import { Button } from '../../components/ui/kit';
import { Sheet } from '../../components/ui/pickers';
import { notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import { sizes, useColors } from '../../core/theme';
import type { Reservation, ReservationDraft, Room, RoomRules } from '../../models/rooms';
import { Icon } from '../../platform/icons';
import { recentTitles, rememberTitle } from '../../rooms/recentTitles';
import { conflictsOf, draftProblem, lengthText, madeFrom, rangeText } from '../../rooms/roomRules';
import { cancelReservation, createReservation, loadRoomDay } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';
import type { GridSelection } from './DayGrid';
import { shortDay } from './roomParts';

const TITLE = '会議室予約';
const INPUT_ERROR = '入力項目エラー';
/** シートに出す、最近使った件名の数 */
const RECENTS_SHOWN = 4;
/** 予約したあとの知らせを出しておく時間（ミリ秒）。取り消したあとは短く */
const TOAST_MS = 8000;
const UNDONE_MS = 3000;

/** 予約した会議室・日・時間（知らせと「取り消す」に使う） */
export type Booked = GridSelection & { date: string; roomName: string };

/**
 * 選んだ時間で予約するシート。target を渡すと開き、null で閉じる。
 * reservations は、その日の予約（重なりを、送る前に確かめる。読めていなければ null。CoCoToru も断る）
 */
export function QuickBookSheet({
  target,
  rooms,
  date,
  rules,
  reservations,
  onClose,
  onBooked,
  onFailed,
  onMore,
}: {
  target: GridSelection | null;
  rooms: readonly Room[];
  date: string;
  rules: RoomRules;
  reservations: readonly Reservation[] | null;
  onClose: () => void;
  onBooked: (booked: Booked) => void;
  /** 予約できなかった（ほかの人が先に予約した など。その日の予約を読み直す） */
  onFailed: () => void;
  /** 「詳細も入力する」: シートを閉じ終えたあとに、入れた件名・種別で新規予約の画面を開く */
  onMore: (draft: ReservationDraft) => void;
}) {
  const room = target ? rooms.find((r) => r.id === target.roomId) : undefined;
  const after = useRef<(() => void) | null>(null);
  return (
    <Sheet
      compact
      visible={target !== null && room !== undefined}
      title={room?.name ?? ''}
      onClose={onClose}
      onClosed={() => {
        const next = after.current;
        after.current = null;
        next?.();
      }}
    >
      {target && room ? (
        <QuickBookForm
          // 開くたびに、入力を空から
          key={`${target.roomId} ${target.start} ${target.end}`}
          target={target}
          room={room}
          date={date}
          rules={rules}
          reservations={reservations}
          onBooked={onBooked}
          onFailed={onFailed}
          onMore={(draft) => {
            after.current = () => onMore(draft);
            onClose();
          }}
        />
      ) : null}
    </Sheet>
  );
}

function QuickBookForm({
  target,
  room,
  date,
  rules,
  reservations,
  onBooked,
  onFailed,
  onMore,
}: {
  target: GridSelection;
  room: Room;
  date: string;
  rules: RoomRules;
  reservations: readonly Reservation[] | null;
  onBooked: (booked: Booked) => void;
  onFailed: () => void;
  onMore: (draft: ReservationDraft) => void;
}) {
  const c = useColors();
  const { session } = useSession();
  const { busy, run, guard } = useWrite();
  const [title, setTitle] = useState('');
  const [kindId, setKindId] = useState(room.kinds[0]?.id ?? '');
  const [recents, setRecents] = useState<string[] | null>(null);
  const input = useRef<TextInputInstance>(null);
  useEffect(() => {
    let live = true;
    void recentTitles(session!.username).then((list) => {
      if (!live) return;
      setRecents(list.slice(0, RECENTS_SHOWN));
      // 最近の件名がなければ、すぐ打てるように欄を選んでおく（キーボードが出て、シートはその上に上がる）
      if (list.length === 0) input.current?.focus();
    });
    return () => {
      live = false;
    };
  }, [session]);
  const draft: ReservationDraft = { roomId: room.id, date, start: target.start, end: target.end, title: title.trim(), detail: '', kindId };

  const save = async () => {
    const problem = draftProblem(draft, rules, todayString(), new Date(), { room });
    if (problem) return notify(INPUT_ERROR, problem);
    const clashes = reservations ? conflictsOf({ ...draft, start: target.start, end: target.end }, reservations) : [];
    if (clashes.length > 0) {
      const text = clashes.map((r) => `${rangeText(r.start, r.end)} ${r.title}（${r.organizer.name}）`).join('\n');
      return notify(INPUT_ERROR, `指定の時間には既に予約があります。\n${text}`);
    }
    if (await run(TITLE, () => createReservation(session!, draft))) {
      void rememberTitle(session!.username, draft.title);
      onBooked({ roomId: room.id, date, start: target.start, end: target.end, roomName: room.name });
    } else onFailed();
  };

  return (
    <View style={styles.body}>
      <Text style={[styles.summary, { color: c.textSecondary }]}>
        {`${shortDay(date)} ${rangeText(target.start, target.end)}（${lengthText(target.end - target.start)}）`}
      </Text>
      <TextInput
        ref={input}
        value={title}
        onChangeText={setTitle}
        placeholder="件名（必須）"
        placeholderTextColor={c.textSecondary}
        accessibilityLabel="件名"
        maxLength={100}
        returnKeyType="done"
        editable={!busy}
        style={[styles.input, { color: c.text, backgroundColor: c.card, borderColor: c.separator }]}
      />
      {recents && recents.length > 0 ? (
        <View style={styles.chips} accessibilityLabel="最近使った件名">
          {recents.map((t) => (
            <Pressable
              key={t}
              onPress={() => setTitle(t)}
              accessibilityRole="button"
              accessibilityLabel={`件名に「${t}」を入れる`}
              style={({ pressed }) => [styles.chip, { backgroundColor: pressed ? c.pressed : c.card, borderColor: c.separator }]}
            >
              <Text style={[styles.chipText, { color: c.text }]} numberOfLines={1}>
                {t}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {room.kinds.length > 1 ? (
        <View style={styles.kindRow}>
          <Text style={[styles.kindLabel, { color: c.text }]}>種別</Text>
          <View style={[styles.kinds, { backgroundColor: c.card, borderColor: c.separator }]} accessibilityRole="radiogroup">
            {room.kinds.map((k) => {
              const on = k.id === kindId;
              return (
                <Pressable
                  key={k.id}
                  onPress={() => setKindId(k.id)}
                  accessibilityRole="radio"
                  accessibilityLabel={k.name}
                  accessibilityState={{ checked: on }}
                  style={[styles.kind, on && { backgroundColor: c.accent }]}
                >
                  <Text style={[styles.kindText, { color: on ? c.onAccent : c.text }]} numberOfLines={1}>
                    {k.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      <Pressable
        onPress={() => onMore(draft)}
        disabled={busy}
        accessibilityRole="button"
        accessibilityHint="新規予約の画面を開きます"
        style={({ pressed }) => [styles.more, pressed && styles.pressed]}
      >
        <Text style={[styles.moreText, { color: c.accent }]}>詳細も入力する</Text>
        <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.accent} />
      </Pressable>
      <Button title="予約する" onPress={guard(save)} busy={busy} disabled={!draft.title} />
    </View>
  );
}

/**
 * 予約したあとに、画面の下に浮かせる知らせ（「予約しました」と「取り消す」）。しばらくしたら onDone で消す。
 * 取り消したら「予約を取り消しました」に変え、少しして消す。onChanged は、その日の予約を読み直す
 */
export function BookedToast({ booked, bottom, onDone, onChanged }: { booked: Booked; bottom: number; onDone: () => void; onChanged: () => void }) {
  const c = useColors();
  const { session } = useSession();
  const { busy, run, guard } = useWrite();
  const [undone, setUndone] = useState(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);
  // 取り消しているあいだは消さない
  useEffect(() => {
    if (busy) return;
    const timer = setTimeout(() => done.current(), undone ? UNDONE_MS : TOAST_MS);
    return () => clearTimeout(timer);
  }, [busy, undone]);
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(undone ? '予約を取り消しました' : '予約しました');
  }, [undone]);

  const undo = async () => {
    const ok = await run(TITLE, async () => {
      const made = madeFrom(booked, await loadRoomDay(session!, booked.roomId, booked.date));
      if (!made) throw new Error('予約が見つかりませんでした。予約一覧から取り消してください。');
      await cancelReservation(session!, made.id);
    });
    if (ok) setUndone(true);
    onChanged();
  };

  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.toast, { bottom: bottom + 8, backgroundColor: c.card, borderColor: c.separator, shadowColor: '#000' }]}
    >
      <Icon name="check-filled" size={24} tintColor={c.available.text} />
      <View style={styles.toastText}>
        <Text style={[styles.toastTitle, { color: c.text }]}>{undone ? '予約を取り消しました' : '予約しました'}</Text>
        <Text style={[styles.toastSub, { color: c.textSecondary }]} numberOfLines={1}>
          {`${booked.roomName}・${shortDay(booked.date)} ${rangeText(booked.start, booked.end)}`}
        </Text>
      </View>
      {undone ? null : (
        <Pressable onPress={guard(undo)} disabled={busy} accessibilityRole="button" accessibilityLabel="予約を取り消す" hitSlop={6} style={({ pressed }) => [styles.undo, pressed && styles.pressed]}>
          {busy ? <ActivityIndicator color={c.textSecondary} /> : <Text style={[styles.undoText, { color: c.accent }]}>取り消す</Text>}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, gap: 12 },
  summary: { fontSize: 15, marginTop: -8, fontVariant: ['tabular-nums'] },
  input: { minHeight: 50, borderRadius: sizes.radius, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, fontSize: 17 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, maxWidth: '100%', borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, justifyContent: 'center' },
  chipText: { fontSize: 15 },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  kindLabel: { flex: 1, fontSize: 17 },
  kinds: { flexDirection: 'row', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 3, gap: 3, flexShrink: 1 },
  kind: { minHeight: 38, minWidth: 72, borderRadius: 9, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  kindText: { fontSize: 15, fontWeight: '600' },
  more: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  moreText: { fontSize: 16 },
  pressed: { opacity: 0.6 },
  toast: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  toastText: { flex: 1, gap: 2 },
  toastTitle: { fontSize: 16, fontWeight: '600' },
  toastSub: { fontSize: 13, fontVariant: ['tabular-nums'] },
  undo: { minHeight: 44, minWidth: 44, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  undoText: { fontSize: 16, fontWeight: '600' },
});
