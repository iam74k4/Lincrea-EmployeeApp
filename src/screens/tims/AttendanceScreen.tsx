// 勤怠 TiMS の勤務表（月。下のタブの最初）。日を押すと日の登録へ。月の集計・お知らせと、勤務表の申請。申請の状況・承認は、下のタブの「申請」「承認」から。
// empNo を渡すと、承認する人として、その人の勤務表を読むだけで見る（承認はこの画面の下のボタン。applyNo があるとき）。
// 自分の勤務表では、登録した日の行を左へスワイプして「削除」すると、その日の登録を消せる（未登録に戻る。日の登録の画面の「削除」と同じ）。
// 自分の勤務表では、日の行を右へスワイプして「申請」すると、その日を入れた新規申請を選べる（src/screens/tims/NewApplySheet.tsx）。右上の＋は日を決めない新規申請。
// 自分の勤務表で残業の申請が要る日（要申請）があると、集計の下に知らせの帯を出す。「一括申請」で要申請の日をいくつか選び、残業一括申請の画面へ進める（src/screens/tims/OverApplyScreen.tsx）。
// 自分の勤務表では、右上のコピーのボタン（一括コピー）で、コピー元の日を 1 つ選び、コピー先の日（登録済みの日は上書き）をいくつか選んで、まとめて登録できる。
import { router, Stack } from 'expo-router';
import { useContext, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { noteAttendanceDays } from '../../attendance/attendanceReminder';
import { applyMonth, deleteDay, loadMonth, pasteDays, type PasteResult, type Viewer } from '../../attendance/timsSource';
import { loadTimsMe } from '../../employee/employeeSource';
import { canCopyFrom, canPasteTo, dayRowText, hm, leaveAmount } from '../../attendance/timsRules';
import { decideMonth, loadMonthApply } from '../../approval/approvalSource';
import { Badge, Button, Loaded, Note, Screen, Section, TextArea } from '../../components/ui/kit';
import { dateLabel } from '../../core/calendar';
import { SwipeGroup, SwipeToDelete, useSwipeGroup } from '../../components/ui/swipe';
import { ScreenVisible, useReloadOnFocus, useServerData, useWithSession } from '../../components/ui/useServerData';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import { assignmentOn } from '../../employee/assignment';
import { sizes, useColors, type Colors } from '../../core/theme';
import type { AttendanceMonth, CalendarDay, DayTone, TimsPerson } from '../../models/attendance';
import { Icon } from '../../platform/icons';
import { useSignedInSession } from '../../session/SessionContext';
import { MonthBar } from './MonthBar';
import { ApproverSheet } from './ApproverSheet';
import { NewApplySheet } from './NewApplySheet';

function toneColor(tone: DayTone, c: Colors): string {
  switch (tone) {
    case 'none':
      return c.danger;
    case 'leave':
      return c.available.text;
    case 'over':
    case 'holidayWork':
      return c.developing.text;
    case 'special':
      return c.accent;
    case 'normal':
      return c.text;
    default:
      return c.textSecondary;
  }
}

/** まとめてコピーときの選び途中（from が null のあいだは、コピー元を選んでいる） */
type Paste = { from: string | null; picked: string[] };

/** 選んでいるあいだの 1 行の印（source: コピー元、picking: 行の左に選んだかの丸を出す、checked: 選んだ） */
type Select = { source: boolean; picking: boolean; checked: boolean };

/** 'YYYY-MM-DD' → 「12/08(火)」 */
const shortDate = (date: string) => dateLabel(date).slice(5);

/** 一括コピーできる月か（まだ申請していない月で、コピー元とコピー先になる日がある。自分の勤務表のときに呼ぶ） */
const canPasteIn = (data: AttendanceMonth) => !data.readOnly && data.days.some(canCopyFrom) && data.days.some((d) => canPasteTo(d, ''));

/** 登録のない休日（低く控えめな行にする。働く日を見つけやすく） */
const isQuiet = (day: CalendarDay) => (day.offDay || day.spOffDay) && !day.registered && day.tone !== 'none';

/** 新規申請のシートで入れておく日と、その日の申請がまだの残業の分 */
type ApplyAt = { date?: string; over: number };

/**
 * 勤務表。month は初めに開く月。onMonthChange を渡すと、月は呼ぶ側が持つ（勤怠のタブで、工数の画面と同じ月を見せる）
 */
export function AttendanceScreen({ month: initialMonth, onMonthChange, empNo, applyNo }: { month?: string; onMonthChange?: (month: string) => void; empNo?: string; applyNo?: number }) {
  const session = useSignedInSession();
  const today = todayString();
  const [ownMonth, setOwnMonth] = useState(initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : today.slice(0, 7));
  const month = onMonthChange && initialMonth ? initialMonth : ownMonth;
  const [paste, setPaste] = useState<Paste | null>(null);
  // まとめて残業申請で選んだ日（null のときは選んでいない）
  const [over, setOver] = useState<string[] | null>(null);
  // 月が変わったら、まとめてコピーとまとめて残業申請はやめる（工数のタブで月を変えたときも。前の月の日を選んだまま登録しないように）
  const [pasteMonth, setPasteMonth] = useState(month);
  if (pasteMonth !== month) {
    setPasteMonth(month);
    setPaste(null);
    setOver(null);
  }
  const setMonth = (m: string) => {
    setPaste(null);
    setOver(null);
    if (onMonthChange) onMonthChange(m);
    else setOwnMonth(m);
  };
  const state = useServerData(
    async (signal) => {
      const me = await loadTimsMe(session, today, { signal });
      const target = empNo ?? me.empNo;
      const viewer = { empNo: me.empNo, empClass: assignmentOn(me, today).empClass };
      const [data, monthApply] = await Promise.all([
        loadMonth(session, target, month, today, viewer, { signal }),
        applyNo ? loadMonthApply(session, applyNo, me, { signal }) : Promise.resolve(null),
      ]);
      // 自分の勤務表なら、勤怠登録の通知に日ごとの状態を知らせる（src/attendance/attendanceReminder.ts）
      // u: 未登録の勤務日、o: 休日、r: 登録した日、-: 分からない（退職後など）
      // 審査用のデモは、通知を予約しない（見本の未登録の日で、審査の端末に通知が届かないように）
      if (target === me.empNo && !session.demo) noteAttendanceDays(month, data.days.map((d) => (d.registered ? 'r' : d.unregistered ? 'u' : d.offDay || d.spOffDay ? 'o' : '-')).join(''));
      return { me, viewer, data, monthApply };
    },
    [session, month, today, empNo, applyNo],
  );
  useReloadOnFocus(state.reloadIfStale);
  const swipe = useSwipeGroup();
  const loaded = state.data && !state.loading ? state.data : null;
  // 新規申請のシート（右上の＋・日の行の右スワイプ）。閉じるあいだも日を出したままにするため、開いているかと日を分けて持つ
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyAt, setApplyAt] = useState<ApplyAt>({ over: 0 });
  const openApply = (at: ApplyAt) => {
    setApplyAt(at);
    setApplyOpen(true);
  };
  // 右上のボタン（＋ 新規申請・一括コピー）は、自分の勤務表を見ているときだけ。読み直しのあいだも消さない（前に読んだ月で決める）。
  // 勤怠のタブで隠れているときは消す（工数・申請のタブに出さない）。押したら、右・左へ開いている行を閉じる（見出しを押しても、画面の onTouchStart は届かない）
  const visible = useContext(ScreenVisible);
  const own = state.data ? state.data.data.person.empNo === state.data.me.empNo : false;
  const choosing = paste !== null || over !== null;
  const pasteable = own && state.data ? canPasteIn(state.data.data) : false;
  const startCopy = () => {
    swipe.close();
    setPaste({ from: null, picked: [] });
  };
  const startApply = () => {
    swipe.close();
    openApply({ over: 0 });
  };
  const headerRight = visible && own && !choosing ? () => <HeaderActions onCopy={pasteable ? startCopy : undefined} onAdd={startApply} /> : undefined;
  return (
    <Screen
      refreshing={state.refreshing}
      onRefresh={state.refresh}
      onTouchStart={swipe.onTouchStart}
      footer={
        paste && loaded ? (
          <PasteBar
            paste={paste}
            data={loaded.data}
            viewer={loaded.viewer}
            today={today}
            onCancel={() => setPaste(null)}
            onDone={() => {
              setPaste(null);
              state.reload();
            }}
          />
        ) : over && loaded ? (
          <OverBar picked={over} onCancel={() => setOver(null)} onNext={() => setOver(null)} />
        ) : undefined
      }
    >
      <Stack.Screen options={{ headerRight }} />
      <NewApplySheet visible={applyOpen} date={applyAt.date} overToApply={applyAt.over} onClose={() => setApplyOpen(false)} />
      {/* 月の切り替えは、読み込み中も出しておく（読み終わるまで、‹ › が消えないように） */}
      <MonthBar month={month} setMonth={setMonth} status={loaded ? loaded.data.summary.status || '未申請' : null} />
      <SwipeGroup group={swipe.group}>
        <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
          {({ me, data, monthApply }) => (
            <MonthBody
              me={me}
              data={data}
              month={month}
              approving={monthApply && monthApply.month === month ? { applyNo: applyNo!, canDecide: monthApply.canDecide } : null}
              onChanged={state.reload}
              paste={paste}
              setPaste={setPaste}
              over={over}
              setOver={setOver}
              onApply={openApply}
            />
          )}
        </Loaded>
      </SwipeGroup>
    </Screen>
  );
}

