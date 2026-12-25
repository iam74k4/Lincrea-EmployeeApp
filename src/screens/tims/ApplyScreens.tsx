// 勤怠の申請の画面: 入口（勤怠のタブの「申請」。自分の申請の一覧）・新規申請・申請の詳細（承認・却下・取消）。
// 新規申請は、勤務表（右上の＋・行の右スワイプ）と日の画面から始める（src/screens/tims/NewApplySheet.tsx）。休暇の残りは、申請の画面の日付の下に出す。
// 確かめの文と書く値は今のページ（frmApply・frmApply_*）と同じ（src/apply/applySource.ts）。
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';

import { approveApply, balanceKindsOf, cancelApply, loadApply, loadBalances, loadCompGrant, loadKinds, loadMyApplies, loadWorkType, rejectApply, submitApplies, submitApply } from '../../apply/applySource';
import { draftProblem, fieldsOf, formLabel, hm, overtimeSpan, statusRows, type ApplyDraft, type ApplyForm } from '../../apply/applyRules';
import { loadDayRecord } from '../../attendance/timsSource';
import { loadTimsMe } from '../../employee/employeeSource';
import { hhmm, leaveAmount, minutesOf } from '../../attendance/timsRules';
import { Badge, Button, Empty, Loaded, Note, Row, Screen, Section, Segmented, TextArea } from '../../components/ui/kit';
import { DateField, MultiDateField, nowMinutes, SelectField, TimeRange } from '../../components/ui/pickers';
import { dateLabel } from '../../core/calendar';
import { useOpenedDay, useReloadOnFocus, useServerData, useWithSession } from '../../components/ui/useServerData';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import type { LeaveBalance, TimsPerson } from '../../models/attendance';
import type { Approver } from '../../models/employee';
import { useSignedInSession } from '../../session/SessionContext';
import { ApplyList, statusTone } from './ApplyList';
import { ApproverSheet } from './ApproverSheet';
import { sendBulk, shortDate } from './bulkApply';
import { doneWithMail, MAIL_NOT_SENT_TO_APPROVER } from './mailNote';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';

const timeText = (m: number) => (m ? hhmm(m) : '');

/** 有給（日単位）の日の選び方: 続いた日（開始日〜終了日で 1 件）・飛び飛びの日（選んだ日ごとに 1 件） */
const DAY_MODES = [
  { key: 'range', label: '期間指定' },
  { key: 'days', label: '日付指定' },
] as const;
type DayMode = (typeof DAY_MODES)[number]['key'];

// ---------------------------------------------------------------- 入口

const FILTERS = [
  { key: 'open', label: '申請中' },
  { key: 'done', label: '承認済' },
  { key: 'all', label: 'すべて' },
] as const;

type Filter = (typeof FILTERS)[number]['key'];

export function ApplyHomeScreen() {
  const session = useSignedInSession();
  const today = todayString();
  const [filter, setFilter] = useState<Filter>('open');
  const state = useServerData(
    async (signal) => {
      const me = await loadTimsMe(session, today, { signal });
      // 却下は「すべて」にだけ出す（出し直しは別の番号の申請になるので、「申請中」に入れると古い却下が残り続ける）
      const statuses = filter === 'open' ? ['申請中'] : filter === 'done' ? ['承認済'] : [];
      return loadMyApplies(session, me.empNo, statuses, { signal });
    },
    [session, today, filter],
  );
  useReloadOnFocus(state.reloadIfStale);
  // 自分の申請は 300 件まで並ぶので、見えている行だけを描く一覧にする（絞り込みは一覧の上）
  return (
    <ApplyList
      items={state.data ?? []}
      mine
      refreshing={state.refreshing}
      onRefresh={state.refresh}
      header={
        <>
          <Section>
            <Segmented items={FILTERS} value={filter} onChange={setFilter} />
          </Section>
          <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
            {(items) => (items.length === 0 ? <Empty text="申請はありません" /> : null)}
          </Loaded>
        </>
      }
    />
  );
}

// ---------------------------------------------------------------- 新規申請

export function NewApplyScreen({ form, date }: { form: ApplyForm; date?: string }) {
  const session = useSignedInSession();
  // 開いた日で読む（入力の途中で日付が変わっても、読み直して入力を消さない）
  const today = useOpenedDay();
  const state = useServerData(
    async (signal) => {
      const [me, kinds] = await Promise.all([loadTimsMe(session, today, { signal }), loadKinds(session, form, { signal })]);
      return { me, kinds };
    },
    [session, today, form],
  );
  if (state.data) return <NewApplyForm me={state.data.me} kinds={state.data.kinds} form={form} date={date ?? ''} />;
  return (
    <Screen>
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {() => null}
      </Loaded>
    </Screen>
  );
}

