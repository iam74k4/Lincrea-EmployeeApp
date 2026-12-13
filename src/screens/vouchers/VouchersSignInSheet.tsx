// L-Connec+（金券）にサインインするシート（頼むのは src/vouchers/vouchersSignIn.ts。読み込みが「サインインが要る」で止まったとき）。
// WebView に L-Connec+ のサインイン（Cognito）を開くと、すぐ会社の Microsoft の画面へ送られる。その URL に会社のメールアドレス
// （勤怠の社員の表のもの）を login_hint で付けて開き直すので、入れるのはパスワード（と多要素認証）だけ。そこでサインインすると
// Cognito が Web 版の戻り先へ送るので、WebView はそこへ移る瞬間に止め（開かない）、アプリが自分でサインインを終える
// （入ったのが EZCraft にログインしている人かを確かめてから閉じ、止まっていた読み込みが続く）。
// 開くのは Cognito と Microsoft のサインインの画面だけ（規約などのリンクは、端末のブラウザーで開く）。
// WebView は開くたびに新しい保存域を使う（iPhone はアプリの通信のクッキーを写して始まり、Android はアプリとクッキーを共有する。
// 会議室予約で Microsoft にサインインしていれば、パスワードを入れずに進むことがある）。前の人のサインインは、ログアウトと
// 別の人のログインの前に、端末のクッキーごと消す（src/vouchers/vouchersSource.ts・src/rooms/roomsSource.ts）。
// サインインのあとは、更新用のトークンで入り直すので、しばらく（Cognito の決まりの日数）このシートは出ない。
//
// iPhone は、シート（Modal）を出しているあいだ、その下の画面から別のシートを出せない。金券の画面は、読み込むときに
// 自分のシートを開いていないので、ログイン後の画面の組（src/app/(app)/_layout.tsx）に 1 つだけ置く（会議室予約と同じ）。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { Button } from '../../components/ui/kit';
import { failureOf } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import { Icon } from '../../platform/icons';
import { MODAL_REPORTS_DISMISS } from '../../platform/modal';
import { useSession } from '../../session/SessionContext';
import { settleVouchersSignIn, subscribeVouchersSignIn, vouchersSignInRequested, type VouchersSignInOutcome } from '../../vouchers/vouchersSignIn';
import { allowedFrameInVouchersSignIn, allowedInVouchersSignIn, expectedEmail, finishVouchersSignIn, reachedVouchersCallback, startVouchersSignIn, vouchersSignInWithHint } from '../../vouchers/vouchersSource';

/** サインインのシートを出す所。ログイン後の画面の組に 1 つ置く */
export function VouchersSignInHost() {
  const requested = useSyncExternalStore(subscribeVouchersSignIn, vouchersSignInRequested);
  return requested ? <VouchersSignInSheet /> : null;
}

type Step = { kind: 'starting' } | { kind: 'web'; url: string } | { kind: 'finishing' } | { kind: 'failed'; message: string };