function MonthBody({
  me,
  data,
  month,
  approving,
  onChanged,
  paste,
  setPaste,
  over,
  setOver,
  onApply,
}: {
  me: TimsPerson;
  data: AttendanceMonth;
  month: string;
  approving: { applyNo: number; canDecide: boolean } | null;
  onChanged: () => void;
  paste: Paste | null;
  setPaste: (p: Paste | null) => void;
  over: string[] | null;
  setOver: (o: string[] | null) => void;
  /** 日を入れた新規申請のシートを開く */
  onApply: (at: ApplyAt) => void;
}) {
  const c = useColors();
  const session = useSignedInSession();
  const { busy, run, guard } = useWrite();
  const [sheet, setSheet] = useState(false);
  const [comment, setComment] = useState('');
  const isSelf = data.person.empNo === me.empNo;
  const s = data.summary;
  const n = s.totals;
  // 今日までの未登録の日（先の日は数えない）
  const today = todayString();
  const unregistered = data.days.filter((d) => d.date <= today && d.unregistered).length;
  // 残業一括申請は、自分の、まだ申請していない月に、残業の申請が要る日があるときだけ
  const overDays = isSelf && !data.readOnly ? data.days.filter((d) => d.overApplyMissing).map((d) => d.date) : [];
  const choosing = paste !== null || over !== null;

  const submit = async (first: { empNo: string; name: string }, second: { empNo: string; name: string } | null) => {
    let result: { applyNo: number; mailed: boolean } | null = null;
    const ok = await run('勤務表申請', async () => {
      result = await applyMonth(session, data, first, second);
    });
    if (!ok || !result) return;
    setSheet(false);
    const r: { applyNo: number; mailed: boolean } = result;
    await notify('勤務表申請', r.mailed ? '申請しました。承認までお待ちください。' : '申請しました。ただし、承認者へのメールを送れませんでした。承認者に知らせてください。');
    onChanged();
  };

  const decide = async (reject: boolean) => {
    if (!approving) return;
    if (reject && !comment.trim()) {
      await notify('勤務表', '却下理由を記述してください');
      return;
    }
    if (!(await confirm('勤務表', reject ? '勤務表を却下します。よろしいですか？' : '勤務表を承認します。よろしいですか？', reject ? '却下' : '承認', reject))) return;
    const ok = await run('勤務表', () => decideMonth(session, approving.applyNo, me, reject, comment));
    if (!ok) return;
    await notify('勤務表', reject ? '勤務表を却下しました' : '勤務表を承認しました');
    router.back();
  };

  // 左へスワイプして消せる日: 自分の、まだ申請していない月の、登録した日（日の登録の画面で「削除」が出る日と同じ）。まとめてコピーのあいだは消さない
  const deletable = (d: CalendarDay) =>
    isSelf && !data.readOnly && !choosing && d.registered && d.openable && !(data.person.useStartDate && d.date < data.person.useStartDate);
  const removeDay = async (d: CalendarDay) => {
    if (busy) return;
    if (!(await confirm('勤怠実績登録', `${dateLabel(d.date)} の登録を削除します。よろしいですか？`, '削除', true))) return;
    const ok = await run('勤怠実績登録', () => deleteDay(session, { person: data.person, date: d.date }));
    if (ok) onChanged();
  };

  // 右へスワイプして「申請」できる日: 自分の勤務表の、開ける日（選んでいるあいだは出さない）
  const leadOf = (d: CalendarDay) =>
    isSelf && !choosing && d.openable
      ? { title: '申請', label: `${shortDate(d.date)} の新規申請`, onPress: () => onApply({ date: d.date, over: d.overApplyMissing ? (d.record?.overMinutes ?? 0) : 0 }) }
      : undefined;

  /** 選んでいるあいだの行の印（まとめてコピー・まとめて残業申請） */
  const selectOf = (d: CalendarDay): Select | null =>
    paste
      ? { source: paste.from === d.date, picking: paste.from !== null, checked: paste.picked.includes(d.date) }
      : over
        ? { source: false, picking: true, checked: over.includes(d.date) }
        : null;

  /** 日の行を押したとき: ふだんはその日を開く。まとめてコピーあいだは、コピー元を決めるか、コピー先を選ぶ・外す */
  const pressOf = (d: CalendarDay): (() => void) | undefined => {
    if (over) {
      if (!d.overApplyMissing) return undefined;
      return () => setOver(over.includes(d.date) ? over.filter((x) => x !== d.date) : [...over, d.date].sort());
    }
    if (paste) {
      if (paste.from === null) return canCopyFrom(d) ? () => setPaste({ from: d.date, picked: [] }) : undefined;
      // コピー元をもう一度押したら、コピー元を選び直す
      if (d.date === paste.from) return () => setPaste({ from: null, picked: [] });
      if (!canPasteTo(d, paste.from)) return undefined;
      return () => setPaste({ ...paste, picked: paste.picked.includes(d.date) ? paste.picked.filter((x) => x !== d.date) : [...paste.picked, d.date].sort() });
    }
    if (!d.openable) return undefined;
    return () => router.push({ pathname: '/tims/day', params: { date: d.date, ...(isSelf ? {} : { emp: data.person.empNo }) } });
  };

  return (
    <>
      {data.notices.map((x, i) => (
        <Note key={`${x.kind}-${i}`} text={`${x.kind}  ${x.text}`} />
      ))}

      <Section title={isSelf ? undefined : `${data.person.name} さんの勤務表`}>
        <View style={styles.totals}>
          <Total label="未登録" value={`${unregistered}日`} tint={unregistered > 0 ? c.danger : undefined} spoken="今日までの未登録" />
          <Total label="出勤" value={`${n.workDays}日`} spoken="出勤日数" />
          <Total label="総労働" value={hm(n.workMinutes) || '0:00'} spoken="総労働時間" />
          <Total label="時間外" value={hm(n.overMinutes + n.holidayWork1 + n.holidayWork2) || '0:00'} />
        </View>
        <Text style={[styles.totalsNote, { color: c.textSecondary, borderTopColor: c.separator }]}>
          {`有休の残り ${leaveAmount(s.paidLeaveRemaining.days, s.paidLeaveRemaining.minutes)}　健康管理時間 ${data.healthHours}時間`}
        </Text>
        {s.status === '却下' && s.comment ? <Text style={[styles.totalsNote, { color: c.danger, borderTopColor: c.separator }]}>{`却下の理由: ${s.comment}`}</Text> : null}
      </Section>

      {/* 残業の申請がまだの日があれば、やることとして知らせる。押すと要申請の日を選んで（初めは全部）、残業一括申請へ */}
      {overDays.length > 0 && !choosing ? (
        <Pressable
          onPress={() => setOver(overDays)}
          accessibilityRole="button"
          accessibilityLabel={`未申請の残業が${overDays.length}日あります。残業一括申請`}
          style={({ pressed }) => [styles.banner, { backgroundColor: c.developing.background }, pressed && styles.pressed]}
        >
          <Icon name="error-filled" size={18} tintColor={c.developing.text} />
          <Text style={[styles.bannerText, { color: c.developing.text }]}>{`未申請の残業が${overDays.length}日あります`}</Text>
          <Text style={[styles.bannerAction, { color: c.accent }]}>一括申請</Text>
        </Pressable>
      ) : null}

      <Section title="日ごと">
        {data.days.map((d, i) => {
          const lead = leadOf(d);
          return deletable(d) || lead ? (
            <SwipeToDelete key={d.date} label={`${shortDate(d.date)} の登録を削除`} onDelete={() => void removeDay(d)} enabled={deletable(d)} first={i === 0} keep compact={isQuiet(d)} lead={lead}>
              <DayRow day={d} today={today} first onPress={pressOf(d)} select={selectOf(d)} />
            </SwipeToDelete>
          ) : (
            <DayRow key={d.date} day={d} today={today} first={i === 0} onPress={pressOf(d)} select={selectOf(d)} />
          );
        })}
      </Section>

      {isSelf ? (
        <>
          {data.canApply && !choosing ? <Button title="勤務表を申請する" onPress={() => setSheet(true)} busy={busy} /> : null}
          <ApproverSheet visible={sheet} applicant={data.person} viewer={me} date={`${month}-01`} forMonth busy={busy} onSubmit={submit} onClose={() => setSheet(false)} />
        </>
      ) : null}

      {approving?.canDecide ? (
        <Section title="承認" footer="却下するときは、理由を書いてください。">
          <TextArea label="コメント" value={comment} onChangeText={setComment} placeholder="入力" />
          <View style={styles.buttons}>
            <Button title="却下" kind="destructive" onPress={guard(() => decide(true))} disabled={busy} />
            <Button title="承認" onPress={guard(() => decide(false))} busy={busy} />
          </View>
        </Section>
      ) : null}
    </>
  );
}

