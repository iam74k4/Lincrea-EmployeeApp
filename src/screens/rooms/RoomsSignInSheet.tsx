// CoCoToru（会議室予約）にサインインするシート（頼むのは src/rooms/roomsSignIn.ts。読み込みが「サインインが要る」で止まったとき）。
// SSO のユーザー名（会社のメールアドレス。前に使ったもの、なければ勤怠の社員の表のもの）は、開いたらすぐアプリが送る。
// WebView には Microsoft の画面だけを出し、メールアドレスを login_hint で渡すので、入れるのはパスワード（と多要素認証）だけ。
// 自動で進められないとき（メールアドレスが分からない・SSO が断った）だけ、メールアドレスの欄を出す。Microsoft の画面からも
// 「メールアドレスを変更」で欄に戻れる。
// CoCoToru の画面を読み終えたら、サインインできたこと（入ったのが、そのメールアドレスの人か）をアプリの通信で確かめて閉じる（止まっていた読み込みが続く）。
// WebView は開くたびに新しい保存域を使うが、iPhone はアプリの通信のクッキーを写して始まり、Android はアプリとクッキーを共有する。
// iPhone で WebView が受け取ったクッキー（SSO の印）は、画面を読み終えたと知らせる前にアプリの通信へ写る（patches/react-native-webview の直し）。
// そこで、閉じるのは読み終えたとき（onLoad）だけにする。読み始め（onNavigationStateChange は読み始めにも来る）で閉じると、印が写らない。
// 前の人のサインインは、ログアウトと別の人のログインの前に、端末のクッキーごと消す（src/rooms/roomsSource.ts）。
// CoCoToru・SSO・Microsoft のサインインの画面のほかは開かない（規約などのリンクは、端末のブラウザーで開く）。
// SSO の「ログイン情報を保存する」を付けるので、次からは最後に使ってから 30 日のうちなら、このシートは出ない。
//
// iPhone は、シート（Modal）を出しているあいだ、その下の画面から別のシートを出せない。会議室予約の画面は、
// 読み込むときに自分のシートを開いていないので、ログイン後の画面の組（src/app/(app)/_layout.tsx）に 1 つだけ置く。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { SignInProgress, SignInSheetFrame, signInStyles, SignInWebView, type SignInOutcome } from '../../components/SignInSheet';
import { Button, Field, Note, OnGlass, Section } from '../../components/ui/kit';
import { failureOf } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import { roomsSignInRequested, settleRoomsSignIn, subscribeRoomsSignIn } from '../../rooms/roomsSignIn';
import { allowedFrameInRoomsSignIn, allowedInRoomsSignIn, confirmRoomsSignIn, reachedRooms, startRoomsSignIn, suggestedRoomsUserId } from '../../rooms/roomsSource';
import { useSession } from '../../session/SessionContext';

/** SSO の欄に入れられる長さ（メールアドレスの長さの上限） */
const MAX_LENGTH = 254;

/** サインインのシートを出す所。ログイン後の画面の組に 1 つ置く */
export function RoomsSignInHost() {
  const requested = useSyncExternalStore(subscribeRoomsSignIn, roomsSignInRequested);
  return requested ? <RoomsSignInSheet /> : null;
}

type Step = { kind: 'starting' } | { kind: 'user' } | { kind: 'web'; url: string } | { kind: 'finishing' };

