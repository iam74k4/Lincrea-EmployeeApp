// 予約の入力（新規・変更）: 拠点・会議室・日付・時間・件名・種別・詳細。
// 会議室と日付を選ぶと、その会議室のその日の時間の帯を出し、時間を選ぶと、重なるかを帯と札ですぐに出す。重なっていれば予約しない。
// 会議室の選択肢は、予約できる会議室だけ（見るだけの会議室は出さない。Web 版と同じ）。時間を選んであれば、会議室ごとに「予約可能」「重複あり」を出す。
import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Badge, Button, Empty, Field, Row, Screen, Section, TextArea } from '../../components/ui/kit';
import { DateField, SelectField, TimeRange } from '../../components/ui/pickers';
import { useServerData, type LoadFailure } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { addDays, dateLabel } from '../../core/calendar';
import type { Reservation, ReservationDraft, Room } from '../../models/rooms';
import { conflictsOf, draftOf, draftProblem, firstRoomDay, hm, isBookable, isPast, isRoomDay, minutesOf, nowOn, rangeText, roomDayFrom, sameDraft } from '../../rooms/roomRules';
import { todayString } from '../../core/clock';
import { createReservation, loadReservation, loadSiteDay, updateReservation, type RoomsBase } from '../../rooms/roomsSource';
import { rememberTitle } from '../../rooms/recentTitles';
import { useSignedInSession } from '../../session/SessionContext';
import { lastSiteId, RoomsLoaded, RoomsNote, TimeScale, Timeline, useRoomsBase } from './roomParts';

const TITLE = '会議室予約';
const INPUT_ERROR = '入力項目エラー';

/** 新規予約（会議室・日・時刻・件名・種別は、開いた所から入れておける。時刻は分の数の文字） */
export function NewReservationScreen({
  roomId,
  date,
  start,
  end,
  title,
  kindId,
}: {
  roomId?: string;
  date?: string;
  start?: string;
  end?: string;
  title?: string;
  kindId?: string;
}) {
  const base = useRoomsBase();
  return (
    <Frame base={base}>
      {(b) => {
        // 見るだけの会議室は入れておかない（選択肢にも出さない）
        const room = b.rooms.find((r) => r.id === roomId && isBookable(r));
        const today = todayString();
        const time = (t?: string) => (t !== undefined && /^\d+$/.test(t) ? Number(t) : null);
        const initial: ReservationDraft = {
          roomId: room?.id ?? '',
          // 日の指定がなければ今日（予約できる時間を過ぎていれば次の会議室の日）。会議室の日でなければ（土日・祝日 など）、次の会議室の日
          date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today ? roomDayFrom(date, b.rules) : firstRoomDay(today, b.rules, new Date()),
          start: time(start),
          end: time(end),
          title: title ?? '',
          detail: '',
          // 種別は、その会議室で選べるものだけ（なければ会議室の最初の種別）
          kindId: room?.kinds.find((k) => k.id === kindId)?.id ?? room?.kinds[0]?.id ?? '',
        };
        return <ReservationForm base={b} initial={initial} />;
      }}
    </Frame>
  );
}

/**
 * 予約の変更（変えられる予約で、まだ終わっていないものだけ）。会議室・時刻・件名・種別は、開いた所（時間割の上で変えていた途中）から
 * 入れておける（時刻は分の数の文字。会議室は、予約できて、同じ拠点のものだけ）
 */
export function EditReservationScreen({
  id,
  roomId,
  start,
  end,
  title,
  kindId,
}: {
  id: string;
  roomId?: string;
  start?: string;
  end?: string;
  title?: string;
  kindId?: string;
}) {
  const session = useSignedInSession();
  const base = useRoomsBase();
  const one = useServerData(async (signal) => ({ r: await loadReservation(session, id, { signal }) }), [session, id]);
  const both = base.data && one.data ? { ...base.data, found: one.data.r } : null;
  return (
    <Frame base={{ ...base, data: both, loading: base.loading || one.loading, failure: base.failure ?? one.failure }}>
      {(b) =>
        b.found && b.found.editable && !isPast(b.found, todayString(), new Date()) ? (
          <ReservationForm base={b} initial={carried(b.found, b.rooms, { roomId, start, end, title, kindId })} editing={b.found} />
        ) : (
          <Screen>
            <Empty text="変更できる予約が見つかりませんでした。" />
          </Screen>
        )
      }
    </Frame>
  );
}

