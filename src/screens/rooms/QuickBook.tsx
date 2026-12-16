// 時間割で選んだ時間を、画面を移らずに予約する・変える: 件名・種別を入れる下からのシート（QuickBookSheet）と、そのあとの知らせ（DoneToast）。
// シートには会議室・日・時間が出ているので、確かめのダイアログは出さない。予約したら、時間割に自分の予約として出し、しばらく「取り消す」を出す
// （CoCoToru は予約の番号を返さないので、取り消すときにその会議室のその日の予約を読み、同じ時間の自分の予約を消す）。
// 予約を時間割の上で変えているとき（editing）は、件名・種別をその予約から入れ、「変更する」で変え、しばらく「元に戻す」を出す
// （変える前の会議室・時刻・件名・種別・詳細に戻す。主催者・参加者は、変えても戻してもそのまま）。
// 件名は、最近使ったもの（src/rooms/recentTitles.ts）を押して入れられる。種別は、会議室で選べるものから選び直せる。
// 詳細も入れたいときは「詳細も入力する（変更する）」で、入れた値のまま、新規予約（予約の変更）の画面を開く（シートを閉じ終えてから）。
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
import { conflictsOf, draftOf, draftProblem, lengthText, madeFrom, rangeText, sameDraft } from '../../rooms/roomRules';
import { cancelReservation, createReservation, loadRoomDay, updateReservation } from '../../rooms/roomsSource';
import { useSignedInSession } from '../../session/SessionContext';
import type { GridSelection } from './DayGrid';
import { shortDay } from './roomParts';

const TITLE = '会議室予約';
const INPUT_ERROR = '入力項目エラー';
/** シートに出す、最近使った件名の数 */
const RECENTS_SHOWN = 4;
/** 知らせを出しておく時間（ミリ秒）。取り消した・元に戻したあとは短く */
const TOAST_MS = 8000;
const UNDONE_MS = 3000;

/** 予約した（変えた・取り消した）会議室・日・時間（知らせに出す） */
export type Booked = GridSelection & { date: string; roomName: string };

/**
 * 予約・変更・取消のあとの知らせ。予約は「取り消す」、変更は「元に戻す」（id の予約を restore に戻す）を出す。取消は知らせだけ
 * （取り消した予約は、主催者・参加者・繰り返しを作り直せないので、戻さない）
 */
export type Done =
  | { kind: 'booked'; at: Booked }
  | { kind: 'changed'; at: Booked; before: Booked; id: string; restore: ReservationDraft }
  | { kind: 'cancelled'; at: Booked };

/** 予約を、知らせに出す形にする */
export function bookedOf(r: { roomId: string; date: string; start: number; end: number }, rooms: readonly Room[]): Booked {
  return { roomId: r.roomId, date: r.date, start: r.start, end: r.end, roomName: rooms.find((x) => x.id === r.roomId)?.name ?? '' };
}

/** シートで予約する時間と、変える予約（予約するときは null） */
export type QuickBookItem = { at: GridSelection; editing: Reservation | null };

/**
 * 選んだ時間で予約する（editing があれば、その予約を変える）シート。open のあいだ開く（item は、閉じていくあいだも出しておく。
 * round が替わると入力を始めから。roomParts の useSheetItem）。
 * reservations は、その日の予約（重なりを、送る前に確かめる。変える予約そのものは見ない。読めていなければ null。CoCoToru も断る）
 */