function RoomsSignInSheet() {
  const c = useColors();
  const { session } = useSession();
  const [userId, setUserId] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'starting' });
  const [error, setError] = useState<string | null>(null);
  // 閉じ方。決まったらシートを閉じ、閉じ終えてから知らせる（src/components/SignInSheet.tsx の SignInSheetFrame）
  const [outcome, setOutcome] = useState<SignInOutcome | null>(null);
  const finishing = useRef(false);
  // サインインに使っているメールアドレス（済んだら、入ったのがこの人かを確かめる）
  const signingInAs = useRef('');

  const close = (next: SignInOutcome) => {
    Keyboard.dismiss();
    setOutcome(next);
  };

  const failed = (e: unknown) => {
    finishing.current = false;
    setError(failureOf(e).message);
    setStep({ kind: 'user' });
  };

  // サインインが済んだ（Microsoft の画面から CoCoToru の画面に着いた・SSO の印でそのまま入れた）: 本人かを確かめて閉じる
  const finish = async () => {
    if (finishing.current || !session) return;
    finishing.current = true;
    setStep({ kind: 'finishing' });
    try {
      await confirmRoomsSignIn(session, signingInAs.current);
      close('ok');
    } catch (e) {
      failed(e);
    }
  };

  // SSO にユーザー名を送り、Microsoft の画面を開く（そのまま入れたら、確かめて閉じる）。できなければ、欄と理由を出す
  const begin = async (id: string) => {
    if (!session) return;
    signingInAs.current = id;
    setStep({ kind: 'starting' });
    setError(null);
    try {
      const result = await startRoomsSignIn(session, id);
      if (result.kind === 'signedIn') await finish();
      else setStep({ kind: 'web', url: result.url });
    } catch (e) {
      failed(e);
    }
  };

  // 開いたら、見込みのメールアドレスで始める（分からなければ欄を出す）
  const started = useRef(false);
  useEffect(() => {
    if (!session || started.current) return;
    started.current = true;
    suggestedRoomsUserId(session).then((suggested) => {
      setUserId(suggested);
      if (suggested) begin(suggested);
      else setStep({ kind: 'user' });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに一度だけ
  }, [session]);

  const next = () => {
    const id = userId.trim();
    if (!id) return;
    Keyboard.dismiss();
    begin(id);
  };

  return (
    <SignInSheetFrame title="CoCoToru にサインイン" outcome={outcome} onClose={() => close('cancel')} settle={settleRoomsSignIn}>
      {step.kind === 'web' ? (
        <>
          <Pressable
            onPress={() => {
              setError(null);
              setStep({ kind: 'user' });
            }}
            accessibilityRole="button"
            hitSlop={8}
            style={styles.change}
          >
            <Text style={[styles.changeText, { color: c.accent }]}>メールアドレスを変更</Text>
          </Pressable>
          {/* CoCoToru・SSO・Microsoft のサインインの画面のほかへは移らない（枠は Microsoft のサインインの仕組みのものだけ）。
              済んだと分かるのは、CoCoToru の画面を読み終えたとき（iPhone は、WebView のクッキーをアプリの通信へ写したあと） */}
          <SignInWebView
            url={step.url}
            isPage={allowedInRoomsSignIn}
            isFrame={allowedFrameInRoomsSignIn}
            onLoaded={(url) => {
              if (reachedRooms(url)) void finish();
            }}
            onFailed={(e) => failed(e)}
          />
        </>
      ) : step.kind === 'starting' || step.kind === 'finishing' ? (
        <SignInProgress starting={step.kind === 'starting'} />
      ) : (
        <OnGlass>
          <ScrollView contentContainerStyle={signInStyles.body} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets>
            <Text style={[signInStyles.lead, { color: c.text }]}>会議室予約を利用するには、CoCoToru へのサインインが必要です。会社のメールアドレスを入力し、Microsoft アカウントでサインインしてください。</Text>
            {error ? (
              <Text style={[signInStyles.lead, { color: c.danger }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            <Section>
              <Field
                first
                label="メールアドレス"
                value={userId}
                onChangeText={setUserId}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="username"
                autoComplete="email"
                maxLength={MAX_LENGTH}
                returnKeyType="next"
                onSubmitEditing={next}
                autoFocus={!userId}
              />
            </Section>
            <Button title="次へ" onPress={next} disabled={!userId.trim()} />
            <Note text="サインイン後は、最後の利用から 30 日間はサインインを省略できます。" />
          </ScrollView>
        </OnGlass>
      )}
    </SignInSheetFrame>
  );
}

const styles = StyleSheet.create({
  change: { alignSelf: 'flex-start', paddingHorizontal: 20, paddingBottom: 10, minHeight: 44, justifyContent: 'center' },
  changeText: { fontSize: 15, fontWeight: '600' },
});
