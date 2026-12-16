// 承認待ち（ページの frmApply の承認待ちタブ）: あなたが承認する申請と勤務表。選んでまとめて承認できる（一括却下は作らない。却下は 1 件ずつ理由を書く）。
import { useCallback, useMemo, useState } from 'react';

import { bulkApprove, loadPending } from '../../approval/approvalSource';
import { loadTimsMe } from '../../employee/employeeSource';
import { Button, Empty, Field, Loaded, Note, Section, SwitchRow } from '../../components/ui/kit';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { confirm, notify, useWrite } from '../../components/ui/useWrite';
import { todayString } from '../../core/clock';
import type { PendingItem } from '../../models/attendance';
import { useSignedInSession } from '../../session/SessionContext';
import { applyKey, ApplyList, type ApplySelection } from './ApplyList';

export function ApprovalScreen() {
  const session = useSignedInSession();
  const today = todayString();
  const [withApproved, setWithApproved] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const { busy, run, guard } = useWrite();
  const state = useServerData(
    async (signal) => {
      const me = await loadTimsMe(session, today, { signal });
      return { me, items: await loadPending(session, me, withApproved, query, { signal }) };
    },
    [session, today, withApproved, query],
  );
  useReloadOnFocus(state.reloadIfStale);
  // 選んだもののうち、いま一覧に出ているもの（検索や読み直しで消えたものは数えない）
  const visibleSelected = state.data ? state.data.items.filter((it) => selected.has(applyKey(it))).length : 0;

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
  const canSelect = useCallback((it: PendingItem) => !withApproved && it.status === '申請中', [withApproved]);
  const selection = useMemo<ApplySelection>(() => ({ canSelect, selected, onToggle: toggle }), [canSelect, selected, toggle]);

  const approveSelected = async (items: readonly PendingItem[]) => {
    const picked = items.filter((it) => selected.has(applyKey(it)));
    if (picked.length === 0) return notify('一括承認', '申請を選択してください');
    if (!(await confirm('一括承認', `${picked.length}件の申請書を一括承認します。よろしいですか？`, '承認'))) return;
    let result: { approved: number; unsentMails: number } | null = null;
    const ok = await run('一括承認', async () => {
      result = await bulkApprove(session, picked, state.data!.me);
    });
    if (!ok || !result) return;
    const r: { approved: number; unsentMails: number } = result;
    setSelected(new Set());
    await notify('一括承認', r.unsentMails > 0 ? `承認しました。ただし、${r.unsentMails}通のメールを送れませんでした。` : '承認しました');
    state.reload();
  };

  return (
    <ApplyList
      items={state.data?.items ?? []}
      selection={selection}
      refreshing={state.refreshing}
      onRefresh={state.refresh}
      footer={
        !withApproved && visibleSelected > 0 && state.data ? <Button title={`選んだ ${visibleSelected} 件を承認する`} onPress={guard(() => approveSelected(state.data!.items))} busy={busy} /> : null
      }
      header={
        <>
          <Section>
            <SearchBox onSearch={setQuery} />
            <SwitchRow
              label="承認済も含める"
              value={withApproved}
              onValueChange={(v) => {
                setWithApproved(v);
                setSelected(new Set());
              }}
            />
          </Section>
          <Note text="左の丸で選択すると、まとめて承認できます。" />
          <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
            {({ items }) => (items.length === 0 ? <Empty text="承認待ちの申請はありません" /> : null)}
          </Loaded>
        </>
      }
    />
  );
}

/** 探す欄。打っている文字はここだけで持つ（打つたびに一覧を描き直さない）。打ち終えたら onSearch */
function SearchBox({ onSearch }: { onSearch: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <Field
      first
      label="探す"
      value={text}
      onChangeText={setText}
      onSubmitEditing={() => onSearch(text)}
      onEndEditing={() => onSearch(text)}
      placeholder="タイトル名"
      align="left"
      returnKeyType="search"
      maxLength={20}
    />
  );
}
