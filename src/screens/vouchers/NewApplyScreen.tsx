// 金券精算申請の入力: 申請種別・基本情報・備考欄・領収書・被配分者・承認者。項目と文は L-Connec+ の Web 版にそろえる。
// 人数・リアル/オンライン・理由の欄は、Web 版と同じく、申請種別と利用区分で出し分ける（使用日が土日祝日の飲食・差入と、
// 本人のほかに被配分者がいない飲食・差入・レジャーは、理由の欄を出す）。
// 領収書は、写真を撮るか選ぶと、すぐ L-Connec+ の置き場へ送る（申請には置いた名前を送る。Web 版と同じ）。審査用のデモは、作り物の領収書を足す。
// 承認者は L-Connec+ の承認の経路を入れておき、Web 版と同じく、人を変える・第１承認者を前に足す（3 人まで）・外す（最終承認者は外せない）ができる。
// 被配分者は、人を何人でも、組織（本部・ブロック・チーム）ごとにもまとめて選べ、行に等級（SC3）を出す。配分金額は、はじめは
// 金券使用額を本人と被配分者の等級の割合で自動で振り分ける（アプリだけの助け。Web 版にはない。配分金額を直すと、自動は止まる）。
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Button, Field, Row, Screen, Section, Segmented, SwitchRow, TextArea } from '../../components/ui/kit';
import { DateField, SearchField, SelectField } from '../../components/ui/pickers';
import { SwipeGroup, SwipeToDelete, useSwipeGroup } from '../../components/ui/swipe';
import { usePrivacyScreen } from '../../components/ui/usePrivacyScreen';
import { useServerData } from '../../components/ui/useServerData';
import { useUnsavedGuard } from '../../components/ui/useUnsavedGuard';
import { choose, confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import { useColors } from '../../core/theme';
import type { ApplyCategory, ApplyDraft, Approver, BankAccount, PeopleRange, Receipt, VoucherPerson, VoucherRank } from '../../models/vouchers';
import { Icon } from '../../platform/icons';
import { pickPhoto } from '../../platform/photos';
import { useSignedInSession } from '../../session/SessionContext';
import {
  amountOf,
  applyProblems,
  approverProblem,
  asksOnline,
  asksPeople,
  distributionTotal,
  MAX_FIRST_APPROVERS,
  MAX_RECEIPTS,
  needsDateReason,
  needsSoloReason,
  PEOPLE_RANGES,
  peopleLabel,
  rankWeight,
  SPLIT_UNIT,
  splitByWeights,
  totalOf,
  USAGES_OF,
  yen,
} from '../../vouchers/voucherRules';
import {
  addReceiptPhoto,
  addSampleReceipt,
  loadVoucherFormBase,
  loadVoucherRanks,
  preloadVoucherUnits,
  searchVoucherPeople,
  searchVoucherUnits,
  submitApply,
  usesSampleVouchers,
  type VoucherFormBase,
} from '../../vouchers/vouchersSource';
import { DISTRIBUTEE_HINT, foundPeople, foundUnits, PEOPLE_HINT, PersonAmountRow, ReceiptThumbs, TextButton, VouchersLoaded, VouchersNote } from './voucherParts';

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
  const session = useSignedInSession();
  const base = useServerData((signal) => loadVoucherFormBase(session, { signal }), [session]);
  if (base.data) return <ApplyForm base={base.data} />;
  return (
    <Screen>
      <VouchersLoaded data={base.data} failure={base.failure} loading={base.loading} onRetry={base.reload}>
        {() => null}
      </VouchersLoaded>
    </Screen>
  );
}

/** 入力中の申請（金額は打った字のまま持つ） */
type Form = Omit<ApplyDraft, 'amount' | 'receiptTotal' | 'distributions'> & {
  amountText: string;
  receiptTotalText: string;
  distributions: Distributee[];
};
/** 入力中の被配分者（配分金額は打った字のまま。自動で振り分けているあいだは使わない） */
type Distributee = { person: VoucherPerson; text: string };

/**
 * 等級で自動で振り分けた配分金額の字（被配分者の社員番号 → 字）。本人か被配分者の等級を読み終えていなければ null。
 * 金券使用額がなければ空の字。本人の分は、本人の所有金券（balance）を超えないようにする（splitByWeights）
 */
