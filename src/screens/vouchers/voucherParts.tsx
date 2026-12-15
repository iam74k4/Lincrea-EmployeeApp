// 金券の画面で共通に使う部品: 見本の知らせ・サインインが要るときの表示・状態のしるし・履歴と承認の行・金額の見出し・
// 申請の中身・領収書・社員を選ぶ欄の行・画面を開く道。
import { router } from 'expo-router';
import { Children, memo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Badge, Button, Loaded, Note, Row, Section } from '../../components/ui/kit';
import { type Found, type FoundOne } from '../../components/ui/pickers';
import { dateLabel } from '../../core/calendar';
import type { LoadFailure } from '../../components/ui/useServerData';
import { sizes, useColors } from '../../core/theme';
import type { ApplyStatus, ApprovalItem, Receipt, VoucherApply, VoucherHistory, VoucherPerson, VoucherTransfer } from '../../models/vouchers';
import { Icon } from '../../platform/icons';
import { useSession } from '../../session/SessionContext';
import type { UnitFound } from '../../vouchers/peopleSearch';
import { dayOf, isIncrease, judgmentTone, KIND_LABEL, peopleLabel, signedYen, statusTone, timeOf, yen } from '../../vouchers/voucherRules';
import { receiptImageUri, usesSampleVouchers, VOUCHERS_SIGN_IN_NEEDED } from '../../vouchers/vouchersSource';

/** 社員を探す欄のヒント */
export const PEOPLE_HINT = '名前・かな・社員番号・部署で探す';
/** 被配分者を探す欄のヒント（本部・ブロック・チームの名前でも探せる） */
export const DISTRIBUTEE_HINT = '名前・かな・社員番号・部署・組織で探す';

/**
 * 探した社員を、選ぶ欄の行にする（並びは searchVoucherPeople のまま: 自分と同じ部署の人が先）。
 * 同じ部署の人とほかの人が両方いれば、「同じ部署」「ほかの部署」の見出しで分ける。titled なら、分けないときも「社員」の見出しを付ける
 * （上に組織の行があるとき、続けて見えないように）
 */
export function foundPeople(people: readonly VoucherPerson[], me: VoucherPerson, titled = false): FoundOne<VoucherPerson>[] {
  const near = (p: VoucherPerson) => me.dept !== '' && p.dept === me.dept;
  const mixed = people.some(near) && !people.every(near);
  return people.map((p) => ({ key: p.id, label: p.name, detail: p.dept, value: p, group: mixed ? (near(p) ? '同じ部署' : 'ほかの部署') : titled ? '社員' : undefined }));
}

/**
 * 被配分者をまとめて選ぶ組織を、選ぶ欄の行にする（押すと、その組織の選べる人の全員に印が付く）。
 * 何も打たないときは自分の所属なので「所属でまとめて選ぶ」、打ったときは「組織でまとめて選ぶ」の見出し
 */
export function foundUnits(units: readonly UnitFound[], typed: boolean): Found<VoucherPerson>[] {
  return units.map(({ unit, members }) => ({
    key: `unit:${unit.id}`,
    label: unit.name,
    detail: `${unit.kind}全員　${members.length}人`,
    group: typed ? '組織でまとめて選ぶ' : '所属でまとめて選ぶ',
    members: members.map((p) => ({ key: p.id, label: p.name, detail: p.dept, value: p })),
  }));
}

/**
 * 一覧の続き（履歴・承認）。下まで送ったら loadNext を呼ぶ。Web 版と同じく、いま出している件数を offset にして読み、
 * 同じ id は重ねず、0 件が返ったら終わり。first（はじめの 1 回ぶん）が読み直されたら、続きも捨てる。
 * 続きを読めなかったときは、知らせずに、次に下まで送ったときに読み直す
 */
