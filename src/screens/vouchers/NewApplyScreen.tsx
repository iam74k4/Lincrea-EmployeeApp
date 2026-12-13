// 金券精算申請の入力: 申請種別・基本情報・備考欄・領収書・被配分者・承認者。項目と文は L-Connec+ の Web 版にそろえる。
// 人数・リアル/オンライン・理由の欄は、Web 版と同じく、申請種別と利用区分で出し分ける（使用日が土日祝日の飲食・差入と、
// 本人のほかに被配分者がいない飲食・差入・レジャーは、理由の欄を出す）。
// 領収書は、見本では「追加」で作り物の領収書を足す（写真・ファイルの選択は、L-Connec+ につなぐときに作る）。
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Button, Field, Loaded, Row, Screen, Section, Segmented, TextArea } from '../../components/ui/kit';
import { DateField, SearchField, SelectField, type Found } from '../../components/ui/pickers';
import { useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import type { ApplyCategory, ApplyDraft, BankAccount, PeopleRange, VoucherPerson } from '../../models/vouchers';
import { Icon } from '../../platform/icons';
import { useSession } from '../../session/SessionContext';
import { amountOf, applyProblem, asksOnline, asksPeople, distributionTotal, MAX_RECEIPTS, needsDateReason, needsSoloReason, PEOPLE_RANGES, peopleLabel, totalOf, USAGES, yen } from '../../vouchers/voucherRules';
import { addReceipt, loadVoucherFormBase, searchVoucherPeople, submitApply, type VoucherFormBase } from '../../vouchers/vouchersSource';
import { ReceiptThumbs, TextButton, VouchersNote } from './voucherParts';

const TITLE = '金券精算申請';
const INPUT_ERROR = '入力項目エラー';

const CATEGORIES = [
  { key: '一般', label: '一般' },
  { key: '社内交際費', label: '社内交際費' },
] as const;

const ONLINE = [
  { key: 'real', label: 'リアル' },
  { key: 'online', label: 'オンライン' },
] as const;

export function NewApplyScreen() {
  const { session } = useSession();
  const base = useServerData((signal) => loadVoucherFormBase(session!, { signal }), [session]);
  if (base.data) return <ApplyForm base={base.data} />;
  return (
    <Screen>
      <Loaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => null}
      </Loaded>
    </Screen>
  );
}

/** 入力中の申請（金額は打った字のまま持つ） */
type Form = Omit<ApplyDraft, 'amount' | 'receiptTotal' | 'distributions'> & {
  amountText: string;
  receiptTotalText: string;
  distributions: { person: VoucherPerson; text: string }[];
};

const digitsOnly = (text: string) => text.replace(/[^\d０-９,]/g, '');

function draftOf(f: Form): ApplyDraft {
  return {
    ...f,
    amount: amountOf(f.amountText),
    people: asksPeople(f) ? f.people : '',
    online: asksOnline(f) && f.online,
    receiptTotal: amountOf(f.receiptTotalText),
    distributions: f.distributions.map((d) => ({ person: d.person, amount: amountOf(d.text) ?? 0 })),
  };
}