function NewApplyForm({ me, kinds, form, date }: { me: TimsPerson; kinds: string[]; form: ApplyForm; date: string }) {
  const session = useSignedInSession();
  const withSession = useWithSession();
  const { busy, run, get } = useWrite();
  const [initial] = useState<ApplyDraft>({ form, kind: kinds[0] ?? '', from: date, to: date, transferDate: '', tmFrom: 0, tmTo: 0, reason: '', remarks: '' });
  const [d, setD] = useState<ApplyDraft>(initial);
  // 飛び飛びの日（有給の日単位だけ）。選んだ日ごとに 1 件の申請を出す（submitApplies）
  const [mode, setMode] = useState<DayMode>('range');
  const [days, setDays] = useState<string[]>([]);
  // 残業申請で、勤務実績から自動で入れた時刻（下の useEffect）。時刻を自分で直していなければ、日付を変えたときに空にして入れ直す
  const [auto, setAuto] = useState<{ tmFrom: number; tmTo: number } | null>(null);
  const autoTimes = auto !== null && d.tmFrom === auto.tmFrom && d.tmTo === auto.tmTo;
  // 自動で入れた時刻だけなら、入力していない扱い（日の画面から開いて、何もせずに戻るとき）
  const { leave } = useUnsavedGuard(JSON.stringify(autoTimes ? { ...d, tmFrom: 0, tmTo: 0 } : d) !== JSON.stringify(initial) || days.length > 0);
  // 日付ごとの勤務体系（選んだ日のものだけを出す）
  const [types, setTypes] = useState<Record<string, string>>({});
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [comp, setComp] = useState<{ grantDays: number; numUse: number; remaining: number } | null>(null);
  const [sheet, setSheet] = useState(false);
  const f = fieldsOf(form, d.kind);
  const multi = form === 'frmApply_yukyu' && f.to && mode === 'days';
  const set = (patch: Partial<ApplyDraft>) => setD((x) => ({ ...x, ...patch }));
  const today = todayString();

  // 横で読むもの（勤務体系・残り）も withSession で包む（ログインが切れていたら入り直して読む）。
  // 日付を変えたり画面を閉じたりしたら、前の読み込みは止める。読めなかったときは出さない
  // 日付を選んだら勤務体系を出す（ページの dt_from_onChange）
  useEffect(() => {
    if (!d.from) return;
    const controller = new AbortController();
    withSession(() => loadWorkType(session, me, d.from, false, { signal: controller.signal })).then(
      (t) => !controller.signal.aborted && setTypes((x) => ({ ...x, [d.from]: t })),
      () => {},
    );
    return () => controller.abort();
  }, [withSession, session, me, d.from]);
  useEffect(() => {
    if (!f.transfer || !d.transferDate) return;
    const controller = new AbortController();
    // 休日出勤日は、承認済の振休を考えない勤務体系（ページの getWorkTP(…, true)）
    withSession(() => loadWorkType(session, me, d.transferDate, true, { signal: controller.signal })).then(
      (t) => !controller.signal.aborted && setTypes((x) => ({ ...x, [`t${d.transferDate}`]: t })),
      () => {},
    );
    return () => controller.abort();
  }, [withSession, session, me, d.transferDate, f.transfer]);
  // 残業申請は、日付を選んだら、その日の勤務実績から時刻（出勤〜退勤）を入れておく（残業一括申請と同じ。overtimeSpan。記録がそろわない日は空）
  useEffect(() => {
    if (form !== 'frmApply_zangyo' || !d.from) return;
    const controller = new AbortController();
    withSession(() => loadDayRecord(session, me.empNo, d.from, { signal: controller.signal })).then(
      (record) => {
        if (controller.signal.aborted) return;
        const span = record ? overtimeSpan(record) : null;
        // 時刻が空のときだけ入れる（自動で入れた時刻は、日付を変えたときに空にしてある。自分で入れた時刻は変えない）
        setD((x) => (x.tmFrom === 0 && x.tmTo === 0 ? { ...x, tmFrom: span?.tmFrom ?? 0, tmTo: span?.tmTo ?? 0 } : x));
        setAuto(span);
      },
      // 読めなければ空のまま（前の日付の時刻を残さない）
      () => {},
    );
    return () => controller.abort();
  }, [withSession, session, me, form, d.from]);
  const workType = d.from && !multi ? (types[d.from] ?? '') : '';
  const transferType = f.transfer && d.transferDate ? (types[`t${d.transferDate}`] ?? '') : '';
  // 残り（有給・特別休暇は日付の日で、代休は休日出勤日に付いた代休）
  const kinds4 = balanceKindsOf(form);
  const base = (multi ? days[0] : d.from) || today;
  useEffect(() => {
    if (kinds4.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    withSession(() => loadBalances(session, me, kinds4, base, { signal })).then(
      (b) => !signal.aborted && setBalances(b),
      () => !signal.aborted && setBalances(null),
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kinds4 は form で決まる
  }, [withSession, session, me, form, base]);
  useEffect(() => {
    if (form !== 'frmApply_daikyu') return;
    const controller = new AbortController();
    withSession(() => loadCompGrant(session, me.empNo, d.from || today, { signal: controller.signal })).then(
      (x) => !controller.signal.aborted && setComp(x),
      () => !controller.signal.aborted && setComp(null),
    );
    return () => controller.abort();
  }, [withSession, session, me, form, d.from, today]);

  const submit = useCallback(
    async (first: Approver, second: Approver | null) => {
      if (multi) {
        // 1 日を 1 件の申請にして、日の順に出す（理由・備考・承認者は全部の日で同じ）
        const drafts = days.map((day): ApplyDraft => ({ ...d, from: day, to: day }));
        const done = await sendBulk(run, formLabel(form), days, (results) => submitApplies(session, me, drafts, first, second, results), () => setSheet(false));
        // 1 日でも出せたら申請の一覧へ戻る。全部だめなら、直せるようにこの画面に残る
        if (done) leave();
        return;
      }
      const sent = await get(formLabel(form), () => submitApply(session, me, d, first, second));
      if (!sent) return;
      setSheet(false);
      await notify('申請しました', sent.mailed ? '承認までお待ちください' : MAIL_NOT_SENT_TO_APPROVER);
      leave();
    },
    [run, get, form, session, me, d, leave, multi, days],
  );

  // 日の欄の名前。終わりの日がある申請は「開始日」「終了日」と対にする（時刻の「開始」「終了」と同じ言い方）
  const dayLabel = form === 'frmApply_hurikyu' ? '振替休日' : (f.kindChoice && form !== 'frmApply_chikokuSotai') || form === 'frmApply_daikyu' ? '休暇取得日' : '日付';
  const tmLabels = form === 'frmApply_chikokuSotai' ? [d.kind === '早退' ? '退勤' : '出勤'] : form === 'frmApply_zangyo' || form === 'frmApply_kyuzitu' ? ['開始', '終了'] : ['休暇 開始', '休暇 終了'];

  return (
    <Screen
      footer={
        <Button
          title={multi && days.length > 0 ? `次へ（${days.length}件）` : '次へ'}
          onPress={() => {
            // 入力だけで分かる問題は、承認者を選ぶ前に知らせる（出す処理と同じ確かめ。draftProblem）
            if (multi && days.length === 0) return notify('入力項目エラー', '休暇取得日を選択してください');
            const problem = draftProblem(multi ? { ...d, from: days[0], to: days[0] } : d);
            if (problem) return notify('入力項目エラー', problem);
            // 承認者のシートを閉じたあと、理由の欄のキーボードが開き直さないように
            Keyboard.dismiss();
            setSheet(true);
          }}
          busy={busy}
        />
      }
    >
      {form === 'frmApply_daikyu' ? <Note text="代休を取ると、給与から控除されます。" /> : null}
      {/* 有給（日単位）は、続いた日を 1 件で出すか、飛び飛びの日を 1 日ずつ出すかを選ぶ */}
      {form === 'frmApply_yukyu' && f.to ? (
        <Section footer={mode === 'days' ? '選択した日付ごとに申請します。承認依頼のメールは申請ごとに送信されます。' : undefined}>
          <Segmented items={DAY_MODES} value={mode} onChange={setMode} />
        </Section>
      ) : null}
      {/* 見出しは画面の名前（formLabel）と同じなので出さない */}
      <Section footer={autoTimes ? '勤務実績の出勤〜退勤です。' : undefined}>
        <Row first label="申請者" value={me.name} />
        {f.kindChoice ? <SelectField label="種類" value={d.kind} options={kinds.map((k) => ({ value: k, label: k }))} onChange={(k) => set({ kind: k, tmFrom: 0, tmTo: 0, to: d.from })} /> : null}
        {f.transfer ? <DateField label="休日出勤日" value={d.transferDate} onChange={(t) => set({ transferDate: t })} /> : null}
        {multi ? (
          <>
            <MultiDateField label={dayLabel} values={days} onChange={setDays} />
            {days.map((day) => (
              <Row key={day} label={shortDate(day)} />
            ))}
          </>
        ) : null}
        {f.transfer && transferType ? <Row label="休日出勤日の勤務" value={transferType} /> : null}
        {multi ? null : (
          <DateField
            label={f.to ? '開始日' : dayLabel}
            value={d.from}
            onChange={(t) => {
              // 前の日付の実績から入れた時刻は空にする（新しい日付の実績を読んで入れ直す。読めなければ空のまま）
              set({ from: t, to: !d.to || d.to < t ? t : d.to, ...(autoTimes ? { tmFrom: 0, tmTo: 0 } : {}) });
              setAuto(null);
            }}
          />
        )}
        {f.to && !multi ? <DateField label="終了日" value={d.to} min={d.from || undefined} onChange={(t) => set({ to: t })} /> : null}
        {workType ? <Row label="勤務体系" value={workType} /> : null}
        {/* 時刻は、勤怠実績と同じ 1 行の形（時間 09:00 〜 18:00。遅刻早退は時刻 1 つ）。ダイヤルの題は「開始」「終了」など */}
        {f.tmFrom ? (
          <TimeRange
            label={f.tmTo ? '時間' : tmLabels[0]}
            from={{
              label: tmLabels[0],
              value: timeText(d.tmFrom),
              onChange: (t) => set({ tmFrom: minutesOf(t) }),
              // 早退の退勤は、いまの時刻から（いま帰る）。ほか（残業の開始は勤務の始まり）は、ふつうの始まりの 9:00 から（前の版のダイヤルと同じ）
              startAt: form === 'frmApply_chikokuSotai' && d.kind === '早退' ? nowMinutes() : 9 * 60,
            }}
            // 残業の終了は退勤なので、いまの時刻から（いま帰る）。ほかは開始の 1 時間後から
            to={f.tmTo ? { label: tmLabels[1], value: timeText(d.tmTo), onChange: (t) => set({ tmTo: minutesOf(t) }), startAt: form !== 'frmApply_zangyo' && d.tmFrom ? d.tmFrom + 60 : nowMinutes() } : undefined}
          />
        ) : null}
      </Section>
      {/* 残りは、日付を決めるときに見たいので、日付のすぐ下に出す */}
      {balances ? (
        <Section title={`残り（${dateLabel(base)} 時点）`}>
          {balances.map((b, i) => (
            <Row
              key={b.kind}
              first={i === 0}
              label={b.kind}
              value={leaveAmount(b.remainingDays, b.remainingMinutes)}
              detail={`付与 ${leaveAmount(b.grantDays, b.grantHours * 60)} ／ 使用 ${leaveAmount(b.useDays, b.useHours * 60)}`}
            />
          ))}
        </Section>
      ) : null}
      {comp ? (
        <Section title="代休">
          <Row first label="残り" value={`${comp.remaining}日`} detail={`付与 ${comp.grantDays}日 ／ 使用 ${comp.numUse}日`} />
        </Section>
      ) : null}

      <Section title="理由（必須）">
        <TextArea label="理由" value={d.reason} onChangeText={(t) => set({ reason: t })} placeholder="入力" />
      </Section>
      <Section title="備考">
        <TextArea label="備考" value={d.remarks} onChangeText={(t) => set({ remarks: t })} placeholder="任意" />
      </Section>

      <ApproverSheet visible={sheet} applicant={me} viewer={me} date={(multi ? days[0] : d.from) || today} forMonth={false} busy={busy} onSubmit={submit} onClose={() => setSheet(false)} />
    </Screen>
  );
}

// ---------------------------------------------------------------- 申請の詳細

export function ApplyDetailScreen({ applyNo }: { applyNo: number }) {
  const session = useSignedInSession();
  // 開いた日で読む（コメントを入れている途中で日付が変わっても、読み直して消さない）
  const today = useOpenedDay();
  const state = useServerData(
    async (signal) => {
      const me = await loadTimsMe(session, today, { signal });
      return { me, detail: await loadApply(session, applyNo, me, { signal }) };
    },
    [session, today, applyNo],
  );
  return (
    <Screen refreshing={state.refreshing} onRefresh={state.refresh}>
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {({ me, detail }) => (detail ? <ApplyDetail me={me} detail={detail} /> : <Empty text="この申請は表示できません。" />)}
      </Loaded>
    </Screen>
  );
}

function ApplyDetail({ me, detail }: { me: TimsPerson; detail: NonNullable<Awaited<ReturnType<typeof loadApply>>> }) {
  const session = useSignedInSession();
  const { busy, get, guard } = useWrite();
  const [comment, setComment] = useState('');
  const a = detail.apply;
  const { approve, reject, cancel } = detail.actions;
  // 理由が要る操作だけを書く（申請した本人には却下は出ない）
  const needReason = [reject ? '却下' : '', cancel ? '取消' : ''].filter(Boolean).join('・');
  const time = a.tmFrom || a.tmTo ? [a.tmFrom ? hm(a.tmFrom) : '', a.tmTo ? hm(a.tmTo) : ''].filter(Boolean).join('〜') : '';

  const act = async (kind: '承認' | '却下' | '取消') => {
    if ((kind === '却下' || kind === '取消') && !comment.trim()) {
      return notify('入力項目エラー', kind === '却下' ? '却下理由を記述してください' : '取消理由を入力してください');
    }
    const message = kind === '取消' ? '申請を取消します。よろしいですか？\n取り消した申請は元に戻せません' : `申請を${kind}します。よろしいですか？`;
    if (!(await confirm(`${a.kind}申請`, message, kind, kind !== '承認'))) return;
    const work = kind === '承認' ? approveApply : kind === '却下' ? rejectApply : cancelApply;
    const decided = await get(`${a.kind}申請`, () => work(session, a.applyNo, me, comment));
    if (!decided) return;
    const done = kind === '取消' ? '申請を取り消しました' : kind === '却下' ? '申請を却下しました' : '承認しました';
    await notify(`${a.kind}申請`, doneWithMail(done, decided.mailed));
    router.back();
  };

  return (
    <>
      <Section title={`${a.kind}申請`}>
        <Row first label="状態" trailing={<Badge text={a.status} tone={statusTone(a.status)} />} />
        <Row label="申請No" value={String(a.applyNo)} />
        <Row label="申請者" value={[a.empName, a.deptName].filter(Boolean).join('\n')} />
        <Row label="申請日時" value={`${dateLabel(a.applyDate)} ${a.applyTime}`} />
        {a.transferDate ? <Row label="休日出勤日" value={dateLabel(a.transferDate)} /> : null}
        <Row label={a.kind === '振休' ? '振替休日' : '日付'} value={a.to && a.to !== a.from ? `${dateLabel(a.from)}\n〜${dateLabel(a.to)}` : dateLabel(a.from)} />
        {time ? <Row label="時刻" value={time} /> : null}
        {a.workType ? <Row label="勤務体系" value={a.workType} /> : null}
        <Row label="理由" detail={a.reason} />
        {a.remarks ? <Row label="備考" detail={a.remarks} /> : null}
        {a.comment ? <Row label="コメント" detail={a.comment} /> : null}
      </Section>
      <Section title="承認の状況">
        {statusRows(a).map((s, i) => (
          <Row
            key={s.step}
            first={i === 0}
            label={s.step}
            detail={[s.approver, s.date ? dateLabel(s.date) : ''].filter(Boolean).join('  ')}
            trailing={s.state ? <Badge text={s.state} tone={statusTone(s.state === '承認' ? '承認済' : s.state)} /> : undefined}
          />
        ))}
      </Section>
      {approve || reject || cancel ? (
        <Section title="コメント" footer={needReason ? `${needReason}の場合は、理由を入力してください。` : undefined}>
          <TextArea label="コメント" value={comment} onChangeText={setComment} placeholder="入力" />
        </Section>
      ) : null}
      {approve || reject || cancel ? (
        <View style={styles.buttons}>
          {cancel ? <Button title="取消" kind="destructive" onPress={guard(() => act('取消'))} disabled={busy} /> : null}
          {reject ? <Button title="却下" kind="destructive" onPress={guard(() => act('却下'))} disabled={busy} /> : null}
          {approve ? <Button title="承認" onPress={guard(() => act('承認'))} busy={busy} /> : null}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end', marginTop: 8 },
});
