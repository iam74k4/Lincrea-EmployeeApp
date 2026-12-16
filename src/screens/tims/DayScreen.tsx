// 日の登録（ページの frmAttendanceDtl「勤怠実績登録」）: 出勤・退勤・休憩・休暇・工数（プロジェクトと作業内訳）・備考。
// 確かめの文と書く値は今のページと同じ（src/attendance/timsRules.ts の validateDay、timsSource.ts の saveDay）。
// 始まりと終わりの時刻は 1 行に並べ（勤務 09:00 〜 18:00）、上の ‹ › で前の日・次の日へ移れる。「別の日からコピー」はコピー元の日を選べる。
// 自分の日は、上に「申請」の欄を出す: その日にかかる申請（押すと詳細）と、その日を入れた新規申請（src/screens/tims/NewApplySheet.tsx）。
// 休暇の欄のシートには、その日の休暇の申請へ進む行も出す（休暇は申請した日にしか選べないので、行き止まりにしない）。
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { projectChoices, projectTerms } from '../../attendance/projectPicker';
import { workContentChoices } from '../../attendance/workContentPicker';
import { deleteDay, findProject, loadCopy, loadDay, loadUsedProjects, loadWorkContents, saveDay, searchProjects, type DayForm } from '../../attendance/timsSource';
import { loadTimsMe } from '../../employee/employeeSource';
import { draftWorkMinutes, EMPTY_LINE, fixedContentOf, hhmm, hm, minutesOf, packBreaks, validateDay, type DayDraft } from '../../attendance/timsRules';
import { formLabel, isApplyForm, LEAVE_APPLY_FORMS } from '../../apply/applyRules';
import { Badge, Button, Loaded, Note, Row, Screen, Section, TextArea } from '../../components/ui/kit';
import { Calendar, nowMinutes, SearchField, SelectField, Sheet, TimeField, TimeRange, type Found } from '../../components/ui/pickers';
import { type LoadFailure, useOpenedDay, useReloadOnFocus, useServerData, useWithSession } from '../../components/ui/useServerData';
import { SwipeGroup, SwipeToDelete, useSwipeGroup } from '../../components/ui/swipe';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { addDays, dateLabel } from '../../core/calendar';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import { assignmentOn } from '../../employee/assignment';
import type { ProjectLine, UsedProject, WorkApply } from '../../models/attendance';
import { Icon } from '../../platform/icons';
import { useSignedInSession } from '../../session/SessionContext';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { statusTone } from './ApplyList';
import { NewApplySheet, openNewApply } from './NewApplySheet';

const MAX_LINES = 6;

/** 選んだプロジェクト（番号と名前） */
type PickedProject = { no: string; name: string };

/** 工数・休憩の行の、この画面だけの番号（行を消したとき、下の行の入力や検索の欄が上の行にずれないように key に使う。サーバーには送らない） */
let lineSeq = 0;
const newLineId = () => ++lineSeq;

/** 分 ↔ 欄の 'HH:MM'（0 は空） */
const timeText = (m: number) => (m ? hhmm(m) : '');
/** 終わりの時刻を空から開いたときの始めの値（始まりがあればその 1 時間後、なければいまの時刻。前の版のダイヤルと同じ） */
const endStart = (from: number) => (from ? from + 60 : nowMinutes());

/** 申請の欄の行の説明: 何日かにわたる申請は期間、時刻のある申請は時刻 */
function applyDetail(a: WorkApply): string | undefined {
  const range = a.to && a.to !== a.from ? `${dateLabel(a.from).slice(5)}〜${dateLabel(a.to).slice(5)}` : '';
  const time = a.tmFrom && a.tmTo ? `${hhmm(a.tmFrom)}〜${hhmm(a.tmTo)}` : a.tmFrom ? hhmm(a.tmFrom) : '';
  return [range, time].filter(Boolean).join('  ') || undefined;
}

