// ログイン後の画面の組。マイアプリ一覧 → アプリ と重ねていく。
// ヘッダーの色は、_layout.tsx のテーマ（ライト / ダーク）に任せる。
import { useCallback, useEffect, useRef } from 'react';
import { router, Stack, usePathname } from 'expo-router';

import { useAttendanceReminders } from '../../attendance/attendanceReminder';
import { ReloginHost } from '../../components/ReloginSheet';
import { RoomsSignInHost } from '../../screens/rooms/RoomsSignInSheet';
import { VouchersSignInHost } from '../../screens/vouchers/VouchersSignInSheet';

export default function AppLayout() {
  // 勤怠登録の通知（src/attendance/attendanceReminder.ts）: アプリを開くたびに予約し直し、通知を押して開いたら勤務表を開く
  // （いま勤務表かその先の画面にいるなら、もう1枚は重ねずに勤務表へ戻る）
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);
  const openTimesheet = useCallback(() => {
    const now = pathnameRef.current;
    // 勤務表を開いているときは、勤務表のタブにする（ほかのタブを開いていても）
    if (now === '/tims') return router.setParams({ tab: 'sheet' });
    if (now.startsWith('/tims/')) router.dismissTo('/tims');
    else router.push('/tims');
  }, []);
  useAttendanceReminders(openTimesheet);
  // ログインが切れたときに、画面の上で入り直すシート（src/components/ReloginSheet.tsx）と、
  // 会議室予約で CoCoToru のサインインが要るときのシート（src/screens/rooms/RoomsSignInSheet.tsx）と、
  // 金券で L-Connec+ のサインインが要るときのシート（src/screens/vouchers/VouchersSignInSheet.tsx）
  return (
    <>
      <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
        {/* 大きな見出し。下に引っぱると縮んで、上のバーに収まる（iOS 標準の動き）。いちばん下の画面なので、戻る操作はない */}
        <Stack.Screen name="index" options={{ title: 'マイアプリ', headerLargeTitle: true, headerBackVisible: false, gestureEnabled: false }} />
      </Stack>
      <ReloginHost />
      <RoomsSignInHost />
      <VouchersSignInHost />
    </>
  );
}