/** 右上のボタン: 一括コピー（できる月だけ）と、新規申請 */
function HeaderActions({ onCopy, onAdd }: { onCopy?: () => void; onAdd: () => void }) {
  const c = useColors();
  return (
    <View style={styles.headerActions}>
      {onCopy ? (
        <Pressable onPress={onCopy} accessibilityRole="button" accessibilityLabel="一括コピー" hitSlop={8}>
          <Icon name="copy" size={19} tintColor={c.accent} />
        </Pressable>
      ) : null}
      <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="新規申請" hitSlop={8}>
        <Icon name="plus" size={20} tintColor={c.accent} />
      </Pressable>
    </View>
  );
}

/** 月の集計の 1 つ（名前を小さく、数を大きく） */
function Total({ label, value, tint, spoken }: { label: string; value: string; tint?: string; spoken?: string }) {
  const c = useColors();
  return (
    <View style={styles.total} accessible accessibilityLabel={`${spoken ?? label}、${value}`}>
      <Text style={[styles.totalLabel, { color: c.textSecondary }]}>{label}</Text>
      <Text style={[styles.totalValue, { color: tint ?? c.text }]}>{value}</Text>
    </View>
  );
}

/**
 * 日の行: 日付・出勤〜退勤・右に状態（通常は実働、残業・休暇・未登録）。休日は低く控えめに、今日は地を青く。
 * まとめてコピーあいだは、選べない行を薄くし、コピー先の行の左に選んだかの丸を出す
 */
