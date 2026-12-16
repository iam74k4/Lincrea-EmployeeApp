// 健康診断の入力の画面: 予約登録・受診登録・配偶者受診登録。確かめと書く値は今のページと同じ（src/health/healthRules.ts）。
import { router } from 'expo-router';
import { Children, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Badge, Button, Empty, Field, Loaded, Note, Row, Screen, Section } from '../../components/ui/kit';
import { DateField, SelectField } from '../../components/ui/pickers';
import { dateLabel } from '../../core/calendar';
import { useOpenedDay, useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import { AGENCIES, COURSES, fixedAgencyName, reservationLocked, resultActions, spouseActions, withinPeriod } from '../../health/healthRules';
import {
  cancelReservation,
  cancelResult,
  cancelSpouse,
  loadCheckupForm,
  submitReservation,
  submitResult,
  submitSpouse,
  type FormKind,
  type ReservationDraft,
  type ResultDraft,
  type SpouseDraft,
} from '../../health/healthSource';
import type { AgencyKind, CheckupForm } from '../../models/health';
import { useSignedInSession } from '../../session/SessionContext';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';

/** 画面のもとの行を読み、所属か健診の行がなければ、その旨を出す */
function useCheckupForm(year: string, kind: FormKind) {
  const session = useSignedInSession();
  // 読むのは開いた日で（入力の途中で日付が変わっても、読み直して入力を消さない）。確かめと書き込みには、いまの日を渡す
  const opened = useOpenedDay();
  const state = useServerData((signal) => loadCheckupForm(session, year, kind, opened, { signal }), [session, year, kind, opened]);
  return { ...state, session: session, today: todayString() };
}

type FormState = ReturnType<typeof useCheckupForm>;

/** 読めた行があれば ready(form) に任せる（入力の画面を出す）。なければ、読み込み中・失敗・「データがない」を出す */
function FormFrame({ state, ready }: { state: FormState; ready: (form: CheckupForm) => ReactNode }) {
  if (state.data?.status === 'ok') return <>{ready(state.data.form)}</>;
  return (
    <Screen refreshing={state.refreshing} onRefresh={state.refresh}>
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {(load) => (
          <Empty
            text={
              load.status === 'noPerson'
                ? '社員情報データが登録されていません。\n人事総務本部にご確認ください。'
                : 'あなたの健診予約・受診データが登録されていません。\n人事総務本部にご確認ください。'
            }
          />
        )}
      </Loaded>
    </Screen>
  );
}

/** 読み直したら、入力を読み直した値で始め直す（key に使う） */
/** 開いたときから入力を変えたか（変えたまま戻ろうとしたら、捨ててよいか聞く） */
function changed<T>(draft: T, initial: T): boolean {
  return JSON.stringify(draft) !== JSON.stringify(initial);
}

function stamp(form: CheckupForm): string {
  return JSON.stringify(form.checkup);
}

function FormScreen({ state, footer, children }: { state: FormState; footer: ReactNode; children: ReactNode }) {
  return (
    <Screen refreshing={state.refreshing} onRefresh={state.refresh} footer={footer}>
      {/* 引いて読み直したときの失敗（前の中身は出したまま、上に知らせる） */}
      <Loaded data={state.data} failure={state.failure} loading={false} onRetry={state.reload}>
        {() => children}
      </Loaded>
    </Screen>
  );
}

function PersonSection({ form }: { form: CheckupForm }) {
  return (
    <Section title={`${form.checkup.year}年度`}>
      <Row first label="受診者" value={form.person.name} />
      <Row label="所属部署" value={[form.person.honbuName, form.person.deptName].filter(Boolean).join('\n')} />
    </Section>
  );
}

/** 健診機関の種別と名前（直営なら名前は決まる） */
function AgencyFields({
  kind,
  name,
  onKind,
  onName,
  disabled,
}: {
  kind: AgencyKind;
  name: string;
  onKind: (kind: Exclude<AgencyKind, ''>) => void;
  onName: (name: string) => void;
  disabled: boolean;
}) {
  const fixed = fixedAgencyName(kind);
  return (
    <>
      <SelectField label="健診機関種別" value={kind} options={AGENCIES} onChange={onKind} disabled={disabled} />
      {fixed !== null || disabled ? (
        <Row label="健診機関名" value={name || '—'} />
      ) : (
        <Field label="健診機関名" value={name} onChangeText={onName} maxLength={100} />
      )}
    </>
  );
}

/** 足りない入力があれば知らせて false */
async function checkMissing(title: string, fields: Record<string, string>): Promise<boolean> {
  const lack = Object.entries(fields)
    .filter(([, v]) => !v.trim())
    .map(([k]) => k);
  if (lack.length === 0) return true;
  await notify(title, `${lack.join('・')}を入力してください。`);
  return false;
}

/** 下の帯のボタン（1つか2つを横に並べる） */
function Buttons({ children }: { children: ReactNode }) {
  return <View style={styles.buttons}>{Children.map(children, (child) => (child ? <View style={styles.button}>{child}</View> : null))}</View>;
}

// ─── 予約登録 ───────────────────────────────────────────

export function ReservationScreen({ year }: { year: string }) {
  usePrivacyScreen('health-reserve');
  const state = useCheckupForm(year, 'reserve');
  return <FormFrame state={state} ready={(form) => <Reservation key={stamp(form)} form={form} state={state} />} />;
}

function Reservation({ form, state }: { form: CheckupForm; state: FormState }) {
  const c = form.checkup;
  const [initial] = useState<ReservationDraft>(() => ({
    course: c.course,
    dueDate: c.dueDate,
    agencyKind: c.reserveAgencyKind,
    agencyName: c.reserveAgencyName,
  }));
  const [draft, setDraft] = useState(initial);
  const { leave } = useUnsavedGuard(changed(draft, initial));
  const { busy, run, guard } = useWrite();
  const locked = reservationLocked(c);
  const title = '健診予約';

  const save = async (mode: 'new' | 'update') => {
    if (
      !(await checkMissing(title, {
        健診種別: draft.course,
        健診予定日: draft.dueDate,
        健診機関名: draft.agencyName,
      }))
    )
      return;
    if (!withinPeriod(draft.dueDate, form.period)) return notify(title, '受診予定日が健診対象年度外です。');
    if (mode === 'update' && draft.course === c.course && draft.dueDate === c.dueDate && draft.agencyName === c.reserveAgencyName) {
      return notify(title, '登録内容が更新されていません。');
    }
    if (!(await confirm(title, mode === 'new' ? '受診予約を登録しますか？' : '受診予約を更新しますか？'))) return;
    if (await run(title, () => submitReservation(state.session, form, draft, mode, state.today))) {
      await notify(title, 'データを保存しました');
      leave();
    }
  };
  const cancel = async () => {
    if (!(await confirm(title, '受診予約を取り消しますか？', '取り消す', true))) return;
    if (await run(title, () => cancelReservation(state.session, form, state.today))) {
      await notify(title, '予約を取り消しました');
      leave();
    }
  };

  const footer = locked ? null : !c.reserved ? (
    <Button title="予約登録" onPress={guard(() => save('new'))} busy={busy} />
  ) : (
    <Buttons>
      <Button title="予約取消" kind="destructive" onPress={guard(cancel)} disabled={busy} />
      <Button title="予約更新" onPress={guard(() => save('update'))} busy={busy} />
    </Buttons>
  );

  return (
    <FormScreen state={state} footer={footer}>
      <PersonSection form={form} />
      <Section
        title="予約情報"
        footer={locked ? '受診済みのため、予約は変えられません。' : undefined}
      >
        <Row first label="状態" trailing={<Badge text={c.reserved ? '予約済み' : '未予約'} tone={c.reserved ? 'ok' : 'wait'} />} />
        <SelectField label="健診種別" value={draft.course} options={COURSES} onChange={(course) => setDraft({ ...draft, course })} disabled={locked} />
        <DateField
          label="健診予定日"
          value={draft.dueDate}
          onChange={(dueDate) => setDraft({ ...draft, dueDate })}
          min={form.period?.start}
          max={form.period?.end}
          disabled={locked}
        />
        <AgencyFields
          kind={draft.agencyKind}
          name={draft.agencyName}
          disabled={locked}
          onKind={(agencyKind) =>
            setDraft({
              ...draft,
              agencyKind,
              agencyName: fixedAgencyName(agencyKind) ?? '',
            })
          }
          onName={(agencyName) => setDraft({ ...draft, agencyName })}
        />
      </Section>
    </FormScreen>
  );
}

// ─── 受診登録 ───────────────────────────────────────────

function initialResult(form: CheckupForm): ResultDraft {
  const c = form.checkup;
  if (c.checkedUp)
    return {
      checkupDate: c.checkupDate,
      agencyKind: c.agencyKind,
      agencyName: c.agencyName,
      reported: c.reported,
    };
  // まだ受診していなければ、予約の日と健診機関で始める（直営なら結果票の提出は「未」。ページと同じ）
  const direct = c.reserveAgencyKind === '1' || c.reserveAgencyKind === '2';
  return {
    checkupDate: c.checkupDate || c.dueDate,
    agencyKind: c.reserveAgencyKind,
    agencyName: c.reserveAgencyName,
    reported: direct ? '0' : c.reported,
  };
}

export function ResultScreen({ year }: { year: string }) {
  usePrivacyScreen('health-result');
  const state = useCheckupForm(year, 'result');
  return <FormFrame state={state} ready={(form) => <Result key={stamp(form)} year={year} form={form} state={state} />} />;
}

function Result({ year, form, state }: { year: string; form: CheckupForm; state: FormState }) {
  const c = form.checkup;
  const [initial] = useState<ResultDraft>(() => initialResult(form));
  const [draft, setDraft] = useState(initial);
  const { leave } = useUnsavedGuard(changed(draft, initial));
  const { busy, run, guard } = useWrite();
  const actions = resultActions(c);
  const title = '受診結果登録';
  const today = state.today;

  const save = async () => {
    if (
      !(await checkMissing(title, {
        受診日: draft.checkupDate,
        健診機関名: draft.agencyName,
      }))
    )
      return;
    if (!withinPeriod(draft.checkupDate, form.period)) return notify(title, '受診日が健診対象年度外です。');
    if (draft.checkupDate > today) return notify(title, '受診日が未来日付です。');
    const differs = c.dueDate !== draft.checkupDate || c.reserveAgencyName !== draft.agencyName;
    const question = differs ? '予約内容と受診結果（受診日、受診機関名）が違いますが、\n受診結果を登録しますか？' : '受診結果を登録しますか？';
    if (!(await confirm(title, question))) return;
    if (await run(title, () => submitResult(state.session, form, draft, today))) {
      await notify(title, 'データを保存しました');
      leave();
    }
  };
  const cancel = async () => {
    if (!c.checkedUp) return notify(title, '受診結果登録されていません。');
    if (c.reported === '2') return notify(title, '受診結果提出済みのため取り消しできません。');
    if (!(await confirm(title, '受診結果登録を取り消しますか？', '取り消す', true))) return;
    if (await run(title, () => cancelResult(state.session, form, today))) {
      await notify(title, '受診登録を取り消しました');
      leave();
    }
  };

  const footer =
    actions.save || actions.cancel ? (
      <Buttons>
        {actions.cancel ? <Button title="受診取消" kind="destructive" onPress={guard(cancel)} disabled={busy} /> : null}
        {actions.save ? <Button title={c.checkedUp ? '受診登録を更新' : '受診登録'} onPress={guard(save)} busy={busy} /> : null}
      </Buttons>
    ) : null;
  const courseText = COURSES.find((x) => x.value === c.course)?.label ?? '';

  return (
    <FormScreen state={state} footer={footer}>
      <PersonSection form={form} />
      <Section title="予約情報">
        <Row first label="健診種別" value={courseText || '—'} />
        <Row label="健診予定日" value={c.dueDate ? dateLabel(c.dueDate) : '—'} />
        <Row label="健診機関名" value={c.reserveAgencyName || '—'} />
      </Section>
      {!c.reserved ? (
        <>
          <Note text="健診予約が登録されていません。先に予約登録をしてください。" />
          {/* 予約の画面へ（この画面と入れ替えるので、戻ると健康診断の最初の画面） */}
          <Button title="予約登録へ" kind="secondary" onPress={() => router.replace({ pathname: '/health/reserve', params: { year } })} />
        </>
      ) : (
        <>
          <Note text="※受診日と受診した健診機関情報を登録してください。予約情報と異なる場合は予約登録画面より予約更新をお願いします。" />
          <Section
            title="受診情報"
            footer={actions.locked ? '受診結果票を提出済みのため、変えられません。' : undefined}
          >
            <Row first label="状態" trailing={<Badge text={c.checkedUp ? '受診済み' : '未受診'} tone={c.checkedUp ? 'ok' : 'wait'} />} />
            <DateField
              label="受診日"
              value={draft.checkupDate}
              onChange={(checkupDate) => setDraft({ ...draft, checkupDate })}
              min={form.period?.start}
              max={form.period && form.period.end < today ? form.period.end : today}
              disabled={actions.locked}
            />
            <AgencyFields
              kind={draft.agencyKind}
              name={draft.agencyName}
              disabled={actions.locked}
              onKind={(agencyKind) =>
                setDraft({
                  ...draft,
                  agencyKind,
                  agencyName: fixedAgencyName(agencyKind) ?? '',
                  reported: agencyKind === '3' ? '' : '0',
                })
              }
              onName={(agencyName) => setDraft({ ...draft, agencyName })}
            />
          </Section>
        </>
      )}
    </FormScreen>
  );
}

// ─── 配偶者受診登録 ─────────────────────────────────────

export function SpouseScreen({ year }: { year: string }) {
  usePrivacyScreen('health-spouse');
  const state = useCheckupForm(year, 'spouse');
  return <FormFrame state={state} ready={(form) => <Spouse key={stamp(form)} form={form} state={state} />} />;
}

function Spouse({ form, state }: { form: CheckupForm; state: FormState }) {
  const s = form.checkup.spouse;
  const [initial] = useState<SpouseDraft>(() => ({
    date: s.date,
    agencyKind: s.agencyKind,
    agencyName: s.agencyName,
    name: s.name,
  }));
  const [draft, setDraft] = useState(initial);
  const { leave } = useUnsavedGuard(changed(draft, initial));
  const { busy, run, guard } = useWrite();
  const actions = spouseActions(form.checkup);
  const title = '配偶者受診結果登録';
  const today = state.today;

  const save = async () => {
    if (
      !(await checkMissing(title, {
        受診日: draft.date,
        健診機関名: draft.agencyName,
      }))
    )
      return;
    if (!withinPeriod(draft.date, form.period)) return notify(title, '受診日が健診対象年度外です。');
    if (draft.date > today) return notify(title, '受診日が未来日付です。');
    if (!(await confirm(title, '配偶者受診結果を登録しますか？'))) return;
    if (await run(title, () => submitSpouse(state.session, form, draft, today))) {
      await notify(title, 'データを保存しました');
      leave();
    }
  };
  const cancel = async () => {
    if (!s.registered) return notify(title, '配偶者受診結果登録されていません。');
    if (!(await confirm(title, '配偶者受診結果登録を取り消しますか？', '取り消す', true))) return;
    if (await run(title, () => cancelSpouse(state.session, form, today))) {
      await notify(title, '配偶者の受診登録を取り消しました');
      leave();
    }
  };

  const footer =
    actions.save || actions.cancel ? (
      <Buttons>
        {actions.cancel ? <Button title="取消" kind="destructive" onPress={guard(cancel)} disabled={busy} /> : null}
        {actions.save ? <Button title="登録" onPress={guard(save)} busy={busy} /> : null}
      </Buttons>
    ) : null;

  return (
    <FormScreen state={state} footer={footer}>
      <PersonSection form={form} />
      <Section title="配偶者の受診" footer={actions.locked ? '精算済みのため、変えられません。' : undefined}>
        <Row first label="状態" trailing={<Badge text={s.registered ? '登録済み' : '未登録'} tone={s.registered ? 'ok' : 'wait'} />} />
        <Field label="配偶者の名前" value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} editable={!actions.locked} maxLength={60} />
        {s.dependent ? <Row label="ＴＪＫ扶養" value={s.dependent === '1' ? 'あり' : 'なし'} /> : null}
        <DateField
          label="受診日"
          value={draft.date}
          onChange={(date) => setDraft({ ...draft, date })}
          min={form.period?.start}
          max={form.period && form.period.end < today ? form.period.end : today}
          disabled={actions.locked}
        />
        <AgencyFields
          kind={draft.agencyKind}
          name={draft.agencyName}
          disabled={actions.locked}
          onKind={(agencyKind) =>
            setDraft({
              ...draft,
              agencyKind,
              agencyName: fixedAgencyName(agencyKind) ?? '',
            })
          }
          onName={(agencyName) => setDraft({ ...draft, agencyName })}
        />
      </Section>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1 },
});
