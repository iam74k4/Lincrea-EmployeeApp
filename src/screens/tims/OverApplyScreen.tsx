// まとめて残業申請（勤務表の「残業一括申請」で選んだ、要申請の日）。日ごとの時刻と、全部の日で同じ理由・備考・承認者で、1 日ずつ残業申請を出す。
// 時刻は勤務表の記録から入れておき（出勤から退勤まで。overtimeSpan。記録がそろわない日は空）、直せる。出す処理と確かめは、1 件ずつの残業申請と同じ（src/apply/applySource.ts の submitOverApplies）。
import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';

import { loadKinds, submitOverApplies, type OverDay } from '../../apply/applySource';
import { overtimeSpan } from '../../apply/applyRules';
import { loadMonth } from '../../attendance/timsSource';
import { loadTimsMe } from '../../employee/employeeSource';
import { hhmm, minutesOf } from '../../attendance/timsRules';
import { Button, Empty, Loaded, Row, Screen, Section, TextArea } from '../../components/ui/kit';
import { TimeRange } from '../../components/ui/pickers';
import { useOpenedDay, useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { notify, useWrite } from '../../components/ui/useWrite';
import { assignmentOn } from '../../employee/assignment';
import type { TimsPerson } from '../../models/attendance';
import type { Approver } from '../../models/employee';
import { useSignedInSession } from '../../session/SessionContext';
import { ApproverSheet } from './ApproverSheet';
import { sendBulk, shortDate } from './bulkApply';
const timeText = (m: number | null) => (m === null ? '' : hhmm(m));

/** 画面で入れている 1 日分（時刻は、入れていなければ null） */
type DayInput = { date: string; tmFrom: number | null; tmTo: number | null };

/** dates は同じ月の日（勤務表で選んだ日）。読み直して、まだ申請が要る日だけを出す */
export function OverApplyScreen({ dates }: { dates: string[] }) {
  const session = useSignedInSession();
  // 開いた日で読む（入力の途中で日付が変わっても、読み直して入力を消さない）
  const today = useOpenedDay();
  const month = dates[0]?.slice(0, 7) ?? today.slice(0, 7);
  const state = useServerData(
    async (signal) => {
      const me = await loadTimsMe(session, today, { signal });
      const viewer = { empNo: me.empNo, empClass: assignmentOn(me, today).empClass };
      const [kinds, data] = await Promise.all([loadKinds(session, 'frmApply_zangyo', { signal }), loadMonth(session, me.empNo, month, today, viewer, { signal })]);
      const days: DayInput[] = data.days
        .filter((d) => dates.includes(d.date) && d.overApplyMissing && d.record)
        .map((d) => ({ date: d.date, tmFrom: null, tmTo: null, ...overtimeSpan(d.record!) }));
      return { me, kind: kinds[0] ?? '残業', days };
    },
    [session, today, month, dates.join(',')],
  );
  if (state.data && state.data.days.length > 0) return <OverApplyForm me={state.data.me} kind={state.data.kind} initial={state.data.days} />;
  return (
    <Screen>
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {() => <Empty text="申請が必要な残業はありません。" />}
      </Loaded>
    </Screen>
  );
}

function OverApplyForm({ me, kind, initial }: { me: TimsPerson; kind: string; initial: DayInput[] }) {
  const session = useSignedInSession();
  const { busy, run } = useWrite();
  const [days, setDays] = useState(initial);
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [sheet, setSheet] = useState(false);
  const { leave } = useUnsavedGuard(reason !== '' || remarks !== '' || JSON.stringify(days) !== JSON.stringify(initial));
  const setDay = (date: string, patch: Partial<DayInput>) => setDays((xs) => xs.map((x) => (x.date === date ? { ...x, ...patch } : x)));
  const n = days.length;

  const next = async () => {
    const empty = days.find((d) => d.tmFrom === null || d.tmTo === null);
    if (empty) return notify('入力項目エラー', `${shortDate(empty.date)}の時刻を入力してください`);
    // 0:00 は、1 件ずつの申請と同じく入れていない扱いになる（submitApply の確かめ）。残業が 0:00 から始まる日はない（出退勤は 0:00〜24:00 の中）
    const bad = days.find((d) => !d.tmFrom || d.tmFrom! >= d.tmTo!);
    if (bad) return notify('入力項目エラー', `${shortDate(bad.date)}の時刻が不正です`);
    if (!reason.trim()) return notify('入力項目エラー', '理由を入力してください');
    // 承認者のシートを閉じたあと、理由の欄のキーボードが開き直さないように
    Keyboard.dismiss();
    setSheet(true);
  };

  const submit = useCallback(
    async (first: Approver, second: Approver | null) => {
      const list: OverDay[] = days.map((d) => ({ date: d.date, tmFrom: d.tmFrom!, tmTo: d.tmTo! }));
      const done = await sendBulk(
        run,
        '残業一括申請',
        list.map((d) => d.date),
        (results) => submitOverApplies(session, me, kind, list, { reason, remarks }, first, second, results),
        () => setSheet(false),
      );
      // 1 日でも出せたら勤務表へ戻る（出せなかった日は、勤務表に「要申請」が残る）。全部だめなら、直せるようにこの画面に残る
      if (done) leave();
    },
    [run, session, me, kind, days, reason, remarks, leave],
  );

  return (
    <Screen footer={<Button title={`申請へ進む（${n}件）`} onPress={() => void next()} busy={busy} />}>
      <Section>
        <Row first label="申請者" value={me.name} />
      </Section>
      <Section title="残業時間" footer="勤務実績から算出した時刻です。必要に応じて修正してください（算出できない日付は空欄）。">
        {/* 空の欄は、開始（勤務の始まり）を 9:00 から、終了を 18:30 から回し始める */}
        {days.map((d, i) => (
          <TimeRange
            key={d.date}
            first={i === 0}
            label={shortDate(d.date)}
            from={{ label: `${shortDate(d.date)} 開始`, value: timeText(d.tmFrom), onChange: (t) => setDay(d.date, { tmFrom: t ? minutesOf(t) : null }), startAt: 9 * 60 }}
            to={{ label: `${shortDate(d.date)} 終了`, value: timeText(d.tmTo), onChange: (t) => setDay(d.date, { tmTo: t ? minutesOf(t) : null }), startAt: 18 * 60 + 30 }}
          />
        ))}
      </Section>
      <Section title="理由（必須）">
        <TextArea label="理由" value={reason} onChangeText={setReason} placeholder="入力" />
      </Section>
      <Section title="備考" footer={`理由・備考・承認者はすべての申請で共通です。承認依頼のメールは申請ごとに送信されます（${n}通）。`}>
        <TextArea label="備考" value={remarks} onChangeText={setRemarks} placeholder="任意" />
      </Section>
      <ApproverSheet visible={sheet} applicant={me} viewer={me} date={days[0].date} forMonth={false} busy={busy} onSubmit={submit} onClose={() => setSheet(false)} />
    </Screen>
  );
}