export function DayScreen({ date, empNo }: { date: string; empNo?: string }) {
  const session = useSignedInSession();
  // 開いた日で読む（入力の途中で日付が変わっても、読み直して入力を消さない）
  const today = useOpenedDay();
  const state = useServerData(
    async (signal) => {
      const me = await loadTimsMe(session, today, { signal });
      const viewer = { empNo: me.empNo, empClass: assignmentOn(me, today).empClass };
      const [form, contents] = await Promise.all([loadDay(session, empNo ?? me.empNo, date, today, viewer, { signal }), loadWorkContents(session, { signal })]);
      return { form, contents };
    },
    [session, date, empNo, today],
  );
  // 残業申請などから戻ったら読み直す（申請を出したら「残業申請」の行を消す）
  useReloadOnFocus(state.reloadIfStale);
  // 入力中か（DayEditor が知らせる）と、入力を始めたときの DayEditor の key
  const [editing, setEditing] = useState(false);
  const [heldKey, setHeldKey] = useState('');
  if (state.data) {
    const { form, contents } = state.data;
    // 読み直して記録・申請が変わったら、DayEditor を作り直して新しい初期値を出す。
    // ただし入力中は作り直さない（休暇を申請して戻ると初期値の休暇が変わるが、入れた内容は消さない。休暇は選び直せる）。日が変わったら作り直す
    const fresh = form.date + JSON.stringify(form.draft) + form.exists;
    if (!editing && heldKey !== fresh) setHeldKey(fresh);
    const key = editing && heldKey.startsWith(form.date) ? heldKey : fresh;
    return (
      <DayEditor
        key={key}
        form={form}
        contents={contents}
        refreshing={state.refreshing}
        onRefresh={state.refresh}
        failure={state.failure}
        onRetry={state.reload}
        onEditing={setEditing}
      />
    );
  }
  return (
    <Screen>
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {() => null}
      </Loaded>
    </Screen>
  );
}