export function useMoreItems<T extends { id: string }>(first: readonly T[] | null, loadMore: (offset: number) => Promise<T[]>) {
  const [more, setMore] = useState<{ of: readonly T[] | null; items: T[]; done: boolean }>({ of: null, items: [], done: false });
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const current = more.of === first ? more : { of: first, items: [], done: false };
  const seen = new Set<string>();
  const items: T[] = [];
  for (const item of first ? [...first, ...current.items] : []) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  const offset = items.length;
  const done = current.done;
  const loadNext = useCallback(async () => {
    if (!first || busy.current || done) return;
    busy.current = true;
    setLoading(true);
    try {
      const got = await loadMore(offset);
      setMore((m) => {
        const base = m.of === first ? m : { of: first, items: [], done: false };
        return { of: first, items: [...base.items, ...got], done: got.length === 0 };
      });
    } catch {
      // 次に下まで送ったときに読み直す
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [first, loadMore, offset, done]);
  return { items, loadNext, loadingMore: loading };
}

export function openApply(id: string) {
  router.push({ pathname: '/vouchers/apply', params: { id } });
}

/** 受け取り・受け渡しの詳細を開く（direction: 開いた履歴の種別。L-Connec+ の返事だけでは、どちら向きか分からない） */
export function openTransfer(id: string, direction: VoucherTransfer['direction']) {
  router.push({ pathname: '/vouchers/transfer', params: { id, direction } });
}

export function openReceipt(applyId: string, index: number) {
  router.push({ pathname: '/vouchers/receipt', params: { applyId, index: String(index) } });
}

export function openJudge(id: string) {
  router.push({ pathname: '/vouchers/judge', params: { id } });
}

/** 日時（'YYYY-MM-DD HH:MM'）→「2026/12/10(木) 18:20」 */
export function atLabel(at: string): string {
  return `${dateLabel(dayOf(at))} ${timeOf(at)}`;
}

/** 画面の上の知らせ: 見本のデータを出しているとき（審査用のデモ） */
export function VouchersNote() {
  const { session } = useSession();
  if (!session || !usesSampleVouchers(session)) return null;
  return <Note text="サンプルデータを表示しています。L-Connec+ とは連携していません（金券の受け渡し・申請・判定はこの端末内のみに反映されます）。" />;
}

/**
 * 読み込み中・読めなかったときの表示（Loaded と同じ）。L-Connec+ へのサインインのシートを閉じて読めなかったときは、
 * 「いま使えません」ではなく、サインインが要ることと「サインイン」の押し手を出す（押すと読み直し、シートが開く）。会議室予約と同じ
 */
export function VouchersLoaded<T>({
  data,
  failure,
  loading,
  onRetry,
  children,
}: {
  data: T | null;
  failure: LoadFailure | null;
  loading: boolean;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  const c = useColors();
  if (data === null && failure?.message === VOUCHERS_SIGN_IN_NEEDED) {
    return (
      <View style={styles.signIn}>
        <Text style={[styles.signInTitle, { color: c.text }]} accessibilityRole="header">
          サインインが必要です
        </Text>
        <Text style={[styles.signInText, { color: c.textSecondary }]}>金券を利用するには、L-Connec+ へのサインインが必要です。</Text>
        <Button title="サインイン" onPress={onRetry} />
      </View>
    );
  }
  return (
    <Loaded data={data} failure={failure} loading={loading} onRetry={onRetry}>
      {children}
    </Loaded>
  );
}

export function StatusBadge({ status }: { status: ApplyStatus }) {
  return <Badge text={status} tone={statusTone(status)} />;
}

/** 押せる行の地（押しているあいだの色と、上の線） */
function RowFrame({ first, onPress, spoken, children }: { first: boolean; onPress?: () => void; spoken: string; children: ReactNode }) {
  const c = useColors();
  const line = !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator };
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} style={[styles.row, styles.rowPlain, line]}>
        {children}
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={spoken} style={({ pressed }) => [styles.row, line, pressed && { backgroundColor: c.pressed }]}>
      {children}
      <Icon name="chevron-forward" size={13} weight="semibold" tintColor={c.textSecondary} />
    </Pressable>
  );
}

