// 閲覧パスワード（イントラと同じもの）を確かめるシート。ページの「パスワード入力」と同じ確かめ方（src/payslip/payslipSource.ts）。
// Face ID で覚えていれば、開いたときに Face ID で読んで確かめる（src/auth/payslipPassword.ts。今のアプリと同じ覚え方）。
// 手で入れて開けたら、次から Face ID を使うか聞く（使っていれば、覚えているものを入れ替える）。
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import type { Biometry } from '../../auth/faceId';
import {
  declinePayslipFaceId,
  enablePayslipFaceId,
  payslipBiometry,
  payslipBiometryToOffer,
  readPayslipPassword,
  renewPayslipPassword,
} from '../../auth/payslipPassword';
import { Button, Field, Note, Section } from '../../components/ui/kit';
import { Sheet } from '../../components/ui/pickers';
import { failureOf, useWithSession } from '../../components/ui/useServerData';
import { checkPassword, hasWideChar, payslipLockStamp, unlockPayslips } from '../../payslip/payslipSource';
import { PASSWORD_KEYBOARD } from '../../platform/keyboard';
import { useSignedInSession } from '../../session/SessionContext';

/** ページの欄と同じ長さ */
const MAX_LENGTH = 40;

export function PasswordSheet({ visible, onClose, onUnlocked }: { visible: boolean; onClose: () => void; onUnlocked: () => void }) {
  const session = useSignedInSession();
  const username = session.username;
  const withSession = useWithSession();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState<Biometry | null>(null);
  const tried = useRef(false);
  const reading = useRef(false);

  const check = async (value: string) => withSession(() => checkPassword(session, value));

  /** stamp は確かめを始める前に取ったもの（確かめのあいだにログアウトしたら開けない） */
  const done = (stamp: number, value: string) => {
    unlockPayslips(session, stamp, value);
    setPassword('');
    onUnlocked();
  };

  /** unlock: ボタンを押した（Face ID が止まっていたら、パスコードを聞いて動くようにする。開いたときに黙って試すときは聞かない） */
  const withBiometry = async (kind: Biometry | null = bio, unlock = false) => {
    // 読んでいる間は、もう一度読まない（開いたときの自動の 1 回とボタンが重なると、2 つ目は確かめの画面を出せずに断られる）
    if (busy || reading.current) return;
    reading.current = true;
    const stamp = payslipLockStamp();
    let read: Awaited<ReturnType<typeof readPayslipPassword>>;
    try {
      read = await readPayslipPassword(username, unlock);
    } finally {
      reading.current = false;
    }
    if (!read.ok) {
      const name = kind ?? '生体認証';
      if (read.reason === 'reset') {
        setBio(null);
        Alert.alert(`${name} の登録が変わりました`, `パスワードを入れて開いてください。開けたら、また ${name} を使えるようにできます。`);
      } else if (read.reason === 'refused') {
        // 画面を出さずに断られた（顔の登録を変えた iPhone など）。黙らずに知らせる。手で開けたら、いまの顔で入れ直す
        Alert.alert(`${name} で開けませんでした`, `確かめの画面が出ませんでした。パスワードを入れて開くと、いまの ${name} で開けるように入れ直します。`);
      }
      return;
    }
    setBusy(true);
    try {
      if (await check(read.password)) done(stamp, read.password);
      else Alert.alert('開けませんでした', '覚えているパスワードが、いまのパスワードと違います。パスワードを入れてください。');
    } catch (e) {
      Alert.alert('開けませんでした', failureOf(e).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!visible) {
      tried.current = false;
      return;
    }
    let alive = true;
    payslipBiometry(username).then((kind) => {
      if (!alive) return;
      setBio(kind);
      // 開いたときに一度だけ、Face ID で開く（ページの今のアプリと同じ）
      if (kind && !tried.current) {
        tried.current = true;
        withBiometry(kind);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, username]);

  const typed = async () => {
    const value = password;
    if (!value || busy) return;
    if (hasWideChar(value)) {
      setPassword('');
      Alert.alert('開けませんでした', 'パスワードに全角が含まれています。');
      return;
    }
    const stamp = payslipLockStamp();
    setBusy(true);
    let ok = false;
    try {
      ok = await check(value);
    } catch (e) {
      Alert.alert('開けませんでした', failureOf(e).message);
      return;
    } finally {
      setBusy(false);
    }
    if (!ok) {
      setPassword('');
      Alert.alert('開けませんでした', 'パスワードが違います。');
      return;
    }
    done(stamp, value);
    // 開けたあとに、次から Face ID を使うか聞く（使っていれば、覚えているものを新しくする）
    await renewPayslipPassword(username, value);
    const offer = await payslipBiometryToOffer(username);
    if (!offer) return;
    // シートが閉じ終えてから聞く（iPhone は、閉じる途中に出した確かめを捨てる。src/platform/modal.ts）
    askWhenClosed(() =>
      Alert.alert(`次から ${offer} で開きますか？`, `パスワードを、この端末に ${offer} 付きで覚えます。`, [
        { text: '使わない', style: 'cancel', onPress: () => declinePayslipFaceId(username) },
        { text: `${offer} を使う`, onPress: () => enablePayslipFaceId(username, value, offer) },
      ]),
    );
  };

  // 閉じ終えたあとに出す確かめ（閉じ終える前に決まったら、ここで待つ）
  const pendingAsk = useRef<(() => void) | null>(null);
  const closed = useRef(!visible);
  useEffect(() => {
    if (visible) closed.current = false;
  }, [visible]);
  const askWhenClosed = (ask: () => void) => {
    if (closed.current) ask();
    else pendingAsk.current = ask;
  };
  const onClosed = () => {
    closed.current = true;
    const ask = pendingAsk.current;
    pendingAsk.current = null;
    ask?.();
  };

  return (
    <Sheet visible={visible} title="閲覧パスワード" onClose={onClose} onClosed={onClosed}>
      <View style={styles.body}>
      <Section footer="イントラと同じパスワードです。">
        <Field
          first
          label="パスワード"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={PASSWORD_KEYBOARD}
          textContentType="password"
          maxLength={MAX_LENGTH}
          returnKeyType="go"
          onSubmitEditing={typed}
          autoFocus={!bio}
        />
      </Section>
      <Button title="開く" onPress={typed} busy={busy} disabled={!password} />
      {bio ? <Button title={`${bio} で開く`} kind="secondary" onPress={() => withBiometry(bio, true)} disabled={busy} /> : null}
      <Note text="一度開けたら、明細の一覧を閉じるまでは聞きません。" />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, gap: 16 },
});