function DayEditor({
  form,
  contents,
  refreshing,
  onRefresh,
  failure,
  onRetry,
  onEditing,
}: {
  form: DayForm;
  contents: { id: string; major: string; mid: string; name: string }[];
  refreshing: boolean;
  onRefresh: () => void;
  /** 引いて読み直したときの失敗（前の中身は出したまま、上に知らせる） */
  failure: LoadFailure | null;
  onRetry: () => void;
  /** 入力中か（保存していない変更があるか）が変わったら知らせる（読み直しで作り直さないように） */
  onEditing: (editing: boolean) => void;
}) {
  const c = useColors();
  const session = useSignedInSession();
  const withSession = useWithSession();
  const { busy, run, guard } = useWrite();
  const [initial] = useState<DayDraft>(() => ({ ...form.draft, lines: form.draft.lines.length > 0 ? form.draft.lines : [{ ...EMPTY_LINE }] }));
  const [d, setD] = useState<DayDraft>(initial);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const { leave } = useUnsavedGuard(dirty);
  useEffect(() => {
    onEditing(dirty);
  }, [onEditing, dirty]);
  // 工数の行ごとの番号（newLineId）。d.lines と同じ順・同じ数で、横に並べて持つ（下書きの形は変えない）
  const [lineIds, setLineIds] = useState<number[]>(() => initial.lines.map(() => newLineId()));
  const [breakIds, setBreakIds] = useState<number[]>(() => initial.breaks.map(() => newLineId()));
  // 休憩は、入れた所までと、「休憩を足す」で足した数だけ出す（いつも 1 つは出す）
  const [minBreaks, setMinBreaks] = useState(1);
  const [copyOpen, setCopyOpen] = useState(false);
  // その日を入れた新規申請のシート
  const [applyOpen, setApplyOpen] = useState(false);
  const swipe = useSwipeGroup();
  const copyFromRef = useRef<string | null>(null);
  const ro = form.readOnly;
  const today = todayString();
  const set = (patch: Partial<DayDraft>) => setD((x) => ({ ...x, ...patch }));
  const fullDay = d.leave1 !== '' && !d.leave1TimeUnit;
  // 勤務時間は、出勤と退勤の両方を入れてから数える（片方だけだと 0:00 からの時間になる）
  const work = d.start > 0 && d.end > 0 ? draftWorkMinutes(d) : 0;
  const lineTotal = d.lines.reduce((s, l) => s + l.minutes, 0);
  const lastBreak = d.breaks.reduce((last, b, i) => (b.from || b.to ? i : last), -1);
  const shownBreaks = Math.min(4, Math.max(minBreaks, lastBreak + 1));
  // 休憩の行は、2 つ以上あるか、時刻を入れたときにスワイプで消せる
  const breakRemovable = (b: DayDraft['breaks'][number]) => !ro && (shownBreaks > 1 || b.from > 0 || b.to > 0);

  const leaveOptions = [{ value: 'なし', label: 'なし' }, ...form.choices.leave1.map((l) => ({ value: l.name, label: l.name, detail: l.timeUnit ? '時間休' : '1日' }))];
  const leave2Options = [{ value: 'なし', label: 'なし' }, ...form.choices.leave2.map((l) => ({ value: l.name, label: l.name }))];
  const contentOptions = workContentChoices(contents);

  const pickLeave1 = (name: string) => {
    if (name === 'なし') return set({ leave1: '', leave1TimeUnit: false, leave1Span: { from: 0, to: 0 }, leave2: '', leave2Span: { from: 0, to: 0 } });
    const choice = form.choices.leave1.find((l) => l.name === name);
    const span = form.choices.timeLeaves.find((t) => t.name === name)?.span ?? { from: 0, to: 0 };
    set({ leave1: name, leave1TimeUnit: Boolean(choice?.timeUnit), leave1Span: choice?.timeUnit ? span : { from: 0, to: 0 } });
  };
  const pickLeave2 = (name: string) => {
    if (name === 'なし') return set({ leave2: '', leave2Span: { from: 0, to: 0 } });
    // 同じ種類の時間休が 2 つあれば、2 つ目の時刻を入れておく
    const spans = form.choices.timeLeaves.filter((t) => t.name === name);
    set({ leave2: name, leave2Span: spans[name === d.leave1 ? 1 : 0]?.span ?? { from: 0, to: 0 } });
  };
  const setBreak = (i: number, patch: Partial<DayDraft['breaks'][number]>) => set({ breaks: d.breaks.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  /** 休憩を 1 つ消して、下の休憩を上へ詰める（数は 4 組のまま） */
  const removeBreak = (i: number) => {
    set({ breaks: [...d.breaks.filter((_, j) => j !== i), { from: 0, to: 0 }] });
    setBreakIds((ids) => [...ids.filter((_, j) => j !== i), newLineId()]);
    setMinBreaks(Math.max(1, shownBreaks - 1));
  };

  const setLine = (i: number, patch: Partial<ProjectLine>) => setD((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i: number) => {
    setD((x) => ({ ...x, lines: x.lines.length > 1 ? x.lines.filter((_, j) => j !== i) : [{ ...EMPTY_LINE }] }));
    setLineIds((ids) => (ids.length > 1 ? ids.filter((_, j) => j !== i) : [newLineId()]));
  };
  const addLine = () => {
    set({ lines: [...d.lines, { ...EMPTY_LINE }] });
    setLineIds((ids) => [...ids, newLineId()]);
  };
  const pickProject = (i: number, p: PickedProject) => {
    const fixed = fixedContentOf(p.no);
    setLine(i, { projectNo: p.no, projectName: p.name, ...(fixed ? { contentId: fixed.id, contentName: fixed.name } : {}) });
  };
  // 今月・先月に使ったプロジェクト（この画面で 1 度だけ読む。読めなかったら、なしで出し、次に探すときに読み直す）
  const used = useRef<Promise<UsedProject[]> | null>(null);
  const search = useCallback(
    async (text: string, signal: AbortSignal): Promise<Found<PickedProject>[]> => {
      const terms = projectTerms(text);
      used.current ??= withSession(() => loadUsedProjects(session, form.person.empNo, form.date)).catch(() => {
        used.current = null;
        return [];
      });
      // Prj-No. だけを打ったら、ページの cmnTxtProj と同じ表でもその番号を探す（一覧の表にない番号もある。U-19）
      const no = terms.length === 1 ? terms[0].find((s) => /^\d+$/.test(s)) : undefined;
      const [usedList, list, hit] = await Promise.all([
        used.current,
        withSession(() => searchProjects(session, terms, form.date, { signal })),
        no ? withSession(() => findProject(session, no, form.date, { signal })) : null,
      ]);
      const found = hit && !list.some((p) => p.no === hit.no) ? [hit, ...list] : list;
      return projectChoices(found, usedList, terms, form.date).map((c) => ({
        key: c.no,
        group: c.group,
        label: `${c.no} ${c.name}`,
        detail: c.detail,
        value: { no: c.no, name: c.name },
      }));
    },
    [withSession, session, form.person.empNo, form.date],
  );

  const save = async () => {
    const draft: DayDraft = { ...d, breaks: packBreaks(d.breaks), lines: d.lines.filter((l) => l.projectNo || l.minutes) };
    const errors = validateDay(draft);
    if (errors.length > 0) return notify('入力項目エラー', errors.join('\n'));
    if (!fullDay && draft.breaks.every((b) => !b.from) && work > 360) {
      if (!(await confirm('確認', '休憩時間が入力されていません。このまま登録しますか？', '登録する'))) return;
    }
    const ok = await run('勤怠実績登録', () => saveDay(session, form, draft));
    if (!ok) return;
    await notify('勤怠実績登録', '登録しました');
    leave();
  };

  const remove = async () => {
    if (!(await confirm('勤怠実績登録', `${dateLabel(form.date)} の登録を削除します。よろしいですか？`, '削除', true))) return;
    const ok = await run('勤怠実績登録', () => deleteDay(session, form));
    if (!ok) return;
    await notify('勤怠実績登録', '削除しました');
    leave();
  };

  /** 前の日・次の日へ移る（同じ画面のまま日を変えて読み直す）。入れたまま保存していなければ、捨ててよいか聞く */
  const move = async (days: number) => {
    if (dirty && !(await confirm('入力を捨てて移りますか？', undefined, '移る', true))) return;
    router.setParams({ date: addDays(form.date, days) });
  };

  /** コピー元の日の出勤・退勤・休憩・工数を、この日の欄に入れる（登録はしない）。写す物がない日なら、欄は変えずに知らせる */
  const copy = async (from: string) => {
    let empty = false;
    await run('別の日からコピー', async () => {
      const next = await loadCopy(session, form.person.empNo, from, form.date, d);
      if (!next.start && !next.end && next.lines.length === 0) {
        empty = true;
        return;
      }
      const lines = next.lines.length > 0 ? next.lines : [{ ...EMPTY_LINE }];
      setD({ ...next, lines });
      setLineIds(lines.map(() => newLineId()));
      setBreakIds(next.breaks.map(() => newLineId()));
      setMinBreaks(1);
    });
    if (empty) await notify('別の日からコピー', `${dateLabel(from).slice(5)} は登録がありません。`);
  };
  // シートが閉じ終えてから写す（知らせのダイアログを、閉じかけのシートの上に出さない）
  const pickCopy = (from: string) => {
    if (from === form.date) return;
    copyFromRef.current = from;
    setCopyOpen(false);
  };
  const copyAfterClose = () => {
    const from = copyFromRef.current;
    copyFromRef.current = null;
    if (from) void guard(() => copy(from))();
  };

  const footer = ro ? null : (
    <View style={styles.footer}>
      {form.exists ? <Button title="削除" kind="destructive" onPress={guard(remove)} disabled={busy} /> : null}
      <View style={styles.grow}>
        <Button title="登録する" onPress={guard(save)} busy={busy} />
      </View>
    </View>
  );

  const prev = addDays(form.date, -1);
  const next = addDays(form.date, 1);
  const sub = [form.workType, ...form.lateLabels].filter(Boolean).join('・');
  const balanced = lineTotal === work;

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh} footer={footer} onTouchStart={swipe.onTouchStart}>
      <SwipeGroup group={swipe.group}>
      <Loaded data={form} failure={failure} loading={false} onRetry={onRetry}>
        {() => null}
      </Loaded>
      <View style={styles.dayHead}>
        <Pressable onPress={guard(() => move(-1))} accessibilityRole="button" accessibilityLabel={`前の日、${dateLabel(prev)}`} hitSlop={8} style={styles.dayMove}>
          <Text style={[styles.dayMoveText, { color: c.accent }]}>{`‹ ${prev.slice(5).replace('-', '/')}`}</Text>
        </Pressable>
        <View style={styles.dayTitleBox} accessible accessibilityRole="header" accessibilityLabel={`${dateLabel(form.date)}、${sub}`}>
          <Text style={[styles.dayTitle, { color: c.text }]}>{dateLabel(form.date).slice(5)}</Text>
          <Text style={[styles.daySub, { color: c.textSecondary }]} numberOfLines={2}>
            {sub}
          </Text>
        </View>
        <Pressable onPress={guard(() => move(1))} accessibilityRole="button" accessibilityLabel={`次の日、${dateLabel(next)}`} hitSlop={8} style={[styles.dayMove, styles.dayMoveEnd]}>
          <Text style={[styles.dayMoveText, { color: c.accent }]}>{`${next.slice(5).replace('-', '/')} ›`}</Text>
        </Pressable>
      </View>
      {ro ? <Note text={form.readOnlyReason} /> : null}
      {/* 自分の日の申請。残業の申請がまだの日（勤務表の「要申請」）は、日付と時刻を入れた残業申請へ進める */}
      {form.dayApplies ? (
        <Section title="申請">
          {form.overToApply > 0 ? (
            <Row
              first
              label="残業申請"
              detail={`残業 ${hm(form.overToApply)}`}
              trailing={<Badge text="要申請" tone="wait" />}
              onPress={guard(() => openNewApply('frmApply_zangyo', form.date))}
            />
          ) : null}
          {form.dayApplies.map((a, i) => (
            <Row
              key={a.applyNo}
              first={form.overToApply === 0 && i === 0}
              label={a.kind}
              detail={applyDetail(a)}
              trailing={<Badge text={a.status} tone={statusTone(a.status)} />}
              onPress={guard(() => router.push({ pathname: '/tims/apply/[no]', params: { no: String(a.applyNo) } }))}
            />
          ))}
          <AddRow first={form.overToApply === 0 && form.dayApplies.length === 0} title="新規申請" onPress={guard(() => setApplyOpen(true))} />
        </Section>
      ) : null}
      <Section
        title="勤務"
        trailing={
          ro ? undefined : (
            <Pressable onPress={() => setCopyOpen(true)} disabled={busy} accessibilityRole="button" hitSlop={8}>
              <Text style={[styles.headAction, { color: c.accent }]}>別の日からコピー</Text>
            </Pressable>
          )
        }
      >
        {fullDay ? null : (
          <>
            <TimeRange
              first
              label="勤務"
              from={{ label: '出勤', placeholder: '出勤', value: timeText(d.start), onChange: (t) => set({ start: minutesOf(t) }) }}
              to={{ label: '退勤', placeholder: '退勤', value: timeText(d.end), onChange: (t) => set({ end: minutesOf(t) }), startAt: nowMinutes() }}
              disabled={ro}
            />
            {d.breaks.slice(0, shownBreaks).map((b, i) => {
              const name = shownBreaks > 1 ? `休憩${i + 1}` : '休憩';
              return (
                <SwipeToDelete key={breakIds[i] ?? `n${i}`} label={`${name} を削除`} onDelete={() => removeBreak(i)} enabled={breakRemovable(b)}>
                  <TimeRange
                    first
                    label={name}
                    from={{ label: `${name} 開始`, value: timeText(b.from), onChange: (t) => setBreak(i, { from: minutesOf(t) }), startAt: 12 * 60 }}
                    to={{ label: `${name} 終了`, value: timeText(b.to), onChange: (t) => setBreak(i, { to: minutesOf(t) }), startAt: endStart(b.from) }}
                    disabled={ro}
                  />
                </SwipeToDelete>
              );
            })}
            {!ro && shownBreaks < 4 ? <AddRow title="休憩を追加" onPress={() => setMinBreaks(shownBreaks + 1)} /> : null}
          </>
        )}
        <SelectField
          first={fullDay}
          label="休暇"
          value={d.leave1 || 'なし'}
          options={leaveOptions}
          onChange={pickLeave1}
          disabled={ro}
          extra={
            form.dayApplies
              ? {
                  title: 'この日の休暇を申請',
                  items: LEAVE_APPLY_FORMS.map((f) => ({ key: f, label: formLabel(f) })),
                  note: '休暇は、申請済みの日のみ選択できます（欠勤を除く）。',
                  // 保存・削除のあいだは進まない（終わって戻るときに、開いた申請の画面のほうを閉じないように）
                  onPick: guard((key: string) => isApplyForm(key) && openNewApply(key, form.date)),
                }
              : undefined
          }
        />
        {d.leave1TimeUnit ? (
          <>
            <TimeRange
              label="時間"
              from={{ label: '休暇 開始', value: timeText(d.leave1Span.from), onChange: (t) => set({ leave1Span: { ...d.leave1Span, from: minutesOf(t) } }) }}
              to={{ label: '休暇 終了', value: timeText(d.leave1Span.to), onChange: (t) => set({ leave1Span: { ...d.leave1Span, to: minutesOf(t) } }), startAt: endStart(d.leave1Span.from) }}
              disabled={ro}
            />
            {form.choices.leave2.length > 0 ? <SelectField label="休暇2" value={d.leave2 || 'なし'} options={leave2Options} onChange={pickLeave2} disabled={ro} /> : null}
            {d.leave2 ? (
              <TimeRange
                label="時間"
                from={{ label: '休暇2 開始', value: timeText(d.leave2Span.from), onChange: (t) => set({ leave2Span: { ...d.leave2Span, from: minutesOf(t) } }) }}
                to={{ label: '休暇2 終了', value: timeText(d.leave2Span.to), onChange: (t) => set({ leave2Span: { ...d.leave2Span, to: minutesOf(t) } }), startAt: endStart(d.leave2Span.from) }}
                disabled={ro}
              />
            ) : null}
          </>
        ) : null}
      </Section>
      {form.choices.leave1.length <= 1 ? <Note text="休暇は、申請済みの日のみ選択できます（欠勤を除く）。" /> : null}

      {fullDay ? (
        <Note text={`${d.leave1}の日は、勤務と工数なしで登録します。`} />
      ) : (
        <Section
          title="工数"
          trailing={
            <View style={styles.totalLine} accessible accessibilityLabel={`工数の合計 ${hm(lineTotal) || '0時間'}、勤務時間 ${hm(work) || '0時間'}${balanced ? '' : '、合わせてください'}`}>
              {balanced && work > 0 ? <Icon name="check" size={12} weight="bold" tintColor={c.available.text} /> : null}
              <Text style={[styles.totalText, { color: balanced ? (work > 0 ? c.available.text : c.textSecondary) : c.danger }]}>
                {`合計 ${hm(lineTotal) || '0:00'} ／ 勤務 ${hm(work) || '0:00'}`}
              </Text>
            </View>
          }
        >
          {d.lines.map((l, i) => (
            <SwipeToDelete
              key={lineIds[i] ?? `n${i}`}
              first={i === 0}
              label={`工数 ${i + 1} を削除`}
              onDelete={() => removeLine(i)}
              enabled={!ro && (d.lines.length > 1 || Boolean(l.projectNo))}
            >
              <SearchField
                first
                bare
                label="プロジェクト"
                value={l.projectNo ? `${l.projectNo} ${l.projectName}` : ''}
                search={search}
                onPick={(p) => pickProject(i, p)}
                hint="Prj-No.・名前・顧客名・チーム"
                disabled={ro}
              />
              <View style={styles.lineRow}>
                <SelectField
                  chip
                  label="作業内訳"
                  value={l.contentId}
                  options={contentOptions}
                  searchHint="作業内訳・分類で探す"
                  onChange={(id) => setLine(i, { contentId: id, contentName: contents.find((x) => x.id === id)?.name ?? '' })}
                  disabled={ro || Boolean(fixedContentOf(l.projectNo))}
                />
                <View style={styles.grow} />
                <TimeField chip label="時間" placeholder="時間" duration startAt={Math.max(0, work - (lineTotal - l.minutes))} value={timeText(l.minutes)} onChange={(t) => setLine(i, { minutes: minutesOf(t) })} disabled={ro} />
              </View>
              <View style={styles.lineRow}>
                <Text style={[styles.lineLabel, { color: c.textSecondary }]}>テレワーク</Text>
                <Switch
                  value={l.telework}
                  onValueChange={(v) => setLine(i, { telework: v })}
                  disabled={ro}
                  trackColor={{ false: c.switchOff, true: undefined }}
                  accessibilityLabel={`工数 ${i + 1} テレワーク`}
                  style={styles.switch}
                />
                <TextInput
                  value={l.remark}
                  onChangeText={(t) => setLine(i, { remark: t })}
                  editable={!ro}
                  maxLength={100}
                  placeholder={ro ? '' : 'メモ'}
                  placeholderTextColor={c.textSecondary}
                  accessibilityLabel={`工数 ${i + 1} メモ`}
                  // メモの欄から横に引いたときも、欄でなく行のスワイプにする（iOS の欄は、決まりでは触れた指を離さない）
                  rejectResponderTermination={false}
                  style={[styles.memo, { color: c.text }]}
                />
              </View>
            </SwipeToDelete>
          ))}
          {!ro && d.lines.length < MAX_LINES ? <AddRow title="工数を追加" onPress={addLine} /> : null}
        </Section>
      )}

      <Section title="備考">
        <TextArea label="備考" value={d.remarks} onChangeText={(t) => set({ remarks: t })} editable={!ro} placeholder="任意" />
      </Section>

      {form.dayApplies ? <NewApplySheet visible={applyOpen} date={form.date} overToApply={form.overToApply} onClose={() => setApplyOpen(false)} /> : null}
      <Sheet visible={copyOpen} title="コピー元の日" onClose={() => setCopyOpen(false)} onClosed={copyAfterClose}>
        <ScrollView contentContainerStyle={styles.copySheet}>
          {form.copyFrom ? <Button title={`前回の登録 ${dateLabel(form.copyFrom).slice(5)}`} kind="secondary" onPress={() => pickCopy(form.copyFrom!)} /> : null}
          <View style={[styles.copyCalendar, { backgroundColor: c.card }]}>
            <Calendar value={form.copyFrom ?? ''} onPick={pickCopy} max={today} />
          </View>
          <Note text="勤務・休憩・工数をコピーします。" />
        </ScrollView>
      </Sheet>
      </SwipeGroup>
    </Screen>
  );
}

/** カードの中の「＋ 〜を足す」の行（first はカードの最初の行。上に線を引かない） */
function AddRow({ title, onPress, first }: { title: string; onPress: () => void; first?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [styles.addRow, { borderTopColor: c.separator }, first && styles.addRowFirst, pressed && { backgroundColor: c.pressed }]}
    >
      <Text style={[styles.addText, { color: c.accent }]}>{`＋ ${title}`}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  grow: { flex: 1 },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dayMove: { width: 76, minHeight: 44, justifyContent: 'center' },
  dayMoveEnd: { alignItems: 'flex-end' },
  dayMoveText: { fontSize: 15, fontWeight: '500', fontVariant: ['tabular-nums'] },
  dayTitleBox: { flex: 1, alignItems: 'center' },
  dayTitle: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  daySub: { fontSize: 12, textAlign: 'center' },
  headAction: { fontSize: 15, fontWeight: '600' },
  totalLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  totalText: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  lineLabel: { fontSize: 14 },
  switch: { alignSelf: 'center' },
  memo: { flex: 1, fontSize: 15, textAlign: 'right', paddingVertical: 6 },
  addRow: { minHeight: 46, paddingHorizontal: 16, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  addRowFirst: { borderTopWidth: 0 },
  addText: { fontSize: 16, fontWeight: '500' },
  copySheet: { padding: 16, gap: 16, paddingBottom: 40 },
  copyCalendar: { borderRadius: 22, paddingVertical: 8 },
});
