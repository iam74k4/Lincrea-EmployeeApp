// 承認者を確かめて申請する（ページの frmAuthorizer「承認者確認フォーム」）。
// 第1承認者は承認ルートの 1 次を入れておく。第2承認者は勤務表の申請だけルートの 2 次を入れておく（空なら第1承認者だけで終わる）。
import { useCallback, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { defaultApprovers, type Candidate } from '../../attendance/approverRules';
import { loadApproverCandidates } from '../../attendance/timsSource';
import { ReloginHost } from '../../components/ReloginSheet';
import { Button, Note, OnGlass, Section } from '../../components/ui/kit';
import { SearchField, type Found } from '../../components/ui/pickers';
import { useWithSession } from '../../components/ui/useServerData';
import { notify } from '../../components/ui/useWrite';
import { useColors } from '../../core/theme';
import type { TimsPerson } from '../../models/attendance';
import type { Approver } from '../../models/employee';
import { useSignedInSession } from '../../session/SessionContext';

type Props = {
  visible: boolean;
  applicant: TimsPerson;
  viewer: TimsPerson;
  /** 申請の対象日（勤務表はその月の 1 日） */
  date: string;
  forMonth: boolean;
  busy: boolean;
  onSubmit: (first: Approver, second: Approver | null) => void;
  onClose: () => void;
};

export function ApproverSheet(props: Props) {
  const c = useColors();
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      {/* シートの中のボタンは、浮かせるボタン（ガラス） */}
      {/* 状態バーに重なるとき（Android 15 から）だけ、上をあける */}
      <SafeAreaView edges={['top']} style={[styles.fill, { backgroundColor: c.background }]}>
        <OnGlass>{props.visible ? <ApproverForm {...props} /> : null}</OnGlass>
        {/* 承認者を探しているあいだにログインが切れたら、このシートの上で入り直す */}
        <ReloginHost />
      </SafeAreaView>
    </Modal>
  );
}

/** 開くたびに、承認ルートの初期値から始める */
function ApproverForm({ applicant, viewer, date, forMonth, busy, onSubmit, onClose }: Props) {
  const c = useColors();
  const session = useSignedInSession();
  const withSession = useWithSession();
  const [first, setFirst] = useState<Approver | null>(() => defaultApprovers(applicant, date, forMonth).first);
  const [second, setSecond] = useState<Approver | null>(() => defaultApprovers(applicant, date, forMonth).second);
  // 候補は最初の検索で 1 回だけ読み、読み中の約束ごと覚える（state にすると、読み終えたときに search が作り直され、
  // 検索欄がもう一度検索して、最初の検索が 2 回走る。2 つの欄が同時に読み始めても、読むのは 1 回）
  const candidates = useRef<Promise<Candidate[]> | null>(null);

  const search = useCallback(
    async (text: string): Promise<Found<Approver>[]> => {
      if (!candidates.current) {
        const pending = withSession(() => loadApproverCandidates(session, applicant, date, viewer));
        candidates.current = pending;
        // 読めなかったら覚えない（次の検索で読み直す）
        pending.catch(() => {
          if (candidates.current === pending) candidates.current = null;
        });
      }
      const list = await candidates.current;
      // 社員番号・名前・かな・組織名に含む（ページの frmSelEmp）
      const q = text.trim();
      return list
        .filter((e) => !q || [e.empNo, e.name, e.kana, e.deptName].some((v) => v.includes(q)))
        .slice(0, 100)
        .map((e) => ({
          key: e.empNo,
          label: e.name,
          detail: e.deptName,
          value: { empNo: e.empNo, name: e.name },
        }));
    },
    [withSession, session, applicant, date, viewer],
  );

  return (
    <>
      <View style={styles.head}>
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
          承認者の確認
        </Text>
        <Button title="キャンセル" kind="secondary" onPress={onClose} disabled={busy} />
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Section>
          <SearchField first label="第1承認者" value={first?.name ?? ''} search={search} onPick={setFirst} placeholder="選択（必須）" hint="社員番号・名前・かな・組織名" />
          <SearchField label="第2承認者" value={second?.name ?? ''} search={search} onPick={setSecond} placeholder="なし" hint="社員番号・名前・かな・組織名" />
        </Section>
        {second ? <Button title="第2承認者を外す" kind="secondary" onPress={() => setSecond(null)} disabled={busy} /> : null}
        <Note text="第2承認者を選ばなければ、第1承認者の承認で終わります。" />
        <Button
          title="申請する"
          busy={busy}
          onPress={() => {
            if (!first) {
              void notify('承認者', '第1承認者を選択してください');
              return;
            }
            onSubmit(first, second);
          }}
        />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
  },
  title: { fontSize: 20, fontWeight: '700' },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
});
