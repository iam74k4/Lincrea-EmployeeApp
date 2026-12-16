// Walk the Talk の歩数入力（1 週 7 日）。保存はページと同じく 7 日ぶんをまとめて書く（未来の日も、打っていなければ 0）。
// 打てるのは、その週の期限の日まで（ページと同じく端末の今日で決める）。過ぎたら読むだけ。
// 端末の歩数の記録（ヘルスケア・ヘルスコネクト）が使えるときは、今日までの日に、欄の数より多い歩数を入れる（保存は人が押す）。
// 保存していない変更があるまま戻ろうとすると、ページの「閉じる」と同じく知らせて止める（捨てて戻ることもできる。useUnsavedGuard）。
import { useEffect, useRef, useState } from 'react';

import { Button, Field, Loaded, Note, Row, Screen, Section } from '../../components/ui/kit';
import { notify, useWrite } from '../../components/ui/useWrite';
import { useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { todayString } from '../../core/clock';
import type { WalkGoal, WalkStep } from '../../models/walk';
import { healthAvailable, healthSourceName, stepsOn } from '../../platform/health';
import { useSignedInSession } from '../../session/SessionContext';
import { canEnterSteps, comma, daysOfWeek, progressOf, stepsOfText, type WalkWeek } from '../../walk/walkRules';
import { loadWalkCalendar, saveSteps } from '../../walk/walkSource';
import { shortDate } from './WalkCalendarScreen';
import { ProgressBar } from './ProgressBar';

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

export function WalkWeekScreen({ week }: { week: WalkWeek }) {
  const session = useSignedInSession();
  const today = todayString();
  const data = useServerData((signal) => loadWalkCalendar(session, today, { signal }), [session, week.week]);
  // 読めたら、入力の画面（保存のボタンを下に固定するので、画面ごと Entry が持つ）
  if (data.data) return <Entry week={week} today={today} steps={data.data.steps} goals={data.data.goals} />;
  return (
    <Screen>
      <Loaded data={data.data} failure={data.failure} loading={data.loading} onRetry={data.reload}>
        {() => null}
      </Loaded>
    </Screen>
  );
}

function Entry({ week, today, steps, goals }: { week: WalkWeek; today: string; steps: WalkStep[]; goals: WalkGoal[] }) {
  const session = useSignedInSession();
  const days = daysOfWeek(week);
  const editable = canEnterSteps(week, today);
  const goal = goals.find((g) => g.week === week.week)?.stepsGoal ?? 0;
  const [values, setValues] = useState(() =>
    days.map((d) => {
      const row = steps.find((s) => s.date === d);
      // 先の日の 0 は、7 日まとめて書いたときの空き。打っていない欄として「—」を出す（歩数の記録と同じ）
      return row && !(d > today && row.steps === 0) ? String(row.steps) : '';
    }),
  );
  const [dirty, setDirty] = useState(false);
  const { leave } = useUnsavedGuard(dirty);
  const [healthNote, setHealthNote] = useState('');
  const { busy, run } = useWrite();
  const typing = useRef<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  // 手で打った欄（端末の歩数で書き換えない。読み終わる前に打ち終えた欄も）
  const touched = useRef(new Set<number>());
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  // 端末の歩数を、今日までの日に入れる（欄の数より多い日だけ。打っている欄には入れない）
  useEffect(() => {
    if (!editable || !healthAvailable()) return;
    let canceled = false;
    (async () => {
      const past = days.map((d, i) => ({ d, i })).filter(({ d }) => d <= today);
      const read = await Promise.all(past.map(({ d }) => stepsOn(d)));
      if (canceled) return;
      const filled: string[] = [];
      let found = false;
      const next = [...valuesRef.current];
      past.forEach(({ d, i }, k) => {
        const n = read[k];
        if (n === null) return;
        if (n > 0) found = true;
        if (typing.current === i || touched.current.has(i)) return;
        if (n > stepsOfText(next[i])) {
          next[i] = String(n);
          filled.push(shortDate(d));
        }
      });
      if (filled.length) setValues(next);
      const source = healthSourceName();
      if (filled.length) {
        setDirty(true);
        setHealthNote(`${source}の歩数を入れました（${filled.join('・')}）。「保存」で登録します。`);
      } else if (!found) setHealthNote(`${source}に、この週の歩数がありませんでした。`);
    })();
    return () => {
      canceled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに 1 回
  }, []);

  const numbers = values.map((v) => stepsOfText(v));
  const total = numbers.reduce((s, n) => s + n, 0);

  const save = async () => {
    const ok = await run('保存できませんでした', () => saveSteps(session, week.week, days, numbers));
    if (!ok) return;
    await notify('完了', '歩数を保存しました。');
    leave();
  };

  const footer = editable ? <Button title="保存" onPress={save} busy={busy} disabled={!dirty} /> : null;

  return (
    <Screen footer={footer}>
      <Section title={`第${week.week}週 ${shortDate(week.from)}〜${shortDate(week.to)}`} footer={editable ? `${shortDate(week.entryUntil)}まで入力できます。` : '入力の期限を過ぎたので、見るだけです。'}>
        {days.map((d, i) => (
          <Field
            key={d}
            first={i === 0}
            label={`${shortDate(d)}(${WEEKDAYS[i]})`}
            // 打っていない欄は 3 桁ごとにカンマ（打つときはカンマなしの数）
            value={focused === i || values[i] === '' ? values[i] : comma(stepsOfText(values[i]))}
            editable={editable && !busy}
            keyboardType="number-pad"
            placeholder={d > today ? '—' : '0'}
            unit="歩"
            maxLength={7}
            onFocus={() => {
              typing.current = i;
              setFocused(i);
            }}
            onBlur={() => {
              typing.current = null;
              setFocused(null);
              // 数字だけにして、上限にそろえる（ページの数の欄と同じ）
              setValues((now) => now.map((v, k) => (k === i && v !== '' ? String(stepsOfText(v)) : v)));
            }}
            onChangeText={(text) => {
              touched.current.add(i);
              setValues((now) => now.map((v, k) => (k === i ? text.replace(/[^0-9]/g, '') : v)));
              setDirty(true);
            }}
          />
        ))}
      </Section>
      {healthNote ? <Note text={healthNote} /> : null}
      <Section>
        <Row first label="今週の合計" value={`${comma(total)}歩`} />
        <Row label="今週の目標（1日）" value={`${comma(goal)}歩`} />
        <ProgressBar percent={progressOf(total, goal)} />
      </Section>
    </Screen>
  );
}

