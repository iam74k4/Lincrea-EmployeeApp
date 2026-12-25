// 承認待ち（ページの frmApply の承認待ちタブ）: あなたが承認する申請と勤務表。選んでまとめて承認できる（一括却下は作らない。却下は 1 件ずつ理由を書く）。
// いちばん上の行から、チームの有休取得日数を開く。
// ページはタイトルの文字で探すが、一覧にタイトルは出ていないので、氏名・申請の種別・承認状況から選んで絞る。
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { bulkApprove, loadPending, loadPendingKinds } from '../../approval/approvalSource';
import { kindsOfLabel, matchesPending, PENDING_STATES, pendingChoices, type PendingKind, type PendingPerson, type PendingState } from '../../approval/pendingFilter';
import { loadTimsMe } from '../../employee/employeeSource';
import { Button, Empty, Loaded, Note, Row, Section } from '../../components/ui/kit';
import { SelectField } from '../../components/ui/pickers';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import type { PendingFilter, PendingItem } from '../../models/attendance';
import { useSignedInSession } from '../../session/SessionContext';
import { applyKey, ApplyList, type ApplySelection } from './ApplyList';

const NO_ITEMS: readonly PendingItem[] = [];
const NO_KINDS: readonly PendingKind[] = [];

export function ApprovalScreen() {
  const session = useSignedInSession();
  const today = todayString();
  const [progress, setProgress] = useState<PendingState>('waiting');
  const [person, setPerson] = useState<PendingPerson | null>(null);
  const [kind, setKind] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const { busy, get, guard } = useWrite();
  const waiting = progress === 'waiting';
  const state = useServerData(
    async (signal) => {
      const [me, kinds] = await Promise.all([loadTimsMe(session, today, { signal }), loadPendingKinds(session, { signal })]);
      return { me, kinds, ...(await loadPending(session, me, !waiting, { signal })) };
    },
    [session, today, waiting],
  );
  const { data } = state;
  const all = data?.items ?? NO_ITEMS;
  const groups = data?.kinds ?? NO_KINDS;
  const status = progress === 'waiting' || progress === 'all' ? '' : progress;
  const filter = useMemo<PendingFilter>(() => ({ empNo: person?.empNo ?? '', kinds: kindsOfLabel(groups, kind), status }), [person, groups, kind, status]);
  const filtering = person !== null || kind !== '' || status !== '';
  // ふつうは読んだ一覧を手元で絞る。件数の上限で切られた一覧だけは、古い申請が漏れないように、条件を付けて読み直す
  // （承認待ちとほかを切り替えると data が一度消えて rereads が false に戻るので、waiting は deps に要らない。入れると、前の一覧のまま 1 回むだに読む）
  const rereads = filtering && Boolean(data?.partial);
  const narrowed = useServerData(
    async (signal) => (rereads && data ? (await loadPending(session, data.me, !waiting, { signal, filter })).items : null),
    [session, rereads, person, kind, status],
  );
  const source = rereads ? (narrowed.data ?? NO_ITEMS) : all;
  const items = useMemo(() => source.filter((it) => matchesPending(it, filter)), [source, filter]);
  const partial = data?.partial ?? false;
  // 氏名と種別の選択肢は、いまの承認状況にある物から作る（上限で切られていて件数を出さないときは、読めた物全部から）
  const choices = useMemo(
    () => pendingChoices(partial || !status ? all : all.filter((it) => it.status === status), groups, person, kind, partial),
    [all, groups, person, kind, status, partial],
  );
  useReloadOnFocus(state.reloadIfStale);
  useReloadOnFocus(narrowed.reloadIfStale);
  // 選んだもののうち、いま一覧に出ているもの（絞り込みや読み直しで消えたものは数えない）
  const visibleSelected = items.filter((it) => selected.has(applyKey(it))).length;

  // 丸を押したときは、押した行だけを描き直す（関数は作り直さない）
  const toggle = useCallback(
    (key: string) =>
      setSelected((s) => {
        const next = new Set(s);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );
  const canSelect = useCallback((it: PendingItem) => waiting && it.status === '申請中', [waiting]);
  const selection = useMemo<ApplySelection>(() => ({ canSelect, selected, onToggle: toggle }), [canSelect, selected, toggle]);

  const approveSelected = async () => {
    const picked = items.filter((it) => selected.has(applyKey(it)));
    if (picked.length === 0) return notify('一括承認', '申請を選択してください');
    if (!(await confirm('一括承認', `${picked.length}件の申請書を一括承認します。よろしいですか？`, '承認'))) return;
    const r = await get('一括承認', () => bulkApprove(session, picked, data!.me));
    if (!r) return;
    setSelected(new Set());
    await notify('一括承認', r.unsentMails > 0 ? `承認しました。ただし、${r.unsentMails}通のメールを送れませんでした。` : '承認しました');
    state.reload();
    narrowed.reload();
  };

  const emptyNote = () => (items.length === 0 ? <Empty text={waiting && !filtering ? '承認待ちの申請はありません' : '条件に合う申請はありません'} /> : null);

  return (
    <ApplyList
      items={items}
      selection={selection}
      refreshing={state.refreshing || narrowed.refreshing}
      onRefresh={() => {
        state.refresh();
        narrowed.refresh();
      }}
      footer={
        waiting && visibleSelected > 0 && data ? <Button title={`承認（${visibleSelected}件）`} onPress={guard(approveSelected)} busy={busy} /> : null
      }
      header={
        <>
          <Section>
            <Row first label="チームの有休取得日数" onPress={() => router.push('/tims/team-leave')} />
          </Section>
          <Section>
            <SelectField
              first
              label="氏名"
              value={person?.empNo ?? ''}
              options={choices.people}
              onChange={(empNo) => setPerson(empNo ? { empNo, name: choices.people.find((p) => p.value === empNo)?.label ?? '' } : null)}
              placeholder="すべて"
            />
            <SelectField label="申請の種別" value={kind} options={choices.kinds} onChange={setKind} placeholder="すべて" />
            <SelectField
              label="承認状況"
              value={progress}
              options={PENDING_STATES}
              onChange={(v) => {
                setProgress(v);
                setSelected(new Set());
              }}
            />
          </Section>
          {waiting ? <Note text="丸で選ぶと、まとめて承認できます。" /> : null}
          <Loaded data={data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
            {() =>
              rereads ? (
                <Loaded data={narrowed.data} failure={narrowed.failure} loading={narrowed.loading} onRetry={narrowed.reload}>
                  {emptyNote}
                </Loaded>
              ) : (
                emptyNote()
              )
            }
          </Loaded>
        </>
      }
    />
  );
}