function ApplyForm({ base }: { base: VoucherFormBase }) {
  const { session } = useSession();
  const c = useColors();
  const today = todayString();
  const [form, setForm] = useState<Form>(() => ({
    category: '一般',
    amountText: '',
    bankAccount: base.bankAccounts[0] ?? '給与口座',
    usage: '',
    summary: '',
    useDate: '',
    useDateReason: '',
    people: '',
    soloReason: '',
    online: false,
    note: '',
    receiptTotalText: '',
    receipts: [],
    distributions: [],
    firstApprover: base.approvers.first,
  }));
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = form.amountText !== '' || form.usage !== '' || form.summary !== '' || form.useDate !== '' || form.people !== '' || form.note !== '' || form.receipts.length > 0 || form.distributions.length > 0;
  const { leave } = useUnsavedGuard(dirty);
  const { busy, run, guard } = useWrite();
  const draft = draftOf(form);
  const balance = totalOf(base.lots);
  const distributed = distributionTotal(draft);
  const own = (draft.amount ?? 0) - distributed;

  const search = useCallback(
    async (text: string, signal: AbortSignal): Promise<Found<VoucherPerson>[]> =>
      (await searchVoucherPeople(session!, text, signal)).map((p) => ({ key: p.id, label: p.name, detail: p.dept, value: p })),
    [session],
  );

  const addDistributor = (person: VoucherPerson) => {
    if (person.id === base.me.id) return void notify(INPUT_ERROR, '自身を指定することはできません。');
    if (form.distributions.some((d) => d.person.id === person.id)) return void notify(INPUT_ERROR, '同じユーザが含まれています。');
    set({ distributions: [...form.distributions, { person, text: '' }] });
  };
  const setDistribution = (who: string, text: string) => set({ distributions: form.distributions.map((d) => (d.person.id === who ? { ...d, text: digitsOnly(text) } : d)) });

  const newReceipt = async () => {
    // 見本の領収書: 金券使用額より少し多い金額（入っていなければ 3,300 円）
    const amount = draft.amount ? Math.ceil((draft.amount * 1.08) / 10) * 10 : 3300;
    const r = await addReceipt(session!, form.useDate || today, amount);
    setForm((f) => {
      const receipts = [...f.receipts, r];
      // 領収書合計金額が空なら、足した領収書の合計を入れておく
      const receiptTotalText = f.receiptTotalText === '' || amountOf(f.receiptTotalText) === totalOfReceipts(f.receipts) ? String(totalOfReceipts(receipts)) : f.receiptTotalText;
      return { ...f, receipts, receiptTotalText };
    });
  };
  const removeReceipt = async (i: number) => {
    if (!(await confirm('領収書', `領収書 ${i + 1} を外しますか？`, '外す', true))) return;
    set({ receipts: form.receipts.filter((_, j) => j !== i) });
  };

  const submit = async () => {
    const problem = applyProblem(draft, balance);
    if (problem) return notify(INPUT_ERROR, problem);
    const what = [`${form.category}・${form.usage}`, form.summary.trim(), `金券使用額 ${yen(draft.amount ?? 0)}円`, distributed > 0 ? `（うち被配分者 ${yen(distributed)}円）` : null, form.firstApprover ? `第１承認者 ${form.firstApprover.name}` : null]
      .filter(Boolean)
      .join('\n');
    if (!(await confirm(TITLE, `以下の内容で申請しますか？\n\n${what}`, '申請する'))) return;
    if (await run(TITLE, () => submitApply(session!, draft))) {
      await notify(TITLE, '申請しました。');
      leave();
    }
  };

  const dateReason = needsDateReason(draft);
  const solo = needsSoloReason(draft);

  return (
    <Screen footer={<Button title="申請する" onPress={guard(submit)} busy={busy} />}>
      <VouchersNote />
      <Section title="申請種別">
        <Segmented items={CATEGORIES} value={form.category} onChange={(category: ApplyCategory) => set({ category })} />
      </Section>
      <Section title="基本情報" footer={`所有金券 ${yen(balance)}円`}>
        <Field first label="金券使用額" value={form.amountText} onChangeText={(t) => set({ amountText: digitsOnly(t) })} keyboardType="number-pad" placeholder="0" unit="円" maxLength={9} />
        <SelectField label="振込先口座" value={form.bankAccount} options={base.bankAccounts.map((b) => ({ value: b, label: b }))} onChange={(bankAccount: BankAccount) => set({ bankAccount })} />
        <SelectField label="利用区分" value={form.usage} options={USAGES.map((u) => ({ value: u, label: u }))} onChange={(usage) => set({ usage })} />
        <DateField label="使用日" value={form.useDate} onChange={(useDate) => set({ useDate })} max={today} />
        {asksPeople(form) ? (
          <SelectField label="人数" value={form.people} options={PEOPLE_RANGES.map((p) => ({ value: p, label: peopleLabel(p) }))} onChange={(people: PeopleRange) => set({ people })} />
        ) : null}
      </Section>
      {asksOnline(form) ? (
        <Section title="リアル/オンライン">
          <Segmented items={ONLINE} value={form.online ? 'online' : 'real'} onChange={(v) => set({ online: v === 'online' })} />
        </Section>
      ) : null}
      <Section title="摘要">
        <TextArea label="摘要" value={form.summary} onChangeText={(summary) => set({ summary })} placeholder="店舗名称 / 催事名称 / 購入物品名称等入力" maxLength={100} />
      </Section>
      {dateReason ? (
        <Section title="理由（使用日）">
          <TextArea label="使用日の理由" value={form.useDateReason} onChangeText={(useDateReason) => set({ useDateReason })} placeholder="土日祝日利用の場合は理由を明記してください" maxLength={100} />
        </Section>
      ) : null}
      {solo ? (
        <Section title="理由（被配分者数）">
          <TextArea label="被配分者数の理由" value={form.soloReason} onChangeText={(soloReason) => set({ soloReason })} placeholder="１人精算の場合は理由を明記してください" maxLength={100} />
        </Section>
      ) : null}
      <Section title="備考欄">
        <TextArea
          label="備考欄"
          value={form.note}
          onChangeText={(note) => set({ note })}
          placeholder="承認者へ伝えたいことがあれば入力してください。土日祝日の領収書を含む場合は理由を明記してください。"
          maxLength={500}
        />
      </Section>
      <Section title={`領収書（${form.receipts.length}枚）`} footer="領収書を選ぶと、外せます。">
        <ReceiptThumbs
          receipts={form.receipts}
          onOpen={(i) => void removeReceipt(i)}
          trailing={
            form.receipts.length >= MAX_RECEIPTS ? undefined : (
            <Pressable
              onPress={() => void newReceipt()}
              accessibilityRole="button"
              accessibilityLabel="領収書を追加"
              style={({ pressed }) => [styles.add, { borderColor: c.separator, backgroundColor: pressed ? c.pressed : undefined }]}
            >
              <Icon name="plus" size={22} tintColor={c.accent} />
              <Text style={[styles.addText, { color: c.accent }]}>追加</Text>
            </Pressable>
            )
          }
        />
        <Field label="領収書合計金額" value={form.receiptTotalText} onChangeText={(t) => set({ receiptTotalText: digitsOnly(t) })} keyboardType="number-pad" placeholder="0" unit="円" maxLength={9} />
      </Section>
      {form.distributions.map((d, n) => (
        <Section
          key={d.person.id}
          title={`被配分者 ${n + 1}`}
          trailing={<TextButton title="外す" destructive spoken={`${d.person.name}さんを、被配分者から外す`} onPress={() => set({ distributions: form.distributions.filter((x) => x.person.id !== d.person.id) })} />}
        >
          <Row first label={d.person.name} detail={d.person.dept} />
          <Field label="配分金額" value={d.text} onChangeText={(t) => setDistribution(d.person.id, t)} keyboardType="number-pad" placeholder="0" unit="円" maxLength={9} />
        </Section>
      ))}
      <Section footer={`配分合計額 ${yen(distributed)}円　申請金額 − 配分合計額 ${yen(own)}円`}>
        <SearchField first label="被配分者" value="" placeholder="追加" search={search} onPick={addDistributor} hint="名前・部署で探す" />
      </Section>
      <Section title="承認者情報" footer="最終承認者は変更できません。">
        <SearchField first label="第１承認者" value={form.firstApprover?.name ?? ''} search={search} onPick={(firstApprover) => set({ firstApprover })} hint="名前・部署で探す" />
        <Row label="最終承認者" value={base.approvers.final.name} />
      </Section>
    </Screen>
  );
}

function totalOfReceipts(receipts: readonly { amount: number }[]): number {
  return receipts.reduce((sum, r) => sum + r.amount, 0);
}

const styles = StyleSheet.create({
  add: { width: 72, height: 88, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 4 },
  addText: { fontSize: 13, fontWeight: '600' },
});
