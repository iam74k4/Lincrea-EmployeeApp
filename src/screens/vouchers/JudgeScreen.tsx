// 判定: 承認する申請の中身を見て、承認か差し戻しを選ぶ。差し戻しは判定コメントが要る（200 文字まで。Web 版と同じ）。
// もう判定した申請（ほかの端末で判定した など）は、判定の押し手を出さない。
import { Stack } from 'expo-router';
import { useState } from 'react';

import { Button, Empty, Screen, Section, TextArea } from '../../components/ui/kit';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';
import { useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import type { Judgment, VoucherApply } from '../../models/vouchers';
import { useSignedInSession } from '../../session/SessionContext';
import { judgmentProblem, yen } from '../../vouchers/voucherRules';
import { judgeApply, loadApply } from '../../vouchers/vouchersSource';
import { AmountHead, ApplyBody, MyPart, Pair, StatusBadge, stepName, VouchersLoaded, VouchersNote } from './voucherParts';

const TITLE = '判定';
const INPUT_ERROR = '入力項目エラー';

export function JudgeScreen({ id }: { id: string }) {
  const session = useSignedInSession();
  // 領収書を出すので、切り替え画面に写さない
  usePrivacyScreen('vouchers-judge');
  const one = useServerData(async (signal) => ({ a: await loadApply(session, id, { signal }) }), [session, id]);
  const a = one.data?.a ?? null;
  if (a?.myTurn) return <JudgeForm a={a} />;
  return (
    <Screen refreshing={one.refreshing} onRefresh={one.refresh}>
      <Stack.Screen options={{ title: '申請の判定' }} />
      <VouchersNote />
      <VouchersLoaded data={one.data} failure={one.failure} loading={one.loading} onRetry={one.reload}>
        {({ a: found }) =>
          found ? (
            <>
              <Empty text="この申請は、すでに判定されています。" />
              <AmountHead label="金券使用額" amount={found.amount}>
                <StatusBadge status={found.status} />
              </AmountHead>
              <ApplyBody a={found} />
            </>
          ) : (
            <Empty text="申請が見つかりませんでした。" />
          )
        }
      </VouchersLoaded>
    </Screen>
  );
}

function JudgeForm({ a }: { a: VoucherApply }) {
  const session = useSignedInSession();
  const [comment, setComment] = useState('');
  const { leave } = useUnsavedGuard(comment !== '');
  const { busy, run, guard } = useWrite();

  const judge = (judgment: Judgment) => async () => {
    const problem = judgmentProblem(judgment, comment);
    if (problem) return notify(INPUT_ERROR, problem);
    const approve = judgment === 'approve';
    const what = [`${a.applicant.name}さん　${a.usage}　${yen(a.amount)}円`, a.myStep ? `判定: ${stepName(a.myStep)}` : null, a.myShare !== null ? `あなたへの配分: ${yen(a.myShare)}円` : null]
      .filter(Boolean)
      .join('\n');
    if (!(await confirm(TITLE, `以下の申請を${approve ? '承認' : '差し戻し'}しますか？\n\n${what}`, approve ? '承認する' : '差し戻す', !approve))) return;
    if (await run(TITLE, () => judgeApply(session, a.id, judgment, comment))) {
      await notify(TITLE, approve ? '承認しました。' : '差し戻しました。');
      leave();
    }
  };

  return (
    <Screen
      footer={
        <Pair>
          <Button title="差し戻し" kind="destructive" onPress={guard(judge('reject'))} busy={busy} />
          <Button title="承認" onPress={guard(judge('approve'))} disabled={busy} />
        </Pair>
      }
    >
      <Stack.Screen options={{ title: '申請の判定' }} />
      <VouchersNote />
      <AmountHead label="金券使用額" amount={a.amount}>
        <StatusBadge status={a.status} />
      </AmountHead>
      <MyPart a={a} />
      <ApplyBody a={a} />
      <Section title="判定コメント" footer="差し戻すときは、理由を入力してください。">
        <TextArea label="判定コメント" value={comment} onChangeText={setComment} placeholder="承認するときは任意" maxLength={200} />
      </Section>
    </Screen>
  );
}