/** 履歴の 1 行: 左に種別（申請は状態のしるし）と内容、右に増減と日付。申請・受け渡しは詳細を開ける */
export const HistoryRow = memo(function HistoryRow({ h, first }: { h: VoucherHistory; first: boolean }) {
  const c = useColors();
  const plus = isIncrease(h.kind);
  const open = h.detailId === null ? undefined : h.kind === 'apply' || h.kind === 'incentive' ? () => openApply(h.detailId!) : () => openTransfer(h.detailId!, h.kind === 'give' ? 'give' : 'receive');
  const spoken = [KIND_LABEL[h.kind], h.status, h.contents, `${plus ? '' : 'マイナス'}${yen(h.amount)}円`, dateLabel(dayOf(h.at))].filter(Boolean).join('、');
  return (
    <RowFrame first={first} onPress={open} spoken={spoken}>
      <View style={styles.rowText}>
        <View style={styles.labelLine}>
          <Text style={[styles.label, { color: c.text }]}>{KIND_LABEL[h.kind]}</Text>
          {h.status ? <StatusBadge status={h.status} /> : null}
        </View>
        <Text style={[styles.detail, { color: c.textSecondary }]}>{h.contents}</Text>
      </View>
      <View style={styles.rowEnd}>
        <Text style={[styles.amount, { color: plus ? c.available.text : c.text }]}>{signedYen(h.kind, h.amount)}</Text>
        <Text style={[styles.detail, styles.number, { color: c.textSecondary }]}>{dayOf(h.at).replace(/-/g, '/')}</Text>
      </View>
    </RowFrame>
  );
});

/**
 * 承認する申請の 1 行: 左に申請者と、申請日・利用区分。右に金額と状態のしるし
 * （未判定のときは、どの段の判定か〔配分者確認待ち＝被配分者として配分を確かめる、第１承認待ち など〕が分かる）
 */
export const ApprovalRow = memo(function ApprovalRow({ item, first, onOpen }: { item: ApprovalItem; first: boolean; onOpen: (item: ApprovalItem) => void }) {
  const c = useColors();
  const detail = `${dateLabel(dayOf(item.createdAt))}・${item.category === '一般' || !item.category ? item.usage : item.category}`;
  const spoken = [`${item.applicant.name}、${item.applicant.dept}`, detail, `${yen(item.amount)}円`, item.status].filter(Boolean).join('、');
  return (
    <RowFrame first={first} onPress={() => onOpen(item)} spoken={spoken}>
      <View style={styles.rowText}>
        <Text style={[styles.label, { color: c.text }]}>
          {item.applicant.name}
          <Text style={[styles.detail, { color: c.textSecondary }]}>{`（${item.applicant.dept}）`}</Text>
        </Text>
        <Text style={[styles.detail, { color: c.textSecondary }]}>{detail}</Text>
      </View>
      <View style={styles.rowEnd}>
        <Text style={[styles.amount, { color: c.text }]}>{`${yen(item.amount)}円`}</Text>
        {item.status ? <StatusBadge status={item.status} /> : null}
      </View>
    </RowFrame>
  );
});

/** 金額の見出し（カード）: 小さな見出しと大きな金額、下に札など */
export function AmountHead({ label, amount, sign = '', tint, children }: { label: string; amount: number; sign?: string; tint?: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.head, { backgroundColor: c.card }]} accessible accessibilityLabel={`${label}、${sign === '−' ? 'マイナス' : ''}${yen(amount)}円`}>
      <Text style={[styles.headLabel, { color: c.textSecondary }]}>{label}</Text>
      <View style={styles.headAmount}>
        <Text style={[styles.big, { color: tint ?? c.text }]}>{`${sign}${yen(amount)}`}</Text>
        <Text style={[styles.yen, { color: tint ?? c.text }]}>円</Text>
      </View>
      {children ? <View style={styles.headFoot}>{children}</View> : null}
    </View>
  );
}

/** 判定の段の名前（被配分者として配分を確かめる段は「配分の確認」） */
export function stepName(step: string): string {
  return step === '配分者' ? '配分の確認' : step;
}

