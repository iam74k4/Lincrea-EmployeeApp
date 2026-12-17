// 予約一覧の上に出す、チェックイン・利用確認を待っている自分の予約（CoCoToru の「リマインド・チェックイン一覧」と同じもの）。
// 会議室の端末に IC カードを当てるのと同じチェックインを、ここから送る。一覧に出す時間と、答えないときに予約を自動で取り消すかは、
// CoCoToru の管理者が決める（src/server/cocotoru/checkin.ts）。
// 利用確認は「確定する」（使う）か「取消」（使わない。予約を取り消す。確かめてから）。答えたら知らせて、呼ぶ側が一覧を読み直す（onAnswered）。
// 待っているものがなければ何も出さない（読めなかったときも出さない。読み込みの失敗は、下の予約一覧が出す）。
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Section } from '../../components/ui/kit';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { useColors } from '../../core/theme';
import type { CheckinAnswer, CheckinItem } from '../../models/rooms';
import { rangeText } from '../../rooms/roomRules';
import { answerCheckin } from '../../rooms/roomsSource';
import { useSignedInSession } from '../../session/SessionContext';
import { cancelQuestion, shortDay } from './roomParts';

const TITLE = '会議室予約';

/** 答えたあとの知らせ */
const DONE: Record<CheckinAnswer, string> = {
  checkin: 'チェックインしました。',
  confirm: '予約を確定しました。',
  cancel: '予約を取り消しました。',
};

type Action = { answer: CheckinAnswer; label: string; tone: 'primary' | 'plain' | 'destructive' };

/** 種類ごとの押し手（Web 版の一覧と同じ。利用確認の「キャンセル」は、アプリのほかの画面と同じ「取消」） */
const ACTIONS: Record<CheckinItem['kind'], Action[]> = {
  checkin: [{ answer: 'checkin', label: 'チェックイン', tone: 'primary' }],
  confirm: [
    { answer: 'cancel', label: '取消', tone: 'destructive' },
    { answer: 'confirm', label: '確定する', tone: 'primary' },
  ],
};

export function CheckinList({ items, onAnswered }: { items: readonly CheckinItem[]; onAnswered: () => void }) {
  const session = useSignedInSession();
  const { busy, run, guard } = useWrite();
  /** 送っている押し手（「ID:答え」。その押し手にくるくるを出す） */
  const [sending, setSending] = useState<string | null>(null);

  const answer = guard(async (item: CheckinItem, a: CheckinAnswer) => {
    if (a === 'cancel' && !(await confirm(TITLE, cancelQuestion(item, item.roomName), '取消', true))) return;
    setSending(`${item.id}:${a}`);
    const ok = await run(TITLE, () => answerCheckin(session, item.id, a));
    setSending(null);
    onAnswered();
    if (ok) await notify(TITLE, DONE[a]);
  });

  const checkins = items.filter((i) => i.kind === 'checkin');
  const confirms = items.filter((i) => i.kind === 'confirm');
  const rows = (list: CheckinItem[]) =>
    list.map((item, i) => (
      <CheckinRow key={item.id} item={item} first={i === 0} sending={sending} disabled={busy} onAnswer={(a) => void answer(item, a)} />
    ));
  return (
    <>
      {checkins.length > 0 ? (
        <Section title="チェックイン" footer="チェックインしない場合、予約が自動で取り消されることがあります。">
          {rows(checkins)}
        </Section>
      ) : null}
      {confirms.length > 0 ? (
        <Section title="利用確認" footer="確定しない場合、予約が自動で取り消されることがあります。">
          {rows(confirms)}
        </Section>
      ) : null}
    </>
  );
}

function CheckinRow({
  item,
  first,
  sending,
  disabled,
  onAnswer,
}: {
  item: CheckinItem;
  first: boolean;
  sending: string | null;
  disabled: boolean;
  onAnswer: (answer: CheckinAnswer) => void;
}) {
  const c = useColors();
  const when = `${shortDay(item.date)}  ${rangeText(item.start, item.end)}`;
  const what = [item.roomName, item.title].filter(Boolean).join('・');
  const spoken = [`${shortDay(item.date)}、${rangeText(item.start, item.end)}`, item.roomName, item.title].filter(Boolean).join('、');
  const actions = ACTIONS[item.kind];
  // 押し手が 2 つの行（利用確認）は、押し手を下の段の右に置く（横に並べると、日時が折り返す）
  const stacked = actions.length > 1;
  return (
    <View style={[styles.row, stacked && styles.stacked, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}>
      <View style={styles.text} accessible accessibilityLabel={spoken}>
        <Text style={[styles.label, { color: c.text }]}>{when}</Text>
        {what ? <Text style={[styles.detail, { color: c.textSecondary }]}>{what}</Text> : null}
      </View>
      <View style={[styles.actions, stacked && styles.actionsBelow]}>
        {actions.map((a) => (
          <Pill
            key={a.answer}
            action={a}
            hint={spoken}
            busy={sending === `${item.id}:${a.answer}`}
            disabled={disabled}
            onPress={() => onAnswer(a.answer)}
          />
        ))}
      </View>
    </View>
  );
}

/** 行の右の小さな押し手（押せる範囲は、まわりを含めて高さ 44pt） */
function Pill({ action, hint, busy, disabled, onPress }: { action: Action; hint: string; busy: boolean; disabled: boolean; onPress: () => void }) {
  const c = useColors();
  const primary = action.tone === 'primary';
  const color = primary ? c.onAccent : action.tone === 'destructive' ? c.danger : c.accent;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityHint={hint}
      accessibilityState={{ disabled, busy }}
      style={({ pressed }) => [
        styles.pill,
        primary ? { backgroundColor: c.accent } : { borderColor: c.separator, borderWidth: StyleSheet.hairlineWidth },
        (pressed || (disabled && !busy)) && styles.dim,
      ]}
    >
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.pillText, { color }]}>{action.label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  text: { flexGrow: 1, flexShrink: 1, gap: 2 },
  label: { fontSize: 17, fontVariant: ['tabular-nums'] },
  detail: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  actionsBelow: { justifyContent: 'flex-end' },
  pill: { minHeight: 36, minWidth: 64, borderRadius: 18, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  pillText: { fontSize: 15, fontWeight: '600' },
  dim: { opacity: 0.55 },
});