/** 変える予約に、開いた所で変えていた会議室・時刻・件名・種別を入れる（読めない値・選べない会議室や種別は、予約のまま） */
function carried(r: Reservation, rooms: readonly Room[], at: { roomId?: string; start?: string; end?: string; title?: string; kindId?: string }): ReservationDraft {
  const draft = draftOf(r);
  const time = (t?: string) => (t !== undefined && /^\d+$/.test(t) ? Number(t) : null);
  const now = rooms.find((x) => x.id === r.roomId);
  const room = rooms.find((x) => x.id === at.roomId && x.siteId === now?.siteId && isBookable(x)) ?? now;
  const start = time(at.start);
  const end = time(at.end);
  const kindId = room?.kinds.find((k) => k.id === at.kindId)?.id ?? (room?.kinds.some((k) => k.id === draft.kindId) ? draft.kindId : (room?.kinds[0]?.id ?? draft.kindId));
  return {
    ...draft,
    roomId: room?.id ?? draft.roomId,
    ...(start !== null && end !== null && end > start ? { start, end } : null),
    title: at.title ?? draft.title,
    kindId,
  };
}

/** 読み込み中・読めなかったときは、画面の地の上に出す */
function Frame<T>({
  base,
  children,
}: {
  base: { data: T | null; failure: LoadFailure | null; loading: boolean; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  if (base.data) return <>{children(base.data)}</>;
  return (
    <Screen>
      <RoomsLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => null}
      </RoomsLoaded>
    </Screen>
  );
}

function ReservationForm({ base, initial, editing }: { base: RoomsBase; initial: ReservationDraft; editing?: Reservation }) {
  const session = useSignedInSession();
  const { sites, rooms, rules } = base;
  const today = todayString();
  const [draft, setDraft] = useState(initial);
  const [siteId, setSiteId] = useState(() => rooms.find((r) => r.id === initial.roomId)?.siteId ?? lastSiteId(sites));
  // 変更は、予約のままでなければ確かめる（時間割の上で変えた途中の値を入れて開いたときも）
  const { leave } = useUnsavedGuard(!sameDraft(draft, editing ? draftOf(editing) : initial));
  const { busy, run, guard } = useWrite();
  const set = (patch: Partial<ReservationDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const room: Room | undefined = rooms.find((r) => r.id === draft.roomId);
  // 予約できる会議室だけ（見るだけの会議室は、Web 版と同じく出さない）
  const siteRooms = useMemo(() => rooms.filter((r) => r.siteId === siteId && isBookable(r)), [rooms, siteId]);

  // 重なりを見るための、その拠点のその日の予約（会議室の選択肢に、会議室ごとの空きも出す）
  const day = useServerData(async (signal) => (siteId && draft.date ? loadSiteDay(session, siteId, draft.date, { signal }) : []), [session, siteId, draft.date]);
  const span = draft.start !== null && draft.end !== null && draft.end > draft.start ? { start: draft.start, end: draft.end } : null;
  const clashesIn = (roomId: string) => (span && day.data ? conflictsOf({ ...span, roomId, date: draft.date }, day.data, editing?.id) : []);
  const clashes = clashesIn(draft.roomId);
  const clashText = clashes.map((r) => `${rangeText(r.start, r.end)} ${r.title}（${r.organizer.name}）`).join('\n');
  // 帯には、変える前の予約は出さない（入力中の枠と重なって見えるので）
  const others = (day.data ?? []).filter((r) => r.roomId === draft.roomId && r.id !== editing?.id);
  const verdict = clashes.length > 0 ? '重複あり' : '予約可能';

  // 開始の時刻を空から選ぶときは、今日ならいまの時刻（刻みに切り上げ）、ほかの日は 10:00 から
  const nowMin = nowOn(draft.date, today, new Date());
  const startAt = nowMin !== null ? Math.max(rules.open, Math.ceil(nowMin / rules.step) * rules.step) : Math.max(rules.open, 10 * 60);

  const save = async () => {
    const problem = draftProblem(draft, rules, today, new Date(), { room, editing });
    if (problem) return notify(INPUT_ERROR, problem);
    if (editing && sameDraft(draft, draftOf(editing))) return notify(TITLE, '予約内容が変更されていません。');
    if (clashes.length > 0) return notify(INPUT_ERROR, `指定の時間には既に予約があります。\n${clashText}`);
    const site = sites.find((s) => s.id === room?.siteId);
    const what = [`${site?.name ?? ''} ${room?.name ?? ''}`, `${dateLabel(draft.date)} ${rangeText(draft.start!, draft.end!)}`, draft.title.trim()].join('\n');
    if (!(await confirm(TITLE, `${editing ? '以下の内容に変更しますか？' : '以下の内容で予約しますか？'}\n\n${what}`, editing ? '変更する' : '予約する'))) return;
    const ok = await run(TITLE, async () => {
      if (editing) await updateReservation(session, editing.id, draft);
      else await createReservation(session, draft);
    });
    if (ok) {
      if (!editing) void rememberTitle(session.username, draft.title);
      await notify(TITLE, editing ? '予約を変更しました。' : '予約しました。');
      leave();
    } else {
      // 断られた（ほかの人が先に予約した など）: その日の予約を読み直し、帯と札に出す
      day.reload();
    }
  };

  return (
    <Screen footer={<Button title={editing ? '変更する' : '予約する'} onPress={guard(save)} busy={busy} />}>
      <RoomsNote />
      <Section title="場所">
        <SelectField
          first
          label="拠点"
          value={siteId}
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
          onChange={(id) => {
            if (id === siteId) return;
            setSiteId(id);
            set({ roomId: '', kindId: '' });
          }}
        />
        <SelectField
          label="会議室"
          value={draft.roomId}
          options={siteRooms.map((r) => ({
            value: r.id,
            label: r.name,
            // 時間を選んであれば、会議室ごとの空き（その日の予約を読めたときだけ）
            detail: [r.description, span && day.data ? (clashesIn(r.id).length > 0 ? '重複あり' : '予約可能') : null].filter(Boolean).join('・') || undefined,
          }))}
          onChange={(roomId) => {
            const next = rooms.find((r) => r.id === roomId);
            const kindId = next?.kinds.some((k) => k.id === draft.kindId) ? draft.kindId : (next?.kinds[0]?.id ?? '');
            set({ roomId, kindId });
          }}
        />
      </Section>
      <Section title="日時">
        <DateField
          first
          label="日付"
          value={draft.date}
          onChange={(date) => set({ date })}
          min={today}
          max={addDays(today, rules.maxDays)}
          isClosed={(d) => !isRoomDay(d, rules)}
        />
        <TimeRange
          label="時間"
          from={{
            label: '開始',
            value: draft.start === null ? '' : hm(draft.start),
            step: rules.step,
            startAt,
            onChange: (t) => {
              const start = minutesOf(t);
              // 長さを保って終わりをずらす（終わりがまだなければ 1 時間）。予約できる時間の終わりを越えるなら、そこまで
              const length = draft.start !== null && draft.end !== null && draft.end > draft.start ? draft.end - draft.start : 60;
              const end = start === null ? draft.end : Math.min(start + length, rules.close);
              set({ start, end });
            },
          }}
          to={{
            label: '終了',
            value: draft.end === null ? '' : hm(draft.end),
            step: rules.step,
            startAt: (draft.start ?? startAt) + 60,
            onChange: (t) => set({ end: minutesOf(t) }),
          }}
        />
      </Section>
      {room && draft.date ? (
        <Section title="空き状況" footer={clashes.length > 0 ? `重複している予約:\n${clashText}` : undefined}>
          {day.data ? (
            <>
              <View style={styles.timeline}>
                <TimeScale rules={rules} />
                <View style={styles.track}>
                  <Timeline tall reservations={others} rules={rules} now={nowMin} draft={span ? { ...span, clash: clashes.length > 0 } : null} />
                </View>
              </View>
              {span ? (
                <Row
                  label={rangeText(span.start, span.end)}
                  spoken={`${rangeText(span.start, span.end)}、${verdict}`}
                  trailing={<Badge text={verdict} tone={clashes.length > 0 ? 'stop' : 'ok'} />}
                />
              ) : null}
            </>
          ) : day.failure ? (
            // 読めなかった: 帯を全部空きに見せない
            <Row label="予約状況を取得できませんでした" detail={`${day.failure.message}\n選択すると再読み込みします。`} onPress={day.reload} />
          ) : (
            <Row label="予約状況を確認しています…" />
          )}
        </Section>
      ) : null}
      <Section title="内容">
        <Field first label="件名" value={draft.title} onChangeText={(title) => set({ title })} maxLength={100} />
        <SelectField
          label="種別"
          value={draft.kindId}
          options={(room?.kinds ?? []).map((k) => ({ value: k.id, label: k.name }))}
          onChange={(kindId) => set({ kindId })}
          disabled={!room}
          placeholder={room ? '選択' : '会議室を選択してください'}
        />
      </Section>
      <Section title="詳細">
        <TextArea label="詳細" value={draft.detail} onChangeText={(detail) => set({ detail })} placeholder="任意" maxLength={1000} />
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  timeline: { paddingTop: 12, paddingBottom: 14, gap: 4 },
  track: { marginHorizontal: 16 },
});
