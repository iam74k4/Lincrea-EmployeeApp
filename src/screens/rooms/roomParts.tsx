// 会議室予約の画面で共通に使う部品: 日を送る帯・1 日の時間の帯・見本の知らせ・予約の画面を開く道・取消の確かめの文・シートに出すもの・読み込みの表示・見出しの下から始める枠。
import { router } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { Button, Loaded, Note } from '../../components/ui/kit';
import { Calendar, dateLabel, Sheet } from '../../components/ui/pickers';
import { useServerData, type LoadFailure } from '../../components/ui/useServerData';
import { addDays, dateOf } from '../../core/calendar';
import { useColors } from '../../core/theme';
import type { Reservation, RoomRules } from '../../models/rooms';
import { Icon } from '../../platform/icons';
import { isRoomDay, rangeText, roomDayFrom } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { loadRoomsBase, ROOMS_SIGN_IN_NEEDED, usesSampleRooms } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

/** 'YYYY-MM-DD' → 「12/14(月)」 */
export function shortDay(date: string): string {
  const d = dateOf(date);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
}

/**
 * いまの時刻。分が替わるたび（と、アプリに戻ったとき）に描き直す
 * （画面を開いたままでも、今日の赤い線・過ぎた時間・予約できるかが進むように）
 */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const next = () => {
      timer = setTimeout(() => {
        setNow(new Date());
        next();
      }, 60_000 - (Date.now() % 60_000) + 50);
    };
    next();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(new Date());
    });
    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return now;
}

/** 最後に選んだ拠点（空き状況を開き直したときに、同じ拠点から始める。アプリを閉じるまで覚える） */
let lastSite: string | null = null;

export function lastSiteId(sites: readonly { id: string }[]): string {
  return lastSite && sites.some((s) => s.id === lastSite) ? lastSite : (sites[0]?.id ?? '');
}

export function rememberSite(id: string) {
  lastSite = id;
}

/** 拠点・会議室・予約の決まり（画面ごとに読む。CoCoToru の分は、しばらく覚えたものが返る） */
export function useRoomsBase() {
  const { session } = useSession();
  return useServerData((signal) => loadRoomsBase(session!, { signal }), [session]);
}

/** 新規予約の画面を、時間割で選んだ会議室・日・時刻（と、予約のシートで入れた件名・種別）を入れて開く */
export function openNewReservation(at: { roomId: string; date: string; start: number; end: number; title?: string; kindId?: string }) {
  const more = { ...(at.title ? { title: at.title } : {}), ...(at.kindId ? { kindId: at.kindId } : {}) };
  router.push({ pathname: '/rooms/new', params: { roomId: at.roomId, date: at.date, start: String(at.start), end: String(at.end), ...more } });
}

export function openReservation(id: string) {
  router.push({ pathname: '/rooms/reservation', params: { id } });
}

/** 予約の変更の画面を開く（時間割の上で変えていた会議室・時刻と、シートで入れた件名・種別を入れておける） */
export function openEditReservation(id: string, at?: { roomId: string; start: number; end: number; title?: string; kindId?: string }) {
  const more = at
    ? { roomId: at.roomId, start: String(at.start), end: String(at.end), ...(at.title ? { title: at.title } : {}), ...(at.kindId ? { kindId: at.kindId } : {}) }
    : {};
  router.push({ pathname: '/rooms/edit', params: { id, ...more } });
}

/**
 * 下からのシートに出すもの。閉じていくあいだも中身を残し（先に中身が消えて、空のシートが閉じていかないように）、
 * 開くたびに round を数える（シートの中身の key にして、入力を始めからにする）
 */
export function useSheetItem<T>() {
  const [state, setState] = useState<{ item: T | null; open: boolean; round: number }>({ item: null, open: false, round: 0 });
  const show = useCallback((item: T) => setState((s) => ({ item, open: true, round: s.round + 1 })), []);
  const close = useCallback(() => setState((s) => ({ ...s, open: false })), []);
  return { ...state, show, close };
}

/** 予約を取り消す前に聞く文（place は「品川 会議室-1」など。予約の詳細の画面・シートで同じ文） */
export function cancelQuestion(r: Reservation, place: string): string {
  const what = [place, `${dateLabel(r.date)} ${rangeText(r.start, r.end)}`, r.title].filter(Boolean).join('\n');
  const notes = ['取り消した予約は元に戻せません。', r.repeating ? '繰り返し予約のうち、この予約のみ取り消します。' : null].filter(Boolean).join('\n');
  return `以下の予約を取り消します。よろしいですか？\n\n${what}\n\n${notes}`;
}

