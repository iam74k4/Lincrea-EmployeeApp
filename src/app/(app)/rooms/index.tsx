// 会議室予約: 下のタブ（tab: free 空き状況・mine 自分の予約）。見出しはタブの側で決める
import { router, useLocalSearchParams } from 'expo-router';

import { roomsTabOf, RoomsTabs } from '../../../screens/rooms/RoomsTabs';

export default function Route() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return <RoomsTabs tab={roomsTabOf(tab ? String(tab) : undefined)} onTab={(t) => router.setParams({ tab: t })} />;
}
