// 金券をわたす: 相手を選び（探すシートで何人でもまとめて）、相手ごとに、有効期限ごとの金額を入れる。メッセージを添えられる。
// 所有金券の欄に、わたしたあとの残りをすぐに出す。足りなければ、わたさない。
import { useCallback, useState } from 'react';

import { Button, Field, Row, Screen, Section, TextArea } from '../../components/ui/kit';
import { SearchField } from '../../components/ui/pickers';
import { dateLabel } from '../../core/calendar';
import { useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { useColors } from '../../core/theme';
import type { TransferDraft, VoucherLot, VoucherPerson } from '../../models/vouchers';
import { useSignedInSession } from '../../session/SessionContext';
import { amountOf, recipientProblem, remainingAfter, transferProblem, transferTotal, yen } from '../../vouchers/voucherRules';
import { giveVouchers, loadVoucherFormBase, searchVoucherPeople, type VoucherFormBase } from '../../vouchers/vouchersSource';
import { foundPeople, PEOPLE_HINT, TextButton, VouchersLoaded, VouchersNote } from './voucherParts';

const TITLE = '金券をわたす';
const INPUT_ERROR = '入力項目エラー';

export function GiveScreen() {
  const session = useSignedInSession();
  const base = useServerData((signal) => loadVoucherFormBase(session, { signal }), [session]);
  if (base.data) return <GiveForm base={base.data} />;
  return (
    <Screen>
      <VouchersLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => null}
      </VouchersLoaded>
    </Screen>
  );
}

/** 入力中の相手（金額は、打った字のまま持つ。lots と同じ並び） */
type Entry = { person: VoucherPerson; texts: string[] };

function draftOf(entries: readonly Entry[], message: string): TransferDraft {
  return { recipients: entries.map((e) => ({ person: e.person, amounts: e.texts.map((t) => amountOf(t) ?? 0) })), message };
}

/** 'YYYY-MM-DD' →「2027/1/31」（年の違う同じ日の期限を見分けられるよう、年も出す） */
const shortDate = (day: string) => `${day.slice(0, 4)}/${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

function GiveForm({ base }: { base: VoucherFormBase }) {
  const session = useSignedInSession();
  const c = useColors();
  const lots: readonly VoucherLot[] = base.lots;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState('');
  const { leave } = useUnsavedGuard(entries.length > 0 || message !== '');
  const { busy, run, guard } = useWrite();
  const draft = draftOf(entries, message);
  const total = transferTotal(draft);
  const left = remainingAfter(lots, draft);

  // 選んである相手は、選ぶ欄に出さない（Web 版と同じ）
  const chosen = entries.map((e) => e.person.id).join(',');
  const search = useCallback(
    async (text: string) => foundPeople(await searchVoucherPeople(session, text, { exclude: chosen.split(',') }), base.me),
    [session, chosen, base.me],
  );

  // 相手は、探すシートでまとめて選ぶ（自分と、もう入っている人は探す欄に出ないが、念のため確かめる）
  const add = (people: VoucherPerson[]) => {
    const problem = people.map((person) => recipientProblem(person, base.me, draft)).find(Boolean);
    if (problem) return void notify(INPUT_ERROR, problem);
    setEntries((list) => [...list, ...people.filter((p) => !list.some((e) => e.person.id === p.id)).map((person) => ({ person, texts: lots.map(() => '') }))]);
  };
  const setText = (who: string, i: number, text: string) =>
    setEntries((list) => list.map((e) => (e.person.id === who ? { ...e, texts: e.texts.map((t, j) => (j === i ? text.replace(/[^\d０-９,]/g, '') : t)) } : e)));
  const remove = (who: string) => setEntries((list) => list.filter((e) => e.person.id !== who));

  const give = async () => {
    if (entries.some((e) => e.texts.some((t) => t !== '' && amountOf(t) === null))) return notify(INPUT_ERROR, '金額は数値を入力してください。');
    const problem = transferProblem(draft, lots);
    if (problem) return notify(INPUT_ERROR, problem);
    const what = draft.recipients.map((r) => `${r.person.name}さん　${yen(r.amounts.reduce((a, n) => a + n, 0))}円`).join('\n');
    if (!(await confirm(TITLE, `以下の内容で金券をわたしますか？\n\n${what}\n\n合計 ${yen(total)}円`, 'わたす'))) return;
    if (await run(TITLE, () => giveVouchers(session, draft, lots))) {
      await notify(TITLE, '金券をわたしました。');
      leave();
    }
  };

  return (
    <Screen footer={<Button title={total > 0 ? `${yen(total)}円をわたす` : 'わたす'} onPress={guard(give)} busy={busy} disabled={total === 0} />}>
      <VouchersNote />
      <Section title="所有金券" footer="わたしたあとの残りを表示しています。">
        {lots.map((lot, i) => (
          <Row
            key={lot.expire}
            first={i === 0}
            label={`有効期限 ${dateLabel(lot.expire)}`}
            value={`${yen(left[i])}円`}
            tint={left[i] < 0 ? c.danger : undefined}
            detail={left[i] < 0 ? `${yen(-left[i])}円足りません` : `所有 ${yen(lot.amount)}円`}
          />
        ))}
      </Section>
      {entries.map((e, n) => (
        <Section
          key={e.person.id}
          title={`わたす相手 ${n + 1}`}
          trailing={<TextButton title="外す" destructive spoken={`${e.person.name}さんを、わたす相手から外す`} onPress={() => remove(e.person.id)} />}
        >
          <Row first label={e.person.name} detail={e.person.dept} />
          {lots.map((lot, i) => (
            <Field
              key={lot.expire}
              label={`期限 ${shortDate(lot.expire)} の金券`}
              value={e.texts[i]}
              onChangeText={(t) => setText(e.person.id, i, t)}
              keyboardType="number-pad"
              placeholder="0"
              unit="円"
              maxLength={9}
              accessibilityLabel={`${e.person.name}さんにわたす、有効期限 ${dateLabel(lot.expire)} の金券の金額`}
            />
          ))}
        </Section>
      ))}
      <Section title={entries.length === 0 ? 'わたす相手' : undefined} footer="複数の相手に一度にわたせます。相手ごとに、有効期限ごとの金額を入力してください。">
        <SearchField first label={entries.length === 0 ? '相手を選択' : '相手を追加'} value="" search={search} onPickMany={add} hint={PEOPLE_HINT} />
      </Section>
      <Section title="メッセージ">
        <TextArea label="メッセージ" value={message} onChangeText={setMessage} placeholder="任意（相手に表示されます）" maxLength={200} />
      </Section>
    </Screen>
  );
}