export function QuickBookSheet({
  item,
  open,
  round,
  rooms,
  date,
  rules,
  reservations,
  onClose,
  onDone,
  onFailed,
  onMore,
}: {
  item: QuickBookItem | null;
  open: boolean;
  round: number;
  rooms: readonly Room[];
  date: string;
  rules: RoomRules;
  reservations: readonly Reservation[] | null;
  onClose: () => void;
  /** 予約した・変えた */
  onDone: (done: Done) => void;
  /** 予約・変更できなかった（ほかの人が先に予約した など。その日の予約を読み直す） */
  onFailed: () => void;
  /** 「詳細も入力する（変更する）」: シートを閉じ終えたあとに、入れた値で新規予約（予約の変更）の画面を開く */
  onMore: (draft: ReservationDraft) => void;
}) {
  const room = item ? rooms.find((r) => r.id === item.at.roomId) : undefined;
  const after = useRef<(() => void) | null>(null);
  return (
    <Sheet
      compact
      visible={open && room !== undefined}
      title={item?.editing ? '予約の変更' : (room?.name ?? '')}
      onClose={onClose}
      onClosed={() => {
        const next = after.current;
        after.current = null;
        next?.();
      }}
    >
      {item && room ? (
        <QuickBookForm
          // 開くたびに、入力を始めから
          key={round}
          target={item.at}
          editing={item.editing}
          room={room}
          rooms={rooms}
          date={date}
          rules={rules}
          reservations={reservations}
          onDone={onDone}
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
  editing,
  room,
  rooms,
  date,
  rules,
  reservations,
  onDone,
  onFailed,
  onMore,
}: {
  target: GridSelection;
  editing: Reservation | null;
  room: Room;
  rooms: readonly Room[];
  date: string;
  rules: RoomRules;
  reservations: readonly Reservation[] | null;
  onDone: (done: Done) => void;
  onFailed: () => void;
  onMore: (draft: ReservationDraft) => void;
}) {
  const c = useColors();
  const session = useSignedInSession();
  const { busy, run, guard } = useWrite();
  const [title, setTitle] = useState(editing?.title ?? '');
  // 変えるときは、その予約の種別（移した会議室で選べなければ、その会議室の最初の種別）
  const [kindId, setKindId] = useState(room.kinds.find((k) => k.id === editing?.kind.id)?.id ?? room.kinds[0]?.id ?? '');
  const [recents, setRecents] = useState<string[] | null>(null);
  const input = useRef<TextInputInstance>(null);
  const changing = editing !== null;
  useEffect(() => {
    let live = true;
    void recentTitles(session.username).then((list) => {
      if (!live) return;
      // 変えるときは、いまの件名を出さない
      setRecents(list.filter((t) => t !== editing?.title).slice(0, RECENTS_SHOWN));
      // 予約するときに最近の件名がなければ、すぐ打てるように欄を選んでおく（キーボードが出て、シートはその上に上がる）
      if (list.length === 0 && !changing) input.current?.focus();
    });
    return () => {
      live = false;
    };
  }, [session, changing, editing?.title]);
  const draft: ReservationDraft = { roomId: room.id, date, start: target.start, end: target.end, title: title.trim(), detail: editing?.detail ?? '', kindId };
  // 時間・会議室を変えたら、変える前を小さく出す（会議室は、変えたときだけ出す）
  const otherRoom = editing !== null && editing.roomId !== room.id;
  const moved = editing !== null && (otherRoom || editing.start !== target.start || editing.end !== target.end);
  const before = editing ? [otherRoom ? rooms.find((r) => r.id === editing.roomId)?.name : null, rangeText(editing.start, editing.end)].filter(Boolean).join(' ') : '';

  const save = async () => {
    const problem = draftProblem(draft, rules, todayString(), new Date(), { room, editing });
    if (problem) return notify(INPUT_ERROR, problem);
    if (editing && sameDraft(draft, draftOf(editing))) return notify(TITLE, '予約内容が変更されていません。');
    const clashes = reservations ? conflictsOf({ ...draft, start: target.start, end: target.end }, reservations, editing?.id) : [];
    if (clashes.length > 0) {
      const text = clashes.map((r) => `${rangeText(r.start, r.end)} ${r.title}（${r.organizer.name}）`).join('\n');
      return notify(INPUT_ERROR, `指定の時間には既に予約があります。\n${text}`);
    }
    const at = bookedOf({ roomId: room.id, date, start: target.start, end: target.end }, rooms);
    if (editing) {
      if (await run(TITLE, () => updateReservation(session, editing.id, draft))) {
        onDone({ kind: 'changed', at, before: bookedOf(editing, rooms), id: editing.id, restore: draftOf(editing) });
      } else onFailed();
      return;
    }
    if (await run(TITLE, () => createReservation(session, draft))) {
      void rememberTitle(session.username, draft.title);
      onDone({ kind: 'booked', at });
    } else onFailed();
  };

  return (
    <View style={styles.body}>
      <View style={styles.summary}>
        <Text style={[styles.summaryText, { color: changing ? c.text : c.textSecondary }]}>
          {`${otherRoom ? `${room.name}・` : ''}${shortDay(date)} ${rangeText(target.start, target.end)}（${lengthText(target.end - target.start)}）`}
        </Text>
        {moved ? <Text style={[styles.summaryBefore, { color: c.textSecondary }]}>{`変更前 ${before}`}</Text> : null}
      </View>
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
        accessibilityHint={changing ? '予約の変更の画面を開きます' : '新規予約の画面を開きます'}
        style={({ pressed }) => [styles.more, pressed && styles.pressed]}
      >
        <Text style={[styles.moreText, { color: c.accent }]}>{changing ? '詳細も変更する' : '詳細も入力する'}</Text>
        <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.accent} />
      </Pressable>
      <Button title={changing ? '変更する' : '予約する'} onPress={guard(save)} busy={busy} disabled={!draft.title} />
    </View>
  );
}

/** 知らせの字（済んだとき・戻したとき）と、戻す押し手の字 */
const TOAST_TEXT: Record<Done['kind'], { done: string; undone: string; undo: string | null }> = {
  booked: { done: '予約しました', undone: '予約を取り消しました', undo: '取り消す' },
  changed: { done: '予約を変更しました', undone: '変更を元に戻しました', undo: '元に戻す' },
  cancelled: { done: '予約を取り消しました', undone: '', undo: null },
};

/**
 * 予約・変更・取消のあとに、画面の下に浮かせる知らせ（「予約しました」と「取り消す」など）。しばらくしたら onDone で消す。
 * 取り消した・元に戻したら字を変え、少しして消す。onChanged は、その日の予約を読み直す
 */
export function DoneToast({ done, bottom, onDone, onChanged }: { done: Done; bottom: number; onDone: () => void; onChanged: () => void }) {
  const c = useColors();
  const session = useSignedInSession();
  const { busy, run, guard } = useWrite();
  const [undone, setUndone] = useState(false);
  const text = TOAST_TEXT[done.kind];
  const shown = undone && done.kind === 'changed' ? done.before : done.at;
  const hide = useRef(onDone);
  useEffect(() => {
    hide.current = onDone;
  }, [onDone]);
  // 戻しているあいだは消さない
  useEffect(() => {
    if (busy) return;
    const timer = setTimeout(() => hide.current(), undone ? UNDONE_MS : TOAST_MS);
    return () => clearTimeout(timer);
  }, [busy, undone]);
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(undone ? text.undone : text.done);
  }, [undone, text]);

  const undo = async () => {
    const ok = await run(TITLE, async () => {
      if (done.kind === 'changed') return updateReservation(session, done.id, done.restore);
      const made = madeFrom(done.at, await loadRoomDay(session, done.at.roomId, done.at.date));
      if (!made) throw new Error('予約が見つかりませんでした。予約一覧から取り消してください。');
      await cancelReservation(session, made.id);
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
        <Text style={[styles.toastTitle, { color: c.text }]}>{undone ? text.undone : text.done}</Text>
        <Text style={[styles.toastSub, { color: c.textSecondary }]} numberOfLines={1}>
          {`${shown.roomName}・${shortDay(shown.date)} ${rangeText(shown.start, shown.end)}`}
        </Text>
      </View>
      {undone || !text.undo ? null : (
        <Pressable
          onPress={guard(undo)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={done.kind === 'changed' ? '変更を元に戻す' : '予約を取り消す'}
          hitSlop={6}
          style={({ pressed }) => [styles.undo, pressed && styles.pressed]}
        >
          {busy ? <ActivityIndicator color={c.textSecondary} /> : <Text style={[styles.undoText, { color: c.accent }]}>{text.undo}</Text>}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, gap: 12 },
  summary: { marginTop: -8, gap: 2 },
  summaryText: { fontSize: 15, fontVariant: ['tabular-nums'] },
  summaryBefore: { fontSize: 13, fontVariant: ['tabular-nums'] },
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
