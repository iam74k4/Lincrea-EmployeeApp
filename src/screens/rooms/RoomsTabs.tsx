// 会議室予約の下のタブ: 空き状況・予約一覧（自分の予約）。タブは勤怠と同じ、画面の下に浮かせた板（src/components/ui/tabBar.tsx）。
// どのタブを開いているかは呼ぶ側（ルートの tab）が持つ。一度開いたタブは消さずに隠す（戻ったときに、拠点・日・スクロールがそのまま）。
// 新規予約は、空き状況の時間割で空いている時間をタップして始める（右上の＋は置かない）。
import { Stack } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { BottomBarSpace } from '../../components/ui/kit';
import { TabBar, useTabBarSpace, type TabItem } from '../../components/ui/tabBar';
import { ScreenVisible } from '../../components/ui/useServerData';
import { AvailabilityScreen } from './AvailabilityScreen';
import { MyReservationsScreen } from './MyReservationsScreen';

export type RoomsTab = 'free' | 'mine';

const TABS: readonly RoomsTab[] = ['free', 'mine'];

const TITLES: Record<RoomsTab, string> = { free: '空き状況', mine: '予約一覧' };

/** ルートの値をタブにする（知らない値は空き状況） */
export function roomsTabOf(value: string | undefined): RoomsTab {
  return TABS.find((t) => t === value) ?? 'free';
}

export function RoomsTabs({ tab, onTab }: { tab: RoomsTab; onTab: (tab: RoomsTab) => void }) {
  const [opened, setOpened] = useState<readonly RoomsTab[]>([tab]);
  if (!opened.includes(tab)) setOpened([...opened, tab]);
  const items: TabItem<RoomsTab>[] = [
    { key: 'free', label: '空き状況', icon: 'calendar' },
    { key: 'mine', label: '予約一覧', icon: 'list' },
  ];
  const screens: Record<RoomsTab, () => ReactNode> = {
    free: () => <AvailabilityScreen />,
    mine: () => <MyReservationsScreen />,
  };
  const barSpace = useTabBarSpace();
  const windowHeight = useWindowDimensions().height;
  return (
    <BottomBarSpace.Provider value={barSpace}>
      {/* タブの板の上では、なぞって戻らない（板をなぞってタブを切り替える。勤怠と同じ）。
          空き状況では、画面のどこからでも右になぞって戻る操作（iOS 26 から）をやめ、左の端からだけにする: 時間割の枠を
          長押しして右の会議室へ動かすと、戻る操作が指を取ってしまう（戻る操作を受けるかは指が触れたときに決まるので、
          動かし始めてから止めても間に合わない）。予約一覧は、どこからでも戻れるまま */}
      <Stack.Screen
        options={{
          title: TITLES[tab],
          gestureResponseDistance: { bottom: windowHeight - barSpace },
          fullScreenGestureEnabled: tab === 'free' ? false : undefined,
        }}
      />
      <View style={styles.fill}>
        {TABS.filter((t) => opened.includes(t)).map((t) => {
          const visible = t === tab;
          return (
            <View
              key={t}
              style={[StyleSheet.absoluteFill, !visible && styles.hidden]}
              pointerEvents={visible ? 'auto' : 'none'}
              accessibilityElementsHidden={!visible}
              importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
            >
              <ScreenVisible.Provider value={visible}>{screens[t]()}</ScreenVisible.Provider>
            </View>
          );
        })}
        <TabBar items={items} value={tab} onChange={onTab} />
      </View>
    </BottomBarSpace.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { opacity: 0 },
});
