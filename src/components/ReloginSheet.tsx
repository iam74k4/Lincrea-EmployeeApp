// ログインが切れたときに、いまの画面の上で入り直すシート（出すのは src/session/SessionContext.tsx の reauthenticate）。
// 書きかけの画面は、このシートの下にそのまま残る。パスワード（または Face ID）で入り直せたら、止まっていた読み込み・保存を続ける。
// 閉じたら、入り直さずに画面に戻る（読み込み・保存は失敗として「もう一度」を出し、次にサーバーへ行くときに、また聞く）。
// ログアウトしたら、ログイン画面へ。
//
// iPhone は、シート（Modal）を出しているあいだ、その下の画面から別のシートを出せない（出しても見えず、答えを待ったまま止まる）。
// そこで、シートを出せる所（ログイン後の画面の組と、開いているシートの中）に ReloginHost を置き、いちばん上のものが出す。
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field, Note, OnGlass, Section } from './ui/kit';
import { useColors } from '../core/theme';
import { Icon } from '../platform/icons';
import { PASSWORD_KEYBOARD } from '../platform/keyboard';
import { MODAL_REPORTS_DISMISS } from '../platform/modal';
import { reloginBiometry, reloginWithBiometrics, reloginWithPassword, type Relogin } from '../session/relogin';
import { useSession, type ReloginOutcome, type ReloginRequest } from '../session/SessionContext';

/** ページの欄と同じ長さ */
const MAX_LENGTH = 40;

// シートを出せる所（開いた順。いちばん後ろが、いま前に出ているもの）
const hosts: object[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const topHost = () => hosts[hosts.length - 1] ?? null;

/** 入り直しのシートを出す所。ログイン後の画面の組と、シート（Modal）の中に置く。いちばん上の1つだけが出す */
export function ReloginHost() {
  const [id] = useState(() => ({}));
  useEffect(() => {
    hosts.push(id);
    listeners.forEach((listener) => listener());
    return () => {
      hosts.splice(hosts.indexOf(id), 1);
      listeners.forEach((listener) => listener());
    };
  }, [id]);
  const top = useSyncExternalStore(subscribe, topHost) === id;
  const { relogin } = useSession();
  return top && relogin ? <ReloginSheet request={relogin} /> : null;
}

function ReloginSheet({ request }: { request: ReloginRequest }) {
  const c = useColors();
  const { session, finishRelogin } = useSession();
  const username = session?.username ?? '';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'password' | 'biometrics' | null>(null);
  const [error, setError] = useState(request.message);
  const [bio, setBio] = useState(request.biometry);
  // 閉じ方。決まったらシートを閉じ、閉じ終えてから知らせる（閉じる途中で、待っていた画面が確かめを出すと、iPhone が捨てる）
  const [outcome, setOutcome] = useState<ReloginOutcome | null>(null);

  useEffect(() => {
    if (!outcome) return;
    // 閉じ終えた知らせが届かない端末では、隠したときに知らせる。届く端末でも、届かなかったときのために少し待って知らせる（二度目は何もしない）
    if (!MODAL_REPORTS_DISMISS) {
      finishRelogin(outcome);
      return;
    }
    const timer = setTimeout(() => finishRelogin(outcome), 1500);
    return () => clearTimeout(timer);
  }, [outcome, finishRelogin]);

  const close = (next: ReloginOutcome) => {
    Keyboard.dismiss();
    setPassword('');
    setOutcome(next);
  };

  const after = (result: Relogin) => {
    if (result.ok) close('ok');
    else setError(result.message);
  };

  const submit = async () => {
    if (!password || busy) return;
    setBusy('password');
    setError(null);
    const result = await reloginWithPassword(username, password);
    setBusy(null);
    if (!result.ok) setPassword('');
    after(result);
  };

  const withBiometrics = async () => {
    if (busy) return;
    setBusy('biometrics');
    setError(null);
    const result = await reloginWithBiometrics(username, true); // 押したので、Face ID が止まっていたらパスコードを聞く
    setBusy(null);
    after(result);
    // 鍵が使えなくなっていたら（登録が変わった・期限が切れた）、ボタンを消す
    if (!result.ok) setBio(await reloginBiometry(username));
  };

  return (
    <Modal
      visible={outcome === null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => close('cancel')}
      onDismiss={MODAL_REPORTS_DISMISS ? () => finishRelogin(outcome ?? 'cancel') : undefined}
    >
      {/* 上の余白は、シートが状態バーに重なるときだけ付く（Android 15 から。iPhone のシートは重ならず 0） */}
      <SafeAreaView edges={['top']} style={[styles.sheet, { backgroundColor: c.background }]}>
        <View style={styles.head}>
          <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
            ログインし直す
          </Text>
          <Pressable onPress={() => close('cancel')} accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12} disabled={busy !== null}>
            <Icon name="close" size={17} weight="semibold" tintColor={c.text} />
          </Pressable>
        </View>
        <OnGlass>
          <ScrollView
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
          >
            <Text style={[styles.lead, { color: c.text }]}>
              ログインの有効期限が切れました。ログインし直すと、入力中の内容はそのままで続けられます。
            </Text>
            {error ? (
              <Text style={[styles.lead, { color: c.danger }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            {bio ? <Button title={`${bio} でログイン`} kind="secondary" onPress={withBiometrics} busy={busy === 'biometrics'} disabled={busy !== null} /> : null}
            <Section>
              <Field first label="ユーザー名" value={username} editable={false} />
              <Field
                label="パスワード"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={PASSWORD_KEYBOARD}
                textContentType="password"
                autoComplete="current-password"
                maxLength={MAX_LENGTH}
                returnKeyType="go"
                onSubmitEditing={submit}
                autoFocus={!request.biometry}
              />
            </Section>
            <Button title="ログイン" onPress={submit} busy={busy === 'password'} disabled={!password || busy !== null} />
            <View style={styles.leave}>
              <Button title="ログアウト" kind="destructive" onPress={() => close('signOut')} disabled={busy !== null} />
              <Note text="ログアウトすると、入力中の内容は消えます。" />
            </View>
          </ScrollView>
        </OnGlass>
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
  leave: { marginTop: 16, gap: 8 },
});