function VouchersSignInSheet() {
  const c = useColors();
  const { session } = useSession();
  const [step, setStep] = useState<Step>({ kind: 'starting' });
  // 閉じ方。決まったらシートを閉じ、閉じ終えてから知らせる（src/screens/rooms/RoomsSignInSheet.tsx と同じ）
  const [outcome, setOutcome] = useState<VouchersSignInOutcome | null>(null);
  const finishing = useRef(false);
  // Microsoft の画面に渡す会社のメールアドレス（分からなければ空。Microsoft の画面で入れる）
  const email = useRef('');
  // メールアドレスを付けて開き直したか（サインインを始めるたびに 1 度だけ。入口のほかは付けない）
  const hinted = useRef(false);

  const failed = (e: unknown) => {
    finishing.current = false;
    setStep({ kind: 'failed', message: failureOf(e).message });
  };

  // Cognito の画面（そこから Microsoft）を開く
  const begin = async () => {
    finishing.current = false;
    hinted.current = false;
    setStep({ kind: 'starting' });
    try {
      if (session && !email.current) email.current = await expectedEmail(session);
      setStep({ kind: 'web', url: await startVouchersSignIn() });
    } catch (e) {
      failed(e);
    }
  };

  // 戻り先に着いた（Microsoft でのサインインが済んだ・断られた）: サインインを終え、本人かを確かめて閉じる
  const finish = async (url: string) => {
    if (finishing.current || !session) return;
    finishing.current = true;
    setStep({ kind: 'finishing' });
    try {
      await finishVouchersSignIn(session, url);
      setOutcome('ok');
    } catch (e) {
      failed(e);
    }
  };

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに一度だけ
  }, []);

  useEffect(() => {
    if (!outcome) return;
    if (!MODAL_REPORTS_DISMISS) {
      settleVouchersSignIn(outcome);
      return;
    }
    const timer = setTimeout(() => settleVouchersSignIn(outcome), 1500);
    return () => clearTimeout(timer);
  }, [outcome]);

  return (
    <Modal
      visible={outcome === null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => setOutcome('cancel')}
      onDismiss={MODAL_REPORTS_DISMISS ? () => settleVouchersSignIn(outcome ?? 'cancel') : undefined}
    >
      {/* 上の余白は、シートが状態バーに重なるときだけ付く（Android 15 から。iPhone のシートは重ならず 0） */}
      <SafeAreaView edges={['top']} style={[styles.sheet, { backgroundColor: c.background }]}>
        <View style={styles.head}>
          <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
            L-Connec+ にサインイン
          </Text>
          <Pressable onPress={() => setOutcome('cancel')} accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12}>
            <Icon name="close" size={17} weight="semibold" tintColor={c.text} />
          </Pressable>
        </View>
        {step.kind === 'web' ? (
          <WebView
            source={{ uri: step.url }}
            // 会議室予約などで受け取った Microsoft のサインインを渡す（パスワードを入れ直さずに済むことがある）
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            // 開くたびにまっさらな保存域を使う（iOS。WebView に残ったクッキーは、ログアウトで消せないため）
            cacheEnabled={false}
            setSupportMultipleWindows={false}
            originWhitelist={['https://*']}
            onShouldStartLoadWithRequest={(request) => {
              // 戻り先（Web 版のページ）は開かない。URL のコードで、アプリがサインインを終える
              if (reachedVouchersCallback(request.url)) {
                void finish(request.url);
                return false;
              }
              // 画面の中の枠（iOS だけが知らせる）は、Microsoft のサインインの仕組みのものだけ読む（ブラウザーでも開かない）
              if (request.isTopFrame === false) return allowedFrameInVouchersSignIn(request.url);
              // Microsoft のサインインの入口（Cognito から送られる GET）は、会社のメールアドレスを付けて 1 度だけ開き直す
              const withHint = hinted.current ? request.url : vouchersSignInWithHint(request.url, email.current);
              if (withHint !== request.url) {
                hinted.current = true;
                setStep({ kind: 'web', url: withHint });
                return false;
              }
              if (allowedInVouchersSignIn(request.url)) return true;
              if (request.url.startsWith('https://')) void Linking.openURL(request.url);
              return false;
            }}
            // 上で止められなかったとき（Android は、送られて移る先を知らせないことがある）も、戻り先に着いたらサインインを終える
            onNavigationStateChange={(nav) => {
              if (reachedVouchersCallback(nav.url)) void finish(nav.url);
            }}
            startInLoadingState
            onError={() => failed(new Error('サインイン画面を読み込めませんでした。通信環境の良い場所で再度お試しください。'))}
            onHttpError={(e) => {
              if (e.nativeEvent.statusCode >= 400 && !finishing.current) failed(new Error('サインインできませんでした。再度お試しください。'));
            }}
            style={styles.web}
          />
        ) : step.kind === 'failed' ? (
          <View style={styles.body}>
            <Text style={[styles.lead, { color: c.text }]}>金券を利用するには、L-Connec+ へのサインインが必要です。会社の Microsoft アカウントでサインインしてください。</Text>
            <Text style={[styles.lead, { color: c.danger }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {step.message}
            </Text>
            <Button title="もう一度サインイン" onPress={() => void begin()} />
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={c.textSecondary} />
            <Text style={[styles.lead, { color: c.textSecondary }]}>{step.kind === 'starting' ? 'サインイン画面を開いています…' : 'サインイン中…'}</Text>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20 },
  title: { fontSize: 20, fontWeight: '700' },
  body: { paddingHorizontal: 16, paddingBottom: 40, gap: 16 },
  lead: { fontSize: 15, lineHeight: 22, paddingHorizontal: 4 },
  web: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
});
