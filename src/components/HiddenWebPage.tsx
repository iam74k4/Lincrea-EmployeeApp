// 見えない Web 画面: 会社のページを裏で開き、読み込んだあとに JS を入れて、ページからの知らせ（postMessage）を受け取る。
// アプリの画面はアプリが描くが、ページにしかできないこと（明細の公式の PDF を作るなど）だけに使う。
// ログインは、アプリの通信が受け取った Cookie をそのまま使う（iOS は sharedCookiesEnabled。Android は Cookie を共有する）。
// 押せない・見えない（透明・触れない）が、ページの JS がふつうに動くように、画面の大きさは持たせる。
// 読むのは、開いたページと同じホストだけ。ほかのページからの知らせは受け取らない（src/components/webViewRules.ts）。
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { hiddenPageMayLoad, onHiddenPageHost } from './webViewRules';

/** 読まない先を、端末のブラウザーやほかのアプリに渡させない（react-native-webview は、originWhitelist に合わない先を端末で開く） */
const EVERY_ORIGIN = ['*'];

export function HiddenWebPage({
  uri,
  script,
  onMessage,
  onFailed,
}: {
  uri: string;
  /** 読み込んだあとに入れる JS（最後の式は true にする） */
  script: string;
  onMessage: (data: string) => void;
  /** ページを読み込めなかった（通信・HTTP のエラー） */
  onFailed: () => void;
}) {
  return (
    <View style={styles.box} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView
        source={{ uri }}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        javaScriptEnabled
        injectedJavaScript={script}
        originWhitelist={EVERY_ORIGIN}
        // 上の枠は、開いたページと同じホストだけ（入れる JS を、ほかのサイトで動かさない）。読まない先は、どこでも開かない
        onShouldStartLoadWithRequest={(request) => hiddenPageMayLoad(request.url, uri, request.isTopFrame !== false)}
        // 開いたページと同じホストからの知らせだけを受け取る
        onMessage={(e) => {
          if (onHiddenPageHost(e.nativeEvent.url, uri)) onMessage(e.nativeEvent.data);
        }}
        onError={onFailed}
        onHttpError={(e) => {
          if (e.nativeEvent.statusCode >= 400) onFailed();
        }}
        // ページが別の窓を開こうとしても、開かない（帳票は窓を開かずに受け取る）
        setSupportMultipleWindows={false}
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute', left: 0, top: 0, width: 390, height: 800, opacity: 0 },
  web: { flex: 1, backgroundColor: 'transparent' },
});