/** 自分の判定（どの段か）と、自分への配分金額。どちらもなければ出さない（申請の詳細と判定の画面） */
export function MyPart({ a }: { a: VoucherApply }) {
  if (!a.myStep && a.myShare === null) return null;
  return (
    <Section title={a.myStep ? 'あなたの判定' : 'あなたへの配分'} footer={a.myStep === '配分者' ? 'あなたへの配分金額を確認して、判定してください。' : undefined}>
      {a.myStep ? <Row first label="判定" value={stepName(a.myStep)} /> : null}
      {a.myShare !== null ? <Row first={!a.myStep} label="配分金額" value={`${yen(a.myShare)}円`} /> : null}
    </Section>
  );
}

/** 申請の中身（申請情報・金額・領収書・被配分者・承認状況）。申請詳細と判定の画面で使う。聞いていない項目（人数など）は「—」 */
export function ApplyBody({ a }: { a: VoucherApply }) {
  const c = useColors();
  return (
    <>
      {a.mine ? null : (
        <Section title="申請者">
          <Row first label={a.applicant.name} detail={a.applicant.dept} />
        </Section>
      )}
      <Section title="申請情報">
        <Row first label="申請日時" value={atLabel(a.createdAt)} />
        <Row label="申請種別" value={a.category} />
        <Row label="利用区分" value={a.usage} />
        <Row label="摘要" value={a.summary || '—'} />
        <Row label="使用日" value={dateLabel(a.useDate)} />
        {a.useDateReason ? <Row label="土日祝申請理由" detail={a.useDateReason} /> : null}
        <Row label="人数" value={peopleLabel(a.people)} />
        {a.soloReason ? <Row label="１人申請理由" detail={a.soloReason} /> : null}
        <Row label="リアル/オンライン" value={a.online === null ? '—' : a.online ? 'オンライン' : 'リアル'} />
        <Row label="備考欄" value={a.note || '—'} />
      </Section>
      <Section title="金額">
        <Row first label="領収書合計金額" value={`${yen(a.receiptTotal)}円`} />
        <Row label="入金予定日" value={a.paymentDate ? dateLabel(a.paymentDate) : '—'} />
      </Section>
      <Section title={`領収書（${a.receipts.length}枚）`}>
        {a.receipts.length > 0 ? <ReceiptThumbs receipts={a.receipts} onOpen={(i) => openReceipt(a.id, i)} /> : <Row first label="添付はありません" />}
      </Section>
      {a.distributions.length > 0 ? (
        <Section title={`被配分者（${a.distributions.length}人）`}>
          {a.distributions.map((d, i) => (
            <Row
              key={`${d.person.id}-${i}`}
              first={i === 0}
              label={d.person.name}
              // 先頭は申請者本人の分（L-Connec+ は申請者を被配分者の先頭に入れる）
              detail={d.person.id !== '' && d.person.id === a.applicant.id ? `${d.person.dept}・本人` : d.person.dept}
              value={`${yen(d.amount)}円`}
              trailing={d.judgment ? <Badge text={d.judgment} tone={judgmentTone(d.judgment)} /> : undefined}
            />
          ))}
        </Section>
      ) : null}
      <Section title="承認状況">
        {a.steps.map((s, i) => (
          <Row
            key={`${s.label}-${i}`}
            first={i === 0}
            label={s.label}
            detail={[s.approver?.name, s.at ? atLabel(s.at) : null].filter(Boolean).join('・') + (s.comment ? `\n${s.comment}` : '') || undefined}
            trailing={s.judgment ? <Badge text={s.judgment} tone={judgmentTone(s.judgment)} /> : <Text style={[styles.dash, { color: c.textSecondary }]}>—</Text>}
          />
        ))}
      </Section>
    </>
  );
}

