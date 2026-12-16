// CoCoToru（会議室予約）・L-Connec+（金券）のサインインのシートに共通の部品
// （src/screens/rooms/RoomsSignInSheet.tsx・src/screens/vouchers/VouchersSignInSheet.tsx）:
//   SignInSheetFrame … シートの枠（見出しと閉じる押し手）。閉じ方が決まったらシートを閉じ、閉じ終えてから答えを返す
//   SignInWebView    … サインインの画面を出す WebView。開いてよい画面と枠は使う側が渡し、ほかの画面は開かない
//                      （https なら端末のブラウザーで開く）。クッキーの扱いは、どのサインインも同じ（下の説明）
//   SignInProgress   … 開いている・確かめているあいだの表示
// どこに着いたら済んだか、どの画面を開いてよいかは、サインインの相手ごとに違うので、使う側が渡す。
// サインインの相手を足すときは、src/core/sheetRequest.ts で頼みを 1 つ作り、この部品でシートを作る。
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { useColors } from '../core/theme';
import { Icon } from '../platform/icons';
import { MODAL_REPORTS_DISMISS } from '../platform/modal';
import { signInNavigation } from './webViewRules';

export type SignInOutcome = 'ok' | 'cancel';

/**
 * サインインのシートの枠。outcome が決まったら閉じ、閉じ終えてから settle で答えを返す（src/components/ReloginSheet.tsx と同じ）。
 * iPhone は閉じ終えた知らせ（onDismiss）を待つ。届かなかったときのために、少し待っても返す（二度目は何もしない）
 */
export function SignInSheetFrame({
  title,
  outcome,
  onClose,
  settle,
  children,
}: {
  title: string;
  /** 閉じ方（決まるまでは出しておく） */
  outcome: SignInOutcome | null;
  /** 閉じる押し手・戻る操作（Android）。使う側が outcome を 'cancel' にする */
  onClose: () => void;
  /** 閉じ終えたときに答えを返す（src/core/sheetRequest.ts の settle） */
  settle: (outcome: SignInOutcome) => void;
  children: ReactNode;
}) {
  const c = useColors();

  useEffect(() => {
    if (!outcome) return;
    if (!MODAL_REPORTS_DISMISS) {
      settle(outcome);
      return;
    }
    const timer = setTimeout(() => settle(outcome), 1500);
    return () => clearTimeout(timer);
  }, [outcome, settle]);

  return (
    <Modal
      visible={outcome === null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      onDismiss={MODAL_REPORTS_DISMISS ? () => settle(outcome ?? 'cancel') : undefined}
    >
      {/* 上の余白は、シートが状態バーに重なるときだけ付く（Android 15 から。iPhone のシートは重ならず 0） */}
      <SafeAreaView edges={['top']} style={[styles.sheet, { backgroundColor: c.background }]}>
        <View style={styles.head}>
          <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
            {title}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12}>
            <Icon name="close" size={17} weight="semibold" tintColor={c.text} />
          </Pressable>
        </View>
        {children}
      </SafeAreaView>
    </Modal>
  );
}

/** サインインの画面を読み込めなかった（通信） */
const LOAD_FAILED = 'サインイン画面を読み込めませんでした。通信環境の良い場所で再度お試しください。';
/** サインインの画面が 400 番台・500 番台を返した */
const HTTP_FAILED = 'サインインできませんでした。再度お試しください。';

/**
 * サインインの画面を出す WebView。
 *   - アプリの通信のクッキーを渡し、受け取ったクッキー（SSO の印・Microsoft のサインイン）を返してもらう（sharedCookiesEnabled）。
 *     iPhone で WebView が受け取ったクッキーは、画面を読み終えたと知らせる前にアプリの通信へ写る（patches/react-native-webview の直し）
 *   - 開くたびにまっさらな保存域を使う（iOS。WebView に残ったクッキーは、ログアウトで消せないため。クッキーはアプリの通信の側にだけ残す）
 *   - 移ろうとする先は、まず intercept に渡す（true を返したら、使う側が引き受けたので読まない）。画面の中の枠（iOS だけが知らせる）は
 *     isFrame のものだけ読み（ブラウザーでも開かない）、上の枠は isPage のものだけ読む。ほかの https の画面は端末のブラウザーで開く
 *     （URL の見えないシートで、別のサイトを本物のサインインと見分けられないので。決まりは src/components/webViewRules.ts）
 */
export function SignInWebView({
  url,
  isPage,
  isFrame,
  intercept,
  onLoaded,
  onNavigated,
  onFailed,
}: {
  url: string;
  /** 上の枠で開いてよい画面か */
  isPage: (url: string) => boolean;
  /** 画面の中の枠（iframe）で読んでよいか */
  isFrame: (url: string) => boolean;
  /** 移ろうとする先を、読む前に見る（topFrame: 上の枠か。iOS のほかは、いつも上の枠）。true なら読まない */
  intercept?: (url: string, topFrame: boolean) => boolean;
  /** 画面を読み終えた（iPhone は、WebView のクッキーをアプリの通信へ写したあと） */
  onLoaded?: (url: string) => void;
  /** 移った（読み始めにも来る。Android は、送られて移る先を onShouldStartLoadWithRequest で知らせないことがある） */
  onNavigated?: (url: string) => void;
  /** 読み込めなかった（http: 画面が 400 番台・500 番台を返した） */
  onFailed: (error: Error, http: boolean) => void;
}) {
  return (
    <WebView
      source={{ uri: url }}
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      cacheEnabled={false}
      setSupportMultipleWindows={false}
      originWhitelist={['https://*']}
      onShouldStartLoadWithRequest={(request) => {
        const next = signInNavigation(request.url, request.isTopFrame !== false, { isPage, isFrame, intercept });
        if (next === 'browser') void Linking.openURL(request.url);
        return next === 'load';
      }}
      onNavigationStateChange={(nav) => onNavigated?.(nav.url)}
      startInLoadingState
      onLoad={({ nativeEvent: nav }) => {
        if (!nav.loading) onLoaded?.(nav.url);
      }}
      onError={() => onFailed(new Error(LOAD_FAILED), false)}
      onHttpError={(e) => {
        if (e.nativeEvent.statusCode >= 400) onFailed(new Error(HTTP_FAILED), true);
      }}
      style={styles.web}
    />
  );
}

/** サインインの画面を開いている（starting）・サインインを確かめている あいだの表示 */
export function SignInProgress({ starting }: { starting: boolean }) {
  const c = useColors();
  return (
    <View style={styles.center}>
      <ActivityIndicator color={c.textSecondary} />
      <Text style={[styles.lead, { color: c.textSecondary }]}>{starting ? 'サインイン画面を開いています…' : 'サインイン中…'}</Text>
    </View>
  );
}

/** シートの中の、説明・誤りの文と押し手を並べる所（使う側も使う） */
export const signInStyles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingBottom: 40, gap: 16 },
  lead: { fontSize: 15, lineHeight: 22, paddingHorizontal: 4 },
});

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20 },
  title: { fontSize: 20, fontWeight: '700' },
  lead: signInStyles.lead,
  web: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
});