function DayRow({ day, today, first, onPress, select }: { day: CalendarDay; today: string; first: boolean; onPress?: () => void; select: Select | null }) {
  const c = useColors();
  const label = shortDate(day.date);
  const { time, value } = dayRowText(day);
  // 申請は、状態の文（「残業 1:00」など）に出ていないときか、まだ申請中のときだけ書く
  const applyNote = !day.apply ? '' : !day.apply.approved ? `${day.apply.kind}（申請中）` : day.label.startsWith(day.apply.kind) ? '' : day.apply.kind;
  // 勤務体系は、平日でなく、状態の文と違うときだけ出す（休日の行は状態の文が「所定休日」など）
  const type = day.workType.replace(/^(一般|監督)・/, '');
  const detail = [type === '平日' || day.label.startsWith(type) ? '' : type, day.hint, applyNote].filter(Boolean).join('  ');
  // まだ来ていない日は、登録がなくても「未登録」と赤くしない（上の「今日までの未登録」と同じく、先の日は数えない）
  // 赤くするのは平日の未登録だけ（休日の振出の未登録は、休日の色のまま）
  const weekdayMissing = day.unregistered && !day.offDay && !day.spOffDay;
  const notYet = day.date > today && weekdayMissing;
  const missing = weekdayMissing && !notYet;
  const isToday = day.date === today;
  const quiet = isQuiet(day);
  const source = select?.source ?? false;
  const picking = select?.picking ?? false;
  const checked = picking && (select?.checked ?? false);
  const dimmed = select !== null && !onPress && !source;
  const spoken = [
    label,
    isToday ? '今日' : '',
    time,
    notYet ? 'まだ来ていない日' : value,
    day.telework ? 'テレワーク' : '',
    day.overApplyMissing ? '残業の申請が必要' : '',
    detail,
    source ? 'コピー元' : '',
  ]
    .filter(Boolean)
    .join('、');
  const body = (
    <View
      style={[
        quiet ? styles.quietRow : styles.dayRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator },
        quiet && { backgroundColor: c.background },
        isToday && { backgroundColor: `${c.accent}1F` },
        dimmed && styles.dimmed,
      ]}
    >
      {picking && onPress && !source ? <Icon name={checked ? 'check-filled' : 'circle-empty'} size={20} tintColor={checked ? c.accent : c.textSecondary} /> : null}
      <Text style={[quiet ? styles.quietDate : styles.dayDate, { color: isToday ? c.accent : quiet || (notYet && !(picking && onPress)) ? c.textSecondary : c.text }, isToday && styles.bold]}>{label}</Text>
      <View style={styles.grow}>
        {quiet ? (
          <Text style={[styles.quietText, { color: c.textSecondary }]}>{value}</Text>
        ) : time || day.telework ? (
          <View style={styles.timeLine}>
            {time ? <Text style={[styles.dayTime, { color: c.textSecondary }]}>{time}</Text> : null}
            {day.telework ? <Icon name="home" size={14} tintColor={c.textSecondary} /> : null}
          </View>
        ) : null}
        {detail && !quiet ? <Text style={[styles.detail, { color: c.textSecondary }]}>{detail}</Text> : null}
      </View>
      {quiet ? null : (
        <View style={styles.dayRight}>
          {/* コピー元の行は、右の欄に印だけを出す（時刻を 2 行に折らない） */}
          {source ? (
            <Badge text="コピー元" tone="ok" />
          ) : missing ? (
            <Badge text={value} tone="stop" />
          ) : (
            <Text style={[styles.dayValue, { color: notYet ? c.textSecondary : toneColor(day.tone, c) }]} numberOfLines={1}>
              {notYet ? '—' : value}
            </Text>
          )}
          {day.overApplyMissing && !source ? <Text style={[styles.dayWarn, { color: c.developing.text }]}>要申請</Text> : null}
        </View>
      )}
      {onPress && !select && !quiet ? <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.textSecondary} /> : null}
    </View>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} accessibilityState={select ? { disabled: !source } : undefined}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={picking && !source ? 'checkbox' : 'button'}
      accessibilityState={picking && !source ? { checked } : undefined}
      accessibilityHint={source ? '押すとコピー元を選び直します' : undefined}
      accessibilityLabel={spoken}
      style={({ pressed }) => pressed && { backgroundColor: c.pressed }}
    >
      {body}
    </Pressable>
  );
}

