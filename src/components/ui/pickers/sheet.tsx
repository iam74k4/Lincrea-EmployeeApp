// 選ぶ部品を載せるシート（画面いっぱいに近い pageSheet と、中身の高さだけの小さいシート）。
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassView } from 'expo-glass-effect';

import { useGlass } from '../../GlassButton';
import { ReloginHost } from '../../ReloginSheet';
import { OnGlass } from '../kit';
import { useKeyboardOverlap } from '../useKeyboard';
import { Icon } from '../../../platform/icons';
import { MODAL_REPORTS_DISMISS } from '../../../platform/modal';
import { useColors } from '../../../core/theme';

export function Sheet({
  visible,
  title,
  onClose,
  onClosed,
  compact,
  action,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** 閉じ終えた（確かめ〔Alert〕を出してよい。src/platform/modal.ts） */
  onClosed?: () => void;
  /** 中身の高さだけの、下からのシートにする（日付・時刻・会議室の予約。後ろの画面が見えたまま選べる。後ろを押すと閉じる。キーボードが出たら、その上に上げる） */
  compact?: boolean;
  /** 見出しの右（閉じるの左）に出す押し手（いくつも選ぶシートの「追加」）。キーボードが出ていても押せるよう、下ではなく上に置く */
  action?: { title: string; onPress: () => void; disabled?: boolean };
  children: ReactNode;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const glass = useGlass();
  // 小さいシートに入力欄があるときは、キーボードの上に上げる（下の端からの余白の代わりに、キーボードに重なる高さ）
  const back = useRef<ComponentRef<typeof View>>(null);
  const keyboard = useKeyboardOverlap(back);
  // 小さいシートは、後ろを暗くしながら（フェード）、中身を下から出す
  const [rise] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!compact || !visible) return;
    rise.setValue(0);
    Animated.timing(rise, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [compact, visible, rise]);
  const closedRef = useRef(onClosed);
  useEffect(() => {
    closedRef.current = onClosed;
  }, [onClosed]);
  const wasVisible = useRef(visible);
  // 閉じ終えた知らせが届かない端末では、隠したときに知らせる
  useEffect(() => {
    if (wasVisible.current && !visible && !MODAL_REPORTS_DISMISS) closedRef.current?.();
    wasVisible.current = visible;
  }, [visible]);
  const close = (
    <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12}>
      <Icon name="close" size={17} weight="semibold" tintColor={c.text} />
    </Pressable>
  );
  const head = (
    <View style={styles.sheetHead}>
      <Text style={[styles.sheetTitle, { color: c.text }]} accessibilityRole="header">
        {title}
      </Text>
      {action ? (
        <View style={styles.sheetHeadEnd}>
          <Pressable
            onPress={action.onPress}
            disabled={action.disabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: Boolean(action.disabled) }}
            hitSlop={12}
          >
            <Text style={[styles.sheetAction, { color: action.disabled ? c.textSecondary : c.accent }]}>{action.title}</Text>
          </Pressable>
          {close}
        </View>
      ) : (
        close
      )}
    </View>
  );
  if (compact) {
    return (
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={onClose}
        onDismiss={MODAL_REPORTS_DISMISS ? () => closedRef.current?.() : undefined}
      >
        <View ref={back} style={styles.compactBack}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="閉じる" accessibilityRole="button" />
          {/* iOS 26 の小さいシートと同じく、下と左右を少しあけて浮かせる。ガラスが使えれば地を Liquid Glass に */}
          <Animated.View
            accessibilityViewIsModal
            style={[styles.compactWrap, { marginBottom: keyboard > 0 ? keyboard + 8 : Math.max(8, insets.bottom - 20) }, { transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [400, 0] }) }] }]}
          >
            {glass ? (
              <GlassView glassEffectStyle="regular" style={styles.compactCard}>
                {/* 中は地の色で塗る（ガラスは縁だけ）。透けると、後ろの画面の色（下に固定した青いボタンなど）が日付の行に写り、選んだ行のように見える */}
                <View style={[StyleSheet.absoluteFill, { backgroundColor: c.sheet }]} />
                {head}
                <OnGlass>{children}</OnGlass>
              </GlassView>
            ) : (
              // 細い線で縁を見せる
              <View style={[styles.compactCard, styles.compactPlain, { backgroundColor: c.sheet, borderColor: c.separator }]}>
                {head}
                <OnGlass>{children}</OnGlass>
              </View>
            )}
          </Animated.View>
          {/* シートを開いているあいだにログインが切れたら、このシートの上で入り直す（src/components/ReloginSheet.tsx） */}
          <ReloginHost />
        </View>
      </Modal>
    );
  }
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      onDismiss={MODAL_REPORTS_DISMISS ? () => closedRef.current?.() : undefined}
    >
      {/* 上の余白は、シートが状態バーに重なるときだけ付く（Android 15 からは端まで描くので重なる。iPhone のシートは重ならず 0） */}
      <SafeAreaView edges={['top']} style={[styles.sheet, { backgroundColor: c.background }]}>
        {head}
        <OnGlass>{children}</OnGlass>
        <ReloginHost />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  compactBack: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  compactWrap: { marginHorizontal: 8 },
  compactCard: { borderRadius: 36, overflow: 'hidden', paddingBottom: 16 },
  compactPlain: { borderWidth: StyleSheet.hairlineWidth },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20 },
  sheetTitle: { fontSize: 20, fontWeight: '700' },
  sheetHeadEnd: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  sheetAction: { fontSize: 17, fontWeight: '600' },
});