function autoTextsOf(f: Form, me: VoucherPerson, ranks: ReadonlyMap<string, VoucherRank | null>, balance: number): Map<string, string> | null {
  const ids = f.distributions.map((d) => d.person.id);
  if (![me.id, ...ids].every((id) => ranks.has(id))) return null;
  const amount = amountOf(f.amountText) ?? 0;
  if (amount <= 0) return new Map(ids.map((id) => [id, '']));
  const amounts = splitByWeights(amount, rankWeight(ranks.get(me.id)), ids.map((id) => rankWeight(ranks.get(id))), balance);
  return new Map(ids.map((id, i) => [id, String(amounts[i])]));
}

/** 被配分者の欄の下の文: 配分合計額と本人の分、本人の等級、自動振り分けのこと、外し方 */
function distributionFooter(o: {
  distributed: number;
  own: number;
  myRank: string | undefined;
  count: number;
  autoOn: boolean;
  rankFailed: boolean;
  ranksLoading: boolean;
  zero: boolean;
}): string {
  const lines = [`配分合計額 ${yen(o.distributed)}円　申請金額 − 配分合計額 ${yen(o.own)}円`];
  if (o.count === 0) return lines[0];
  if (o.myRank) lines.push(`本人の等級 ${o.myRank}`);
  if (o.rankFailed) lines.push('等級を読み込めなかったため、自動で振り分けられません。配分金額を入力してください。');
  else if (o.ranksLoading) lines.push('等級を読み込んでいます。');
  else if (o.autoOn) {
    lines.push(`等級の割合で自動で振り分けます（${yen(SPLIT_UNIT)}円未満は本人の分）。配分金額を直すと、自動振り分けは止まります。`);
    if (o.zero) lines.push(`金券使用額が少ないため、配分金額が 0 円の被配分者がいます（1 人 ${yen(SPLIT_UNIT)}円以上）。`);
  }
  lines.push('被配分者は、左へスワイプすると外せます。');
  return lines.join('\n');
}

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
  const session = useSignedInSession();
  const c = useColors();
  // 同僚の等級（給与の等級の表から読む）と領収書を出すので、給与明細と同じく、切り替え画面に写さない
  usePrivacyScreen('vouchers-new');
  const swipe = useSwipeGroup();
  const today = todayString();
  const [form, setForm] = useState<Form>(() => ({
    category: '一般',
    amountText: '',
    bankAccount: base.bankAccount,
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
    approvers: base.approvers,
  }));
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  // 初めの値から変えた欄があれば、戻るときに確かめる（承認者は、経路から変えたら配列が替わる）
  const dirty =
    form.category !== '一般' ||
    form.amountText !== '' ||
    form.bankAccount !== base.bankAccount ||
    form.usage !== '' ||
    form.summary !== '' ||
    form.useDate !== '' ||
    form.useDateReason !== '' ||
    form.people !== '' ||
    form.soloReason !== '' ||
    form.online ||
    form.note !== '' ||
    form.receiptTotalText !== '' ||
    form.receipts.length > 0 ||
    form.distributions.length > 0 ||
    form.approvers !== base.approvers;
  const { leave } = useUnsavedGuard(dirty);
  const { busy, run, guard } = useWrite();

  // 選んである人は、選ぶ欄に出さない（Web 版と同じ）
  const chosen = form.distributions.map((d) => d.person.id).join(',');
  const approving = form.approvers.map((a) => a.person.id).join(',');

  // 等級（被配分者の行に出し、配分金額を自動で振り分けるのに使う）。読むのは本人と選んだ被配分者の分だけ。
  // 読めなかったときは、その被配分者と読み直しの回を覚える（自動振り分けを入れ直すと、読み直す）
  const [ranks, setRanks] = useState<ReadonlyMap<string, VoucherRank | null>>(() => new Map());
  const [rankTry, setRankTry] = useState(0);
  const [rankFailedAt, setRankFailedAt] = useState('');
  useEffect(() => {
    if (!chosen) return;
    let live = true;
    loadVoucherRanks(session, [base.me.id, ...chosen.split(',')]).then(
      (found) => {
        if (live) setRanks(found);
      },
      () => {
        if (live) setRankFailedAt(`${chosen}#${rankTry}`);
      },
    );
    return () => {
      live = false;
    };
  }, [session, chosen, base.me.id, rankTry]);
  const rankFailed = chosen !== '' && rankFailedAt === `${chosen}#${rankTry}`;
  const myRank = ranks.get(base.me.id)?.label;

  // 配分金額は、はじめは等級で自動で振り分ける（金券使用額・被配分者が変わるたびに入れ直す。1,000 円未満は切り捨てて本人の分）。
  // 配分金額を手で直すと、自動振り分けを止める（そのとき出ていた金額から直せる）
  const [auto, setAuto] = useState(true);
  const autoOn = auto && !rankFailed;
  const balance = totalOf(base.lots);
  const autoTexts = autoOn ? autoTextsOf(form, base.me, ranks, balance) : null;
  // 等級を読み終えるまでは振り分けられない（配分金額が空のまま申請しないよう、「申請する」を押せなくする）
  const ranksLoading = autoOn && form.distributions.length > 0 && autoTexts === null;
  const zero = autoTexts !== null && [...autoTexts.values()].some((t) => t === '0');
  /** 出す配分金額の字: 自動なら振り分けた金額（等級を読んでいるあいだは空）、手なら打った字 */
  const shownText = (d: Distributee) => (autoOn ? (autoTexts?.get(d.person.id) ?? '') : d.text);
  const draft = draftOf(autoOn ? { ...form, distributions: form.distributions.map((d) => ({ ...d, text: shownText(d) })) } : form);
  const distributed = distributionTotal(draft);
  const own = (draft.amount ?? 0) - distributed;
  // 被配分者は、人のほかに、組織（本部・ブロック・チーム）でもまとめて選べる。組織を読めないときは、人だけ
  const search = useCallback(
    async (text: string) => {
      const exclude = chosen.split(',');
      const [people, units] = await Promise.all([
        searchVoucherPeople(session, text, { exclude }),
        searchVoucherUnits(session, text, { exclude }).catch(() => []),
      ]);
      return [...foundUnits(units, text.trim() !== ''), ...foundPeople(people, base.me, units.length > 0)];
    },
    [session, chosen, base.me],
  );
  useEffect(() => preloadVoucherUnits(session), [session]);
  const searchApprover = useCallback(
    async (text: string) => foundPeople(await searchVoucherPeople(session, text, { role: 'approver', exclude: approving.split(',') }), base.me),
    [session, approving, base.me],
  );

  // 被配分者は、探す欄でまとめて選ぶ（自分と、もう入っている人は探す欄に出ないが、念のため外す）
  const addDistributors = (people: VoucherPerson[]) =>
    setForm((f) => {
      const have = new Set(f.distributions.map((d) => d.person.id));
      const added = people.filter((p) => p.id !== base.me.id && !have.has(p.id));
      return { ...f, distributions: [...f.distributions, ...added.map((person) => ({ person, text: '' }))] };
    });

  const removeDistributee = (who: string) => setForm((f) => ({ ...f, distributions: f.distributions.filter((d) => d.person.id !== who) }));
  const removeAllDistributees = async () => {
    if (!(await confirm('被配分者', `被配分者（${form.distributions.length}人）をすべて外しますか？`, 'すべて外す', true))) return;
    setForm((f) => ({ ...f, distributions: [] }));
  };

  const setDistribution = (who: string, text: string) => {
    // 自動で振り分けた金額を直したら、自動を止める。ほかの人は、出ていた金額のまま
    setAuto(false);
    set({ distributions: form.distributions.map((d) => ({ ...d, text: d.person.id === who ? digitsOnly(text) : shownText(d) })) });
  };
  const switchAuto = (on: boolean) => {
    if (on) {
      // 等級を読めなかったときは、読み直す
      if (rankFailed) setRankTry((n) => n + 1);
      setAuto(true);
      return;
    }
    // 止めるときは、出ていた金額から手で直せるようにする
    set({ distributions: form.distributions.map((d) => ({ ...d, text: shownText(d) })) });
    setAuto(false);
  };

  const appendReceipt = (r: Receipt) =>
    setForm((f) => {
      const receipts = [...f.receipts, r];
      // 見本の領収書は金額が分かるので、領収書合計金額が空（か、足した見本の合計のまま）なら、合計を入れておく
      if (r.kind !== 'sample') return { ...f, receipts };
      const receiptTotalText = f.receiptTotalText === '' || amountOf(f.receiptTotalText) === totalOfSamples(f.receipts) ? String(totalOfSamples(receipts)) : f.receiptTotalText;
      return { ...f, receipts, receiptTotalText };
    });
  const newReceipt = async () => {
    if (usesSampleVouchers(session)) {
      // 見本の領収書: 金券使用額より少し多い金額（入っていなければ 3,300 円）
      return appendReceipt(addSampleReceipt(form.useDate || today, draft.amount ? Math.ceil((draft.amount * 1.08) / 10) * 10 : 3300));
    }
    const source = await choose('領収書', '領収書の写真を添付します。', [
      { key: 'camera', label: '写真を撮る' },
      { key: 'library', label: '写真を選ぶ' },
    ]);
    if (!source) return;
    let photo: Awaited<ReturnType<typeof pickPhoto>>;
    try {
      photo = await pickPhoto(source);
    } catch {
      // カメラのない端末（シミュレーターなど）や、写真を読めなかったとき
      return notify('領収書', source === 'camera' ? 'カメラを使えませんでした。' : '写真を読み込めませんでした。');
    }
    if (photo === 'denied') return notify('領収書', 'カメラの使用が許可されていません。設定アプリで、このアプリのカメラを許可してください。');
    if (!photo) return;
    // 選んだらすぐ L-Connec+ の置き場へ送る（送れたものだけ並べる）
    await run('領収書', async () => appendReceipt(await addReceiptPhoto(session, photo)));
  };
  const removeReceipt = async (i: number) => {
    const target = form.receipts[i];
    if (!target || !(await confirm('領収書', `領収書 ${i + 1} を外しますか？`, '外す', true))) return;
    // 確かめているあいだに、送っていた領収書が足されることがある。いまの入力から、選んだ 1 枚だけを外す
    setForm((f) => ({ ...f, receipts: f.receipts.filter((r) => r.id !== target.id) }));
  };

  const submit = async () => {
    // 問題は、まとめて知らせる（1 つずつ直しては押し直さなくてよいように）
    const problems = applyProblems(draft, balance);
    if (problems.length > 0) return notify(INPUT_ERROR, problems.length === 1 ? problems[0] : problems.map((p) => `・${p}`).join('\n'));
    const what = [
      `${form.category}・${form.usage}`,
      form.summary.trim(),
      `金券使用額 ${yen(draft.amount ?? 0)}円`,
      distributed > 0 ? `（うち被配分者 ${yen(distributed)}円）` : null,
      ...form.approvers.map((a) => `${a.route} ${a.person.name}`),
    ]
      .filter(Boolean)
      .join('\n');
    if (!(await confirm(TITLE, `以下の内容で申請しますか？\n\n${what}`, '申請する'))) return;
    if (await run(TITLE, () => submitApply(session, draft))) {
      await notify(TITLE, '申請しました。');
      leave();
    }
  };

  const dateReason = needsDateReason(draft);
  const solo = needsSoloReason(draft);
  const usages = USAGES_OF[form.category];
  const firsts = form.approvers.filter((a) => a.role === 'first').length;

  /** 承認者を替える（at の人を person に）。at が null なら、第１承認者として前に足す（Web 版と同じ） */
  const pickApprover = (at: number | null, person: VoucherPerson) => {
    const others = form.approvers.filter((_, i) => i !== at);
    const problem = approverProblem(person, base.me, others);
    if (problem) return void notify(INPUT_ERROR, problem);
    const approvers: Approver[] =
      at === null ? [{ role: 'first', person, route: '第１承認' }, ...form.approvers] : form.approvers.map((a, i) => (i === at ? { ...a, person } : a));
    set({ approvers });
  };
  const removeApprover = (at: number) => set({ approvers: form.approvers.filter((_, i) => i !== at) });

  return (
    <Screen footer={<Button title="申請する" onPress={guard(submit)} busy={busy} disabled={ranksLoading} />} onTouchStart={swipe.onTouchStart}>
      <VouchersNote />
      <Section title="申請種別">
        <Segmented items={CATEGORIES} value={form.category} onChange={(category: ApplyCategory) => set({ category, usage: USAGES_OF[category].includes(form.usage) ? form.usage : '' })} />
      </Section>
      <Section title="基本情報" footer={`所有金券 ${yen(balance)}円`}>
        <Field first label="金券使用額" value={form.amountText} onChangeText={(t) => set({ amountText: digitsOnly(t) })} keyboardType="number-pad" placeholder="0" unit="円" maxLength={9} />
        <SelectField label="振込先口座" value={form.bankAccount} options={base.bankAccounts.map((b) => ({ value: b, label: b }))} onChange={(bankAccount: BankAccount) => set({ bankAccount })} />
        <SelectField label="利用区分" value={form.usage} options={usages.map((u) => ({ value: u, label: u }))} onChange={(usage) => set({ usage })} />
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
              // 送っているあいだは押せない（もう 1 枚選んでも、送れずに捨てることになる）
              onPress={guard(newReceipt)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="領収書を追加"
              accessibilityState={{ disabled: busy, busy }}
              style={({ pressed }) => [styles.add, { borderColor: c.separator, backgroundColor: pressed ? c.pressed : undefined, opacity: busy ? 0.4 : 1 }]}
            >
              <Icon name="plus" size={22} tintColor={c.accent} />
              <Text style={[styles.addText, { color: c.accent }]}>追加</Text>
            </Pressable>
            )
          }
        />
        <Field label="領収書合計金額" value={form.receiptTotalText} onChangeText={(t) => set({ receiptTotalText: digitsOnly(t) })} keyboardType="number-pad" placeholder="0" unit="円" maxLength={9} />
      </Section>
      <Section
        title={form.distributions.length > 0 ? `被配分者（${form.distributions.length}人）` : undefined}
        trailing={
          form.distributions.length > 1 ? <TextButton title="すべて外す" destructive spoken="被配分者をすべて外す" onPress={() => void removeAllDistributees()} /> : undefined
        }
        footer={distributionFooter({ distributed, own, myRank, count: form.distributions.length, autoOn, rankFailed: auto && rankFailed, ranksLoading, zero })}
      >
        <SwipeGroup group={swipe.group}>
          {form.distributions.map((d, n) => (
            <SwipeToDelete key={d.person.id} first={n === 0} title="外す" label={`${d.person.name}さんを被配分者から外す`} onDelete={() => removeDistributee(d.person.id)}>
              <PersonAmountRow
                name={d.person.name}
                detail={[d.person.dept, ranks.get(d.person.id)?.label].filter(Boolean).join('・')}
                value={shownText(d)}
                onChangeText={(t) => setDistribution(d.person.id, t)}
                spoken={`${d.person.name}さんの配分金額`}
              />
            </SwipeToDelete>
          ))}
        </SwipeGroup>
        <SearchField
          first={form.distributions.length === 0}
          label="被配分者"
          value=""
          placeholder="追加"
          search={search}
          onPickMany={addDistributors}
          hint={DISTRIBUTEE_HINT}
        />
        {form.distributions.length > 0 ? <SwitchRow label="等級で自動振り分け" value={autoOn} onValueChange={switchAuto} /> : null}
      </Section>
      {form.approvers.map((a, i) => (
        <Section
          key={`${a.role}-${a.person.id}`}
          title={a.route}
          trailing={a.role === 'first' ? <TextButton title="外す" destructive spoken={`${a.person.name}さんを、承認者から外す`} onPress={() => removeApprover(i)} /> : undefined}
        >
          <SearchField first label="承認者" value={a.person.name} search={searchApprover} onPick={(person) => pickApprover(i, person)} hint={PEOPLE_HINT} />
        </Section>
      ))}
      <Section footer={`承認者を押すと、変更できます。第１承認者は ${MAX_FIRST_APPROVERS} 人まで設定できます。最終承認者は外せません。`}>
        {firsts < MAX_FIRST_APPROVERS ? (
          <SearchField first label="第１承認者" value="" placeholder="追加" search={searchApprover} onPick={(person) => pickApprover(null, person)} hint={PEOPLE_HINT} />
        ) : (
          <Row first label="第１承認者" value={`${MAX_FIRST_APPROVERS}人まで`} />
        )}
      </Section>
    </Screen>
  );
}

/** 見本の領収書の金額の合計 */
function totalOfSamples(receipts: readonly Receipt[]): number {
  return receipts.reduce((sum, r) => sum + (r.kind === 'sample' ? r.amount : 0), 0);
}

const styles = StyleSheet.create({
  add: { width: 72, height: 88, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 4 },
  addText: { fontSize: 13, fontWeight: '600' },
});