export function openRoomDay(roomId: string, date: string) {
  router.push({ pathname: '/rooms/room', params: { roomId, date } });
}

/** 画面の上の知らせ: 見本のデータを出しているとき（審査用のデモ） */
export function RoomsNote() {
  const { session } = useSession();
  if (!session || !usesSampleRooms(session)) return null;
  return <Note text="サンプルデータを表示しています。CoCoToru とは連携していません（予約・変更・取消はこの端末内のみに反映されます）。" />;
}

/**
 * 読み込み中・読めなかったときの表示（Loaded と同じ）。CoCoToru へのサインインのシートを閉じて読めなかったときは、
 * 「いま使えません」ではなく、サインインが要ることと「サインイン」の押し手を出す（押すと読み直し、シートが開く）
 */
export function RoomsLoaded<T>({
  data,
  failure,
  loading,
  onRetry,
  children,
}: {
  data: T | null;
  failure: LoadFailure | null;
  loading: boolean;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  const c = useColors();
  if (data === null && failure?.message === ROOMS_SIGN_IN_NEEDED) {
    return (
      <View style={styles.signIn}>
        <Text style={[styles.signInTitle, { color: c.text }]} accessibilityRole="header">
          サインインが必要です
        </Text>
        <Text style={[styles.signInText, { color: c.textSecondary }]}>会議室予約を利用するには、CoCoToru へのサインインが必要です。</Text>
        <Button title="サインイン" onPress={onRetry} />
      </View>
    );
  }
  return (
    <Loaded data={data} failure={failure} loading={loading} onRetry={onRetry}>
      {children}
    </Loaded>
  );
}

/**
 * 日の見出しと、前の営業日・次の営業日。見出しを押すとカレンダーで選べる。今日でなければ「今日」で戻れる。
 * 会議室の日でない日（土日・祝日 など。rules）は、飛ばす・選べない（読み上げも「前日」ではなく「前の営業日」）
 */
export function DayBar({ date, rules, onChange }: { date: string; rules: RoomRules; onChange: (date: string) => void }) {
  const c = useColors();
  const today = todayString();
  const [open, setOpen] = useState(false);
  const d = dateOf(date);
  const title = `${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`;
  return (
    <View style={styles.dayBar}>
      <Pressable onPress={() => onChange(roomDayFrom(addDays(date, -1), rules, -1))} accessibilityRole="button" accessibilityLabel="前の営業日" hitSlop={10} style={styles.arrowBox}>
        <Text style={[styles.arrow, { color: c.accent }]}>‹</Text>
      </Pressable>
      <View style={styles.dayCenter}>
        <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${d.getFullYear()}年${title}、日付を選択`} hitSlop={6} style={styles.dayTitleBox}>
          <Text style={[styles.dayTitle, { color: c.text }]}>{title}</Text>
          <Icon name="chevron-down" size={12} weight="semibold" tintColor={c.textSecondary} />
        </Pressable>
        {date !== today && isRoomDay(today, rules) ? (
          <Pressable onPress={() => onChange(today)} accessibilityRole="button" accessibilityLabel="今日に戻る" hitSlop={8} style={[styles.todayChip, { backgroundColor: c.chip }]}>
            <Text style={[styles.todayText, { color: c.accent }]}>今日</Text>
          </Pressable>
        ) : null}
      </View>
      <Pressable onPress={() => onChange(roomDayFrom(addDays(date, 1), rules, 1))} accessibilityRole="button" accessibilityLabel="次の営業日" hitSlop={10} style={styles.arrowBox}>
        <Text style={[styles.arrow, { color: c.accent }]}>›</Text>
      </Pressable>
      <Sheet compact visible={open} title="日付" onClose={() => setOpen(false)}>
        {open ? (
          <View style={styles.calendar}>
            <Calendar
              value={date}
              isClosed={(d) => !isRoomDay(d, rules)}
              onPick={(picked) => {
                setOpen(false);
                onChange(picked);
              }}
            />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

/** 時間の帯の目盛り（帯と同じ幅に置く。3 時間ごと） */
export function TimeScale({ rules }: { rules: RoomRules }) {
  const c = useColors();
  const span = rules.close - rules.open;
  const marks: number[] = [];
  for (let t = Math.ceil(rules.open / 180) * 180; t <= rules.close; t += 180) marks.push(t);
  return (
    <View style={styles.scale} accessible={false} importantForAccessibility="no-hide-descendants">
      {marks.map((t) => (
        <Text key={t} style={[styles.scaleText, { color: c.textSecondary, left: `${((t - rules.open) / span) * 100}%` }]}>
          {String(t / 60)}
        </Text>
      ))}
    </View>
  );
}

/**
 * 1 日の時間の帯: 予約の入っている時間を塗る（自分の予約は差し色、ほかの人は灰）。今日は過ぎた時間を薄くし、いまの時刻に線を引く。
 * draft を渡すと、入力中の時間を枠で囲む（重なっていれば赤い枠）
 */
export function Timeline({
  reservations,
  rules,
  now,
  tall,
  draft,
}: {
  reservations: readonly Reservation[];
  rules: RoomRules;
  /** 今日ならいまの時刻（分）。ほかの日は null */
  now: number | null;
  /** 会議室の画面の、大きい帯 */
  tall?: boolean;
  draft?: { start: number; end: number; clash: boolean } | null;
}) {
  const c = useColors();
  const span = rules.close - rules.open;
  const pos = (t: number) => `${(Math.min(Math.max(t, rules.open), rules.close) - rules.open) / span * 100}%` as const;
  const width = (a: number, b: number) => `${(Math.min(b, rules.close) - Math.max(a, rules.open)) / span * 100}%` as const;
  return (
    <View style={[styles.track, tall && styles.trackTall, { backgroundColor: c.chip }]} accessible={false} importantForAccessibility="no-hide-descendants">
      {reservations.map((r) => (
        <View
          key={r.id}
          style={[
            styles.block,
            styles.reserved,
            { left: pos(r.start), width: width(r.start, r.end), backgroundColor: r.mine ? c.accent : c.textSecondary, borderColor: c.chip, opacity: r.mine ? 0.9 : 0.45 },
          ]}
        />
      ))}
      {/* 過ぎた時間は、予約ごと地の色に寄せて薄くする */}
      {now !== null && now > rules.open ? <View style={[styles.past, { width: width(rules.open, now), backgroundColor: c.card }]} /> : null}
      {draft ? (
        <View style={[styles.block, styles.draft, { left: pos(draft.start), width: width(draft.start, draft.end), borderColor: draft.clash ? c.danger : c.accent }]} />
      ) : null}
      {now !== null && now >= rules.open && now <= rules.close ? <View style={[styles.nowLine, { left: pos(now), backgroundColor: c.danger }]} /> : null}
    </View>
  );
}

/**
 * 時間割の画面（縦に流れる Screen を使わない画面）の地を、見出しの下から始める。
 * 見出しが透けて、画面が見出しの下まで広がっているときは、その分を上にあける（広がっていなければ、あけない）
 */
export function useBelowHeader() {
  const header = useHeaderHeight();
  const [top, setTop] = useState<number | null>(null);
  return {
    onLayout: (e: LayoutChangeEvent) => {
      const view = e.currentTarget;
      if (typeof view !== 'number') view.measureInWindow((_x: number, y: number) => setTop(y));
    },
    paddingTop: top === null ? header : Math.max(0, header - top),
  };
}

const styles = StyleSheet.create({
  dayBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrowBox: { paddingHorizontal: 16, paddingVertical: 4 },
  arrow: { fontSize: 30, fontWeight: '300' },
  dayCenter: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dayTitleBox: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dayTitle: { fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  todayChip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  todayText: { fontSize: 14, fontWeight: '600' },
  calendar: { paddingBottom: 8 },
  signIn: { paddingHorizontal: 16, paddingVertical: 40, gap: 12 },
  signInTitle: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  signInText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  scale: { height: 16, marginHorizontal: 16 },
  scaleText: { position: 'absolute', fontSize: 11, fontVariant: ['tabular-nums'], transform: [{ translateX: -4 }] },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  trackTall: { height: 28, borderRadius: 8 },
  past: { position: 'absolute', left: 0, top: 0, bottom: 0, opacity: 0.6 },
  block: { position: 'absolute', top: 0, bottom: 0 },
  // 続けての予約の境目に、地の色の細い線を入れる
  reserved: { borderLeftWidth: 1, borderRightWidth: 1 },
  draft: { borderWidth: 2, borderRadius: 4, backgroundColor: 'transparent' },
  nowLine: { position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1 },
});