/** 領収書の小さな絵の並び。押すと開く（onOpen）。trailing は並びの最後に置くもの（追加の押し手） */
export function ReceiptThumbs({ receipts, onOpen, trailing }: { receipts: readonly Receipt[]; onOpen: (index: number) => void; trailing?: ReactNode }) {
  const c = useColors();
  return (
    <View style={styles.thumbs}>
      {receipts.map((r, i) => (
        <Pressable
          key={r.id}
          onPress={() => onOpen(i)}
          accessibilityRole="button"
          accessibilityLabel={`領収書 ${i + 1}、${r.kind === 'sample' ? `${r.store}、${yen(r.amount)}円` : r.pdf ? 'PDF' : '画像'}を開く`}
          style={({ pressed }) => [styles.thumb, { backgroundColor: pressed ? c.chipPressed : c.chip }]}
        >
          {r.kind === 'file' && !r.pdf ? (
            <ReceiptImage r={r} style={styles.thumbImage} />
          ) : (
            <>
              <Icon name="receipt" size={24} tintColor={c.textSecondary} />
              <Text style={[styles.thumbText, { color: c.textSecondary }]} numberOfLines={1}>
                {r.kind === 'sample' ? `${yen(r.amount)}円` : 'PDF'}
              </Text>
            </>
          )}
        </Pressable>
      ))}
      {trailing}
    </View>
  );
}

/**
 * L-Connec+ の領収書の画像（選んだばかりなら端末の写真、ほかは置き場の 15 分だけ使える URL を作って出す）。
 * 出せないときは、領収書のしるし
 */
export function ReceiptImage({ r, style, fit = 'cover' }: { r: Extract<Receipt, { kind: 'file' }>; style: object; fit?: 'cover' | 'contain' }) {
  const { session } = useSession();
  const c = useColors();
  const [uri, setUri] = useState<string | null>(r.local);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (r.local || !session) return;
    let live = true;
    receiptImageUri(session, r).then(
      (u) => live && setUri(u),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [session, r]);
  if (failed || !uri) return <View style={[style, styles.imageWait]}>{failed ? <Icon name="receipt" size={24} tintColor={c.textSecondary} /> : null}</View>;
  return <Image source={{ uri }} style={style} resizeMode={fit} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
}

/** 見本の領収書の絵（作り物の領収書を描く） */
export function ReceiptPaper({ r }: { r: Extract<Receipt, { kind: 'sample' }> }) {
  return (
    <View style={styles.paper} accessible accessibilityLabel={`領収書。${r.store}、${dateLabel(r.date)}、${yen(r.amount)}円、${r.note}`}>
      <Text style={styles.paperTitle}>領 収 書</Text>
      <View style={styles.paperLine}>
        <Text style={styles.paperText}>見本商事 様</Text>
        <Text style={styles.paperSmall}>{r.date.replace(/-/g, '/')}</Text>
      </View>
      <Text style={styles.paperAmount}>{`¥${yen(r.amount)}-`}</Text>
      <Text style={styles.paperText}>{`但し ${r.note}`}</Text>
      <Text style={styles.paperText}>上記正に領収いたしました</Text>
      <View style={styles.paperFoot}>
        <Text style={styles.paperSmall}>{`内訳\n税抜金額 ¥${yen(Math.round(r.amount / 1.1))}\n消費税額 ¥${yen(r.amount - Math.round(r.amount / 1.1))}`}</Text>
        <Text style={[styles.paperText, styles.paperStore]}>{`${r.store}\n`}<Text style={styles.paperSmall}>東京都千代田区見本1-2-3</Text></Text>
      </View>
    </View>
  );
}

/**
 * 人と金額の 1 行: 左に名前と、部署・等級など（detail）、右に金額の入力（被配分者の配分金額）。
 * 上の線は引かない（左へ引いて外せる行〔SwipeToDelete〕に入れて、線はそちらが引く）
 */
