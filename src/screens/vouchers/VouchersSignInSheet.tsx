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
import { Text, View } from 'react-native';

import { SignInProgress, SignInSheetFrame, signInStyles, SignInWebView, type SignInOutcome } from '../../components/SignInSheet';
import { Button } from '../../components/ui/kit';
import { failureOf } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import { useSession } from '../../session/SessionContext';
import { settleVouchersSignIn, subscribeVouchersSignIn, vouchersSignInRequested } from '../../vouchers/vouchersSignIn';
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
  // 閉じ方。決まったらシートを閉じ、閉じ終えてから知らせる（src/components/SignInSheet.tsx の SignInSheetFrame）
  const [outcome, setOutcome] = useState<SignInOutcome | null>(null);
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

  return (
    <SignInSheetFrame title="L-Connec+ にサインイン" outcome={outcome} onClose={() => setOutcome('cancel')} settle={settleVouchersSignIn}>
      {step.kind === 'web' ? (
        // Cognito と Microsoft のサインインの画面のほかへは移らない（枠は Microsoft のサインインの仕組みのものだけ）
        <SignInWebView
          url={step.url}
          isPage={allowedInVouchersSignIn}
          isFrame={allowedFrameInVouchersSignIn}
          intercept={(url, topFrame) => {
            // 戻り先（Web 版のページ）は開かない。URL のコードで、アプリがサインインを終える
            if (reachedVouchersCallback(url)) {
              void finish(url);
              return true;
            }
            if (!topFrame) return false;
            // Microsoft のサインインの入口（Cognito から送られる GET）は、会社のメールアドレスを付けて 1 度だけ開き直す
            const withHint = hinted.current ? url : vouchersSignInWithHint(url, email.current);
            if (withHint === url) return false;
            hinted.current = true;
            setStep({ kind: 'web', url: withHint });
            return true;
          }}
          // 上で止められなかったとき（Android は、送られて移る先を知らせないことがある）も、戻り先に着いたらサインインを終える
          onNavigated={(url) => {
            if (reachedVouchersCallback(url)) void finish(url);
          }}
          // サインインを終えているあいだに戻り先が返した失敗は、見ない（終えた結果で決める）
          onFailed={(e, http) => {
            if (!(http && finishing.current)) failed(e);
          }}
        />
      ) : step.kind === 'failed' ? (
        <View style={signInStyles.body}>
          <Text style={[signInStyles.lead, { color: c.text }]}>金券を利用するには、L-Connec+ へのサインインが必要です。会社の Microsoft アカウントでサインインしてください。</Text>
          <Text style={[signInStyles.lead, { color: c.danger }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
            {step.message}
          </Text>
          <Button title="もう一度サインイン" onPress={() => void begin()} />
        </View>
      ) : (
        <SignInProgress starting={step.kind === 'starting'} />
      )}
    </SignInSheetFrame>
  );
}