/** まとめて残業申請で日を選んでいるあいだ、画面の下に出す帯: やめる・選んだ日でまとめて残業申請の画面へ進む */
function OverBar({ picked, onCancel, onNext }: { picked: string[]; onCancel: () => void; onNext: () => void }) {
  const c = useColors();
  const count = picked.length;
  return (
    <View style={styles.pasteBar}>
      <Text style={[styles.pasteText, { color: c.text, backgroundColor: c.card, borderColor: c.separator }]} accessibilityLiveRegion="polite">
        申請する日付を選択
      </Text>
      <View style={styles.pasteButtons}>
        <Button title="キャンセル" kind="secondary" onPress={onCancel} />
        <View style={styles.grow}>
          <Button
            title={count > 0 ? `次へ（${count}件）` : '次へ'}
            disabled={count === 0}
            onPress={() => {
              router.push({ pathname: '/tims/apply/over', params: { dates: picked.join(',') } });
              onNext();
            }}
          />
        </View>
      </View>
    </View>
  );
}

/** 一括コピーのあいだ、画面の下に出す帯: いまの段（コピー元を選ぶ・コピー先を選ぶ）と、キャンセル・登録 */
function PasteBar({ paste, data, viewer, today, onCancel, onDone }: { paste: Paste; data: AttendanceMonth; viewer: Viewer; today: string; onCancel: () => void; onDone: () => void }) {
  const c = useColors();
  const session = useSignedInSession();
  const withSession = useWithSession();
  const { busy, run, guard } = useWrite();
  const count = paste.picked.length;
  const register = async () => {
    const from = paste.from;
    if (!from || count === 0) return;
    const list = paste.picked.map(shortDate).join('、');
    const overwrite = data.days.filter((d) => d.registered && paste.picked.includes(d.date)).length;
    const note = overwrite > 0 ? `\n登録済みの${overwrite}件は上書きされます（備考は保持されます）。` : '';
    if (!(await confirm('一括コピー', `${shortDate(from)}の内容を${list}に登録します。${note}`, '登録する'))) return;
    let results: PasteResult[] = [];
    const ok = await run('一括コピー', async () => {
      results = await pasteDays(session, data.person.empNo, from, paste.picked, today, viewer, (work) => withSession(work));
    });
    if (!ok) return;
    const failed = results.filter((r) => r.error);
    const done = results.length - failed.length;
    await notify(
      '一括コピー',
      failed.length === 0
        ? `${done}件登録しました。`
        : [done > 0 ? `${done}件登録しました。` : '', ['次の日付は登録できませんでした。', ...failed.map((r) => `${shortDate(r.date)}  ${r.error}`)].join('\n')].filter(Boolean).join('\n\n'),
    );
    onDone();
  };
  return (
    <View style={styles.pasteBar}>
      <Text style={[styles.pasteText, { color: c.text, backgroundColor: c.card, borderColor: c.separator }]} accessibilityLiveRegion="polite">
        {paste.from === null ? 'コピー元の日付を選択' : 'コピー先の日付を選択'}
      </Text>
      <View style={styles.pasteButtons}>
        <Button title="キャンセル" kind="secondary" onPress={onCancel} disabled={busy} />
        {paste.from !== null ? (
          <View style={styles.grow}>
            <Button title={count > 0 ? `登録（${count}件）` : '登録'} onPress={guard(register)} busy={busy} disabled={count === 0} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  totals: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  total: { flex: 1, gap: 2 },
  totalLabel: { fontSize: 12 },
  totalValue: { fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  totalsNote: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 20, paddingHorizontal: 4 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderRadius: sizes.cardRadius },
  pressed: { opacity: 0.7 },
  bannerText: { flex: 1, fontSize: 15, fontWeight: '500' },
  bannerAction: { fontSize: 15, fontWeight: '600' },
  dayRow: { minHeight: 50, paddingLeft: 16, paddingRight: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  quietRow: { minHeight: 34, paddingLeft: 16, paddingRight: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dimmed: { opacity: 0.35 },
  dayDate: { width: 84, fontSize: 16, fontVariant: ['tabular-nums'] },
  quietDate: { width: 84, fontSize: 13, fontVariant: ['tabular-nums'] },
  quietText: { fontSize: 13 },
  bold: { fontWeight: '700' },
  grow: { flex: 1, gap: 2 },
  timeLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dayTime: { fontSize: 14, fontVariant: ['tabular-nums'] },
  detail: { fontSize: 12, lineHeight: 16 },
  dayRight: { alignItems: 'flex-end', gap: 2, maxWidth: '45%' },
  dayValue: { fontSize: 16, fontWeight: '500', fontVariant: ['tabular-nums'] },
  dayWarn: { fontSize: 11 },
  buttons: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end', marginTop: 8 },
  pasteBar: { gap: 8 },
  // 帯は一覧の上に浮くので、文は地を敷いて読めるようにする
  pasteText: {
    alignSelf: 'center',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  pasteButtons: { flexDirection: 'row', gap: 12, alignItems: 'center' },
});
