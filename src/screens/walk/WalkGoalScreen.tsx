// Walk the Talk の目標歩数の設定: 4 週の 1 日の目標。期限（その週の決まった日の 23:59 まで）を過ぎた週は変えられない。
// 保存はページと同じく 4 週ぶんを書く（期限を過ぎた週も、前の値のまま書き直す）。どれかが 0（空を含む）なら保存しない。
// 係数は、保存のときに係数の表を読んで決める（ページと同じ）。
// 保存していない変更があるまま戻ろうとしたら、捨ててよいか聞く（useUnsavedGuard。保存したあとは聞かない）。
import { useState } from 'react';
import { Alert } from 'react-native';

import { Button, Field, Loaded, Row, Screen, Section } from '../../components/ui/kit';
import { notify, useWrite } from '../../components/ui/useWrite';
import { useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import type { WalkGoal } from '../../models/walk';
import { useSignedInSession } from '../../session/SessionContext';
import { BONUS_TABLE, canChangeGoal, comma, GOAL_MAX, STANDARD_GOAL, stepsOfText, WALK_WEEKS } from '../../walk/walkRules';
import { loadWalkGoals, saveGoals } from '../../walk/walkSource';
import { shortDate } from './WalkCalendarScreen';

const ZERO = '目標歩数0歩は登録できません';

export function WalkGoalScreen() {
  const session = useSignedInSession();
  const data = useServerData((signal) => loadWalkGoals(session, { signal }), [session]);
  if (data.data) return <Goals goals={data.data} />;
  return (
    <Screen>
      <Loaded data={data.data} failure={data.failure} loading={data.loading} onRetry={data.reload}>
        {() => null}
      </Loaded>
    </Screen>
  );
}

function Goals({ goals }: { goals: WalkGoal[] }) {
  const session = useSignedInSession();
  const now = new Date();
  const [values, setValues] = useState(() => WALK_WEEKS.map((w) => {
    const g = goals.find((x) => x.week === w.week);
    return g ? String(g.stepsGoal) : '';
  }));
  const [dirty, setDirty] = useState(false);
  const [focused, setFocused] = useState<number | null>(null);
  useUnsavedGuard(dirty);
  const { busy, run } = useWrite();
  const anyOpen = WALK_WEEKS.some((w) => canChangeGoal(w, now));

  const save = async () => {
    const steps = values.map((v) => stepsOfText(v, GOAL_MAX));
    if (steps.some((s) => s === 0)) {
      Alert.alert('入力エラー', ZERO);
      return;
    }
    const ok = await run('保存処理に失敗しました。', () => saveGoals(session, steps));
    if (!ok) return;
    setDirty(false);
    await notify('完了', '目標歩数を保存しました。');
  };

  return (
    <Screen footer={anyOpen ? <Button title="保存" onPress={save} busy={busy} disabled={!dirty} /> : null}>
      {/* どの週も期限を過ぎたときは、そのことを下に 1 回だけ言う（行ごとには言わない） */}
      <Section title="1日の目標歩数" footer={anyOpen ? 'それぞれの週の目標は、かっこの日の 23:59 まで変えられます。' : '今回の期間の目標は、どの週も変更の期限を過ぎました。'}>
        {WALK_WEEKS.map((w, i) => {
          const label = `${shortDate(w.from)}〜${shortDate(w.to)}`;
          if (!canChangeGoal(w, now)) {
            const n = stepsOfText(values[i], GOAL_MAX);
            return <Row key={w.week} first={i === 0} label={label} detail={anyOpen ? `変更期限（${shortDate(w.goalUntil)}）を過ぎています` : undefined} value={values[i] ? `${comma(n)}歩` : '未設定'} />;
          }
          return (
            <Field
              key={w.week}
              first={i === 0}
              label={`${label}（${shortDate(w.goalUntil)}まで）`}
              value={focused === i || values[i] === '' ? values[i] : comma(stepsOfText(values[i], GOAL_MAX))}
              editable={!busy}
              onFocus={() => setFocused(i)}
              keyboardType="number-pad"
              placeholder="0"
              unit="歩"
              maxLength={15}
              onChangeText={(text) => {
                setValues((now) => now.map((v, k) => (k === i ? text.replace(/[^0-9]/g, '') : v)));
                setDirty(true);
              }}
              onBlur={() => {
                setFocused(null);
                if (values[i] !== '' && stepsOfText(values[i], GOAL_MAX) === 0) Alert.alert('入力エラー', ZERO);
              }}
            />
          );
        })}
      </Section>
      <Section title="厚生労働省による基準目標歩数">
        <Row first label="1日" value={`${comma(STANDARD_GOAL)}歩`} />
      </Section>
      <Section title="目標歩数と係数">
        {BONUS_TABLE.map((b, i) => (
          <Row key={b.range} first={i === 0} label={b.range} value={b.bonus} />
        ))}
      </Section>
    </Screen>
  );
}
