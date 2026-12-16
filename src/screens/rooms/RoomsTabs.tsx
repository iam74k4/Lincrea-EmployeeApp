// 会議室予約の下のタブ: 空き状況・予約一覧（自分の予約）。タブは勤怠と同じ、画面の下に浮かせた板（src/components/ui/tabBar.tsx）。
// どのタブを開いているかは呼ぶ側（ルートの tab）が持つ。一度開いたタブは消さずに隠す（TabScreens。戻ったときに、拠点・日・スクロールがそのまま）。
// 新規予約は、空き状況の時間割で空いている時間をタップして始める（右上の＋は置かない）。
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { TabScreens, useTabBarBackDistance, type TabItem } from '../../components/ui/tabBar';
import { AvailabilityScreen } from './AvailabilityScreen';
import { MyReservationsScreen } from './MyReservationsScreen';

export type RoomsTab = 'free' | 'mine';

const TABS: readonly RoomsTab[] = ['free', 'mine'];

const TITLES: Record<RoomsTab, string> = { free: '空き状況', mine: '予約一覧' };

/** ルートの値をタブにする（知らない値は空き状況） */
export function roomsTabOf(value: string | undefined): RoomsTab {
  return TABS.find((t) => t === value) ?? 'free';
}

const ITEMS: TabItem<RoomsTab>[] = [
  { key: 'free', label: '空き状況', icon: 'calendar' },
  { key: 'mine', label: '予約一覧', icon: 'list' },
];

const SCREENS: Record<RoomsTab, () => ReactNode> = {
  free: () => <AvailabilityScreen />,
  mine: () => <MyReservationsScreen />,
};

export function RoomsTabs({ tab, onTab }: { tab: RoomsTab; onTab: (tab: RoomsTab) => void }) {
  const backDistance = useTabBarBackDistance();
  return (
    <>
      {/* 空き状況では、画面のどこからでも右になぞって戻る操作（iOS 26 から）をやめ、左の端からだけにする: 時間割の枠を
          長押しして右の会議室へ動かすと、戻る操作が指を取ってしまう（戻る操作を受けるかは指が触れたときに決まるので、
          動かし始めてから止めても間に合わない）。予約一覧は、どこからでも戻れるまま */}
      <Stack.Screen options={{ title: TITLES[tab], gestureResponseDistance: backDistance, fullScreenGestureEnabled: tab === 'free' ? false : undefined }} />
      <TabScreens items={ITEMS} value={tab} onChange={onTab} screens={SCREENS} />
    </>
  );
}
