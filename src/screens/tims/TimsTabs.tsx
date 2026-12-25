// 勤怠 TiMS の下のタブ: 勤務表・工数・申請・承認（承認は承認者のときだけ）。タブは画面の下に浮かせたガラスの板（src/components/ui/tabBar.tsx）。
// どのタブを開いているかは呼ぶ側（ルートの tab）が持つ。一度開いたタブは消さずに隠す（TabScreens。戻ったときに、スクロールや入力がそのまま）。
// 勤務表と工数は同じ月を見る（片方で月を変えると、もう片方も変わる）。承認のタブには、承認待ちの数を出す。
import { Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { loadPending } from '../../approval/approvalSource';
import { loadTimsMe } from '../../employee/employeeSource';
import { TabScreens, useTabBarBackDistance, type TabItem } from '../../components/ui/tabBar';
import { useReloadOnFocus, useServerData } from '../../components/ui/useServerData';
import { todayString } from '../../core/clock';
import { useSignedInSession } from '../../session/SessionContext';
import { ApplyHomeScreen } from './ApplyScreens';
import { ApprovalScreen } from './ApprovalScreen';
import { AttendanceScreen } from './AttendanceScreen';
import { KosuScreen } from './KosuScreen';

export type TimsTab = 'sheet' | 'kosu' | 'apply' | 'approval';

const TABS: readonly TimsTab[] = ['sheet', 'kosu', 'apply', 'approval'];

/** 勤務表のタブで、なぞって戻れる左の端の幅（行の右スワイプとぶつからないように） */
const BACK_EDGE = 28;

/** 画面の上の見出し */
export const TIMS_TAB_TITLES: Record<TimsTab, string> = { sheet: '勤務表', kosu: '工数', apply: '各種申請', approval: '承認待ち' };

/** ルートの値をタブにする（知らない値は勤務表） */
export function timsTabOf(value: string | undefined): TimsTab {
  return TABS.find((t) => t === value) ?? 'sheet';
}

export function TimsTabs({ tab: asked, onTab, month: initialMonth }: { tab: TimsTab; onTab: (tab: TimsTab) => void; month?: string }) {
  const session = useSignedInSession();
  const today = todayString();
  const [month, setMonth] = useState(initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : today.slice(0, 7));
  const me = useServerData((signal) => loadTimsMe(session, today, { signal }), [session, today]);
  // 読めなかったとき（圏外など）だけ、戻ってきたときに読み直す（承認のタブを出すため）
  const meMissing = !me.data;
  const reloadMe = me.reload;
  useReloadOnFocus(useCallback(() => meMissing && reloadMe(), [meMissing, reloadMe]));
  const approver = me.data?.isApprover ?? false;
  // 承認者と分かるまでは、承認のタブは開かない（tab=approval を渡されても、勤務表を出す）
  const tab = asked === 'approval' && !approver ? 'sheet' : asked;

  const pending = useServerData(
    async (signal) => (approver && me.data ? (await loadPending(session, me.data, false, { signal })).items.filter((it) => it.status === '申請中').length : 0),
    [session, approver, me.data],
  );
  useReloadOnFocus(pending.reloadIfStale);
  // 承認のタブから離れたら、数を読み直す（承認した分を減らす。何も書いていなければ読まない）
  const reloadPending = pending.reloadIfStale;
  const lastTab = useRef(tab);
  useEffect(() => {
    if (lastTab.current === 'approval' && tab !== 'approval') reloadPending();
    lastTab.current = tab;
  }, [tab, reloadPending]);

  const items: TabItem<TimsTab>[] = [
    { key: 'sheet', label: '勤務表', icon: 'calendar' },
    { key: 'kosu', label: '工数', icon: 'briefcase' },
    { key: 'apply', label: '申請', icon: 'document-check' },
    ...(approver ? [{ key: 'approval' as const, label: '承認', icon: 'person-check' as const, badge: pending.data ?? undefined }] : []),
  ];
  const screens: Record<TimsTab, () => ReactNode> = {
    sheet: () => <AttendanceScreen month={month} onMonthChange={setMonth} />,
    kosu: () => <KosuScreen month={month} onMonthChange={setMonth} />,
    apply: () => <ApplyHomeScreen />,
    approval: () => <ApprovalScreen />,
  };
  const backDistance = useTabBarBackDistance();
  return (
    <>
      {/* 勤務表のタブでは、日の行を右へスワイプして申請するので、なぞって戻るのは左の端からだけにする */}
      <Stack.Screen options={{ title: TIMS_TAB_TITLES[tab], gestureResponseDistance: { ...backDistance, ...(tab === 'sheet' ? { end: BACK_EDGE } : {}) } }} />
      <TabScreens items={items} value={tab} onChange={onTab} screens={screens} />
    </>
  );
}