export function PersonAmountRow({ name, detail, value, onChangeText, spoken }: { name: string; detail: string; value: string; onChangeText: (text: string) => void; spoken: string }) {
  const c = useColors();
  return (
    <View style={[styles.row, styles.rowPlainEnd]}>
      <View style={styles.rowText} accessible accessibilityLabel={[name, detail].filter(Boolean).join('、')}>
        <Text style={[styles.label, { color: c.text }]} numberOfLines={1}>
          {name}
        </Text>
        {detail ? (
          <Text style={[styles.detail, { color: c.textSecondary }]} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        keyboardType="number-pad"
        placeholder="0"
        maxLength={9}
        accessibilityLabel={spoken}
        placeholderTextColor={c.textSecondary}
        style={[styles.amountInput, { color: c.text }]}
      />
      <Text style={[styles.amountUnit, { color: c.textSecondary }]}>円</Text>
    </View>
  );
}

/** 見出しの右に置く、字だけの押し手（「外す」など） */
export function TextButton({ title, onPress, spoken, destructive }: { title: string; onPress: () => void; spoken?: string; destructive?: boolean }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={spoken ?? title} hitSlop={12}>
      {({ pressed }) => <Text style={[styles.textButton, { color: destructive ? c.danger : c.accent }, pressed && styles.pressedText]}>{title}</Text>}
    </Pressable>
  );
}

/** ボタンを横に 2 つ並べる */
export function Pair({ children }: { children: ReactNode }) {
  return <View style={styles.pair}>{Children.map(children, (child) => (child ? <View style={styles.pairItem}>{child}</View> : null))}</View>;
}

const PAPER_INK = '#2A2A2A';

const styles = StyleSheet.create({
  row: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  // 押せない行は、押せる行の › のぶん右をあけて、金額の右端をそろえる
  rowPlain: { paddingRight: 39 },
  rowPlainEnd: { gap: 4 },
  amountInput: { minWidth: 88, fontSize: 17, paddingVertical: 4, textAlign: 'right', fontVariant: ['tabular-nums'] },
  amountUnit: { fontSize: 17 },
  rowText: { flex: 1, gap: 2 },
  rowEnd: { alignItems: 'flex-end', gap: 4 },
  labelLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  label: { fontSize: 17 },
  detail: { fontSize: 13, lineHeight: 18 },
  amount: { fontSize: 17, fontVariant: ['tabular-nums'] },
  number: { fontVariant: ['tabular-nums'] },
  head: { borderRadius: sizes.cardRadius, padding: 16, gap: 2 },
  headLabel: { fontSize: 13 },
  headAmount: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  big: { fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  yen: { fontSize: 17, fontWeight: '600' },
  headFoot: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  dash: { fontSize: 17 },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 12, paddingHorizontal: 16 },
  thumb: { width: 72, height: 88, borderRadius: 10, alignItems: 'center', justifyContent: 'center', gap: 6 },
  thumbText: { fontSize: 12, fontVariant: ['tabular-nums'] },
  thumbImage: { width: 72, height: 88, borderRadius: 10 },
  imageWait: { alignItems: 'center', justifyContent: 'center' },
  paper: { width: 300, backgroundColor: '#FBFAF6', borderRadius: 4, borderWidth: 1, borderColor: '#D9D5CA', paddingHorizontal: 24, paddingTop: 28, paddingBottom: 32, gap: 10 },
  paperTitle: { textAlign: 'center', fontSize: 24, fontWeight: '600', color: PAPER_INK },
  paperLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', borderBottomWidth: 1, borderBottomColor: PAPER_INK, paddingBottom: 4, marginTop: 12 },
  paperAmount: { textAlign: 'center', fontSize: 28, fontWeight: '600', color: PAPER_INK, borderBottomWidth: 3, borderBottomColor: PAPER_INK, paddingBottom: 6, marginTop: 12, fontVariant: ['tabular-nums'] },
  paperText: { fontSize: 13, color: PAPER_INK },
  paperSmall: { fontSize: 11, lineHeight: 17, color: PAPER_INK },
  paperFoot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 18 },
  paperStore: { textAlign: 'right', lineHeight: 20 },
  textButton: { fontSize: 15, fontWeight: '600' },
  pressedText: { opacity: 0.5 },
  pair: { flexDirection: 'row', gap: 10 },
  // 会議室予約のサインインの表示（src/screens/rooms/roomParts.tsx）と同じ
  signIn: { paddingHorizontal: 16, paddingVertical: 40, gap: 12 },
  signInTitle: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  signInText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  pairItem: { flex: 1 },
});
