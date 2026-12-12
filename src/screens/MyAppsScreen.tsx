// マイアプリ一覧（ログイン後の最初の画面）。Web 版の /main/#/application/ にあたる。ルートは src/app/(app)/index.tsx。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, Stack, useFocusEffect } from 'expo-router';

import { describeError, SessionExpiredError } from '../server/http';
import { fetchMyApps } from '../myApps/myAppsSource';
import type { MyApp } from '../models/myApp';
import { logout } from '../auth/login';
import { versionLabel } from '../core/appVersion';
import { MyAppRow } from '../components/MyAppRow';
import { useWithSession } from '../components/ui/useServerData';
import { Icon } from '../platform/icons';
import { appOrder, displayName, knownApp } from '../myApps/knownApps';
import { appsBySystem } from '../myApps/extraApps';
import { useSession } from '../session/SessionContext';
import { isDemoSession } from '../demo/demoAccount';
import { DEMO_APPS } from '../demo/demoApps';
import { SHORTCUTS, type Shortcut } from '../shortcuts/shortcuts';
import { loadCachedApps, saveCachedApps } from '../myApps/myAppsCache';
import { sizes, useColors, type Colors } from '../core/theme';

/** アプリがこの数より多いときだけ、検索バーを出す */
const SEARCH_FROM = 8;
/** これより短い間に続けて押したら、二度押しとして2回目を無視する */
const DOUBLE_TAP_MS = 800;

/** 二度押しか（前に押してから DOUBLE_TAP_MS たっていない）。二度押しでなければ、押した時刻を覚える。押したときに呼ぶ */
function isDoubleTap(last: { current: number }): boolean {
  const now = Date.now();
  if (now - last.current < DOUBLE_TAP_MS) return true;
  last.current = now;
  return false;
}

export function MyAppsScreen() {
  const { session, signOut } = useSession();
  const withSession = useWithSession();
  const c = useColors();
  const styles = useMemo(() => createStyles(c), [c]); // ライト / ダークが切り替わったら作り直す

  // ① 画面が覚えておくこと
  const [apps, setApps] = useState<MyApp[] | null>(null); // null = まだ読み込んでいない
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');

  // ② 一覧を読み込む。
  // 起動してすぐは、前回の一覧（端末の控え。src/myApps/myAppsCache.ts）を出しておき、サーバーの返事が来たら入れ替える
  // （サーバーに聞き終わるまで、一覧が空のまま待たせない）。聞けなかったときは、控えの一覧は引っ込めて、失敗を出す
  const username = session?.username ?? '';
  // 審査用のデモ: 一覧は見本（サーバーに聞かない・控えも使わない）。アプリと近道は、ふつうと同じ画面を開き、各機能が見本のデータを返す（src/demo/）
  const demo = isDemoSession(session);
  const fresh = useRef(false); // サーバーから読んだ一覧を出したか（出したあとは、控えで上書きしない）
  const fromCache = useRef(false); // いま出している一覧が、控えか
  useEffect(() => {
    if (demo) return;
    let active = true;
    loadCachedApps(username).then((cached) => {
      if (!active || !cached || fresh.current) return;
      fromCache.current = true;
      setApps((current) => current ?? cached);
    });
    return () => {
      active = false;
    };
  }, [username, demo]);
  const handleError = useCallback(
    (e: unknown) => {
      // 控えの一覧を出していたら引っ込める（つながらないことを、空の一覧の「もう一度読み込む」で伝える）
      if (fromCache.current) {
        fromCache.current = false;
        setApps(null);
      }
      // ログインが切れて入り直さずにログアウトした（守り役がログイン画面へ戻す）
      if (e instanceof SessionExpiredError) return;
      setError(describeError(e));
    },
    [],
  );

  // サーバーに聞き直して、一覧を入れ替える。読み込み中は、いま出ている一覧をそのまま見せておく。
  // 返事が来たときに、この画面が前に出ていなければ（アプリを開いていれば）、結果は捨てる。
  // 捨てるかどうかは、返事が来たときに決める。頼んだときの画面で決めると、読み込み中に一度離れて戻ってきたとき、
  // 戻ってきたときの読み込みは「読み込み中」で飛ばされ、前の読み込みの結果も捨てられて、一覧が出ないままになっていた
  const focusedRef = useRef(true);
  const loading = useRef<Promise<void> | null>(null);
  const fetchAndShow = useCallback((): Promise<void> => {
    // 読み込みが重ならないように（読み込み中に頼まれたら、その読み込みが終わるのを待つ）
    if (loading.current) return loading.current;
    const run = (async () => {
      try {
        // ログインが切れていたら、その場で入り直して、もう一度読む（入り直すときにつながらなかっただけなら、「つながりません」を出す）
        const result: MyApp[] = demo ? DEMO_APPS : await withSession(fetchMyApps);
        if (focusedRef.current) {
          fresh.current = true;
          fromCache.current = false;
          setApps(result);
          setError(null);
          if (!demo) saveCachedApps(username, result);
        }
      } catch (e) {
        if (focusedRef.current) handleError(e);
      }
    })().finally(() => {
      loading.current = null;
    });
    loading.current = run;
    return run;
  }, [handleError, withSession, username, demo]);

  // この画面が前に出るたびに読み直す。
  //   - 最初に開いたとき
  //   - アプリの画面から戻ってきたとき
  //   - ホーム画面などから、このアプリに戻ってきたとき（この画面が出ている間だけ見張る）
  // Web で追加・変更されたアプリが、開き直さなくても反映される。
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      fetchAndShow();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') fetchAndShow();
      });
      return () => {
        focusedRef.current = false;
        subscription.remove();
      };
    }, [fetchAndShow]),
  );

  // 下に引っぱったとき・「もう一度読み込む」を押したとき
  const reload = async () => {
    setRefreshing(true);
    await fetchAndShow();
    setRefreshing(false);
  };

  // ③ 検索。サーバーに聞き直さず、手元の一覧を名前（短い名前と正式名）・ID・説明で絞り込む。
  // アプリが少ないうちは、探すより見たほうが早いので、検索バーを出さない
  const searchable = (apps?.length ?? 0) > SEARCH_FROM;
  const visibleApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    // よく使うアプリ（勤怠など）を上に。同じ順位なら Web 版の順のまま（sort は安定）
    const sorted = [...(apps ?? [])].sort((a, b) => appOrder(a) - appOrder(b));
    if (q === '') return sorted;
    return sorted.filter((app) =>
      [app.name, displayName(app).name, app.logicName, app.description].some((text) => text.toLowerCase().includes(q)),
    );
  }, [apps, query]);

  // システムごとの枠（EZCraft のアプリと、CoCoToru の会議室予約）。ログインも別々なので、見出しで分ける
  const sections = useMemo(() => appsBySystem(visibleApps).map((group) => ({ title: group.system, data: group.apps })), [visibleApps]);

  // ④ 近道。使えるアプリ（一覧にあって稼働中）のものだけ。検索しているあいだは出さない
  const shortcuts = useMemo(
    () => (query.trim() ? [] : SHORTCUTS.filter((s) => apps?.some((app) => app.logicName === s.app && app.isAvailable))),
    [apps, query],
  );

  // 続けて押しても（二度押し）、画面は1枚だけ開く
  const lastOpenAt = useRef(0);

  const openShortcut = (shortcut: Shortcut) => {
    if (isDoubleTap(lastOpenAt)) return;
    router.push(shortcut.route);
  };

  // ⑤ 行を押したら、そのアプリを開く
  const openApp = (app: MyApp) => {
    if (isDoubleTap(lastOpenAt)) return;
    if (!app.isAvailable) {
      Alert.alert('起動できません', 'このアプリはいま止まっています。');
      return;
    }
    const route = knownApp(app.logicName)?.route;
    if (!route) {
      // 社員が使うアプリは、すべてこのアプリの画面にした。ほか（管理者が PC で使うものなど）は、EZCraft の Web で使う
      Alert.alert(displayName(app).name, 'このアプリは、パソコンの EZCraft（Web）で使ってください。');
      return;
    }
    router.push(route);
  };

  const confirmLogout = () => {
    const who = session?.username ? `${session.username} から` : '';
    Alert.alert('ログアウト', `${who}ログアウトしますか？`, [
      { text: 'キャンセル', style: 'cancel' },
      {
        text: 'ログアウト',
        style: 'destructive',
        onPress: async () => {
          if (!demo) await logout(); // サーバー側のログインも終わらせる（デモはつないでいない）
          signOut({ byUser: true }); // 守り役がログイン画面へ戻す。覚えさせた明細のパスワードも消す
        },
      },
    ]);
  };

  return (
    <>
      <Stack.Screen
        options={{
          // 検索は、ヘッダーに付く端末標準の検索バーで。打つたびに手元の一覧を絞り込む
          headerSearchBarOptions: searchable
            ? {
                placeholder: 'アプリを検索',
                autoCapitalize: 'none',
                hideWhenScrolling: false,
                onChangeText: (e) => setQuery(e.nativeEvent.text),
                onCancelButtonPress: () => setQuery(''), // iPhone
                onClose: () => setQuery(''), // Android（検索バーを閉じたとき）
              }
            : undefined,
          headerRight: () => (
            <Pressable onPress={confirmLogout} accessibilityRole="button" accessibilityLabel="ログアウト" hitSlop={8}>
              <Icon name="sign-out" size={20} tintColor={c.accent} />
            </Pressable>
          ),
        }}
      />
      {/* 大きな見出しが縮む動きのために、一覧はこの画面のいちばん外側に置く */}
      <SectionList
        style={styles.list}
        sections={sections}
        keyExtractor={(app) => app.id}
        renderItem={({ item, index, section }) => (
          <MyAppRow app={item} onPress={() => openApp(item)} first={index === 0} last={index === section.data.length - 1} />
        )}
        renderSectionHeader={({ section }) => (
          <Text
            style={[styles.sectionTitle, section !== sections[0] ? styles.laterSection : shortcuts.length === 0 && styles.firstSectionAlone]}
            accessibilityRole="header"
          >
            {section.title}
          </Text>
        )}
        stickySectionHeadersEnabled={false}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          apps ? (
            <View>
              {demo && (
                <Text style={styles.demoNote}>
                  デモ: 見本のデータです。保存してもサーバーには送りません。{'\n'}Demo mode: sample data only. Nothing is sent to the server.
                </Text>
              )}
              {/* 一覧を出したあとに読み直せなかった（電波がない・サーバーが返事をしない）。前に読んだ一覧のままだと分かるように出す
                  （何も出さないと、Web で足されたアプリが出てこない理由が分からない） */}
              {error && (
                <Pressable
                  onPress={reload}
                  style={({ pressed }) => [styles.staleNote, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityHint="一覧をもう一度読み込みます"
                >
                  <Text style={styles.staleTitle}>一覧を新しくできませんでした</Text>
                  <Text style={styles.staleText}>{error}</Text>
                  <Text style={styles.retryText}>もう一度読み込む</Text>
                </Pressable>
              )}
              {/* よく使う: 1枚のカードに横1列。アイコンの下に短い名前（小見出しは出さない） */}
              {shortcuts.length > 0 && (
                <View style={styles.shortcuts}>
                  {shortcuts.map((shortcut) => (
                    <Pressable
                      key={shortcut.key}
                      onPress={() => openShortcut(shortcut)}
                      style={({ pressed }) => [styles.shortcut, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel={shortcut.title}
                      accessibilityHint={shortcut.subtitle}
                    >
                      <View style={styles.shortcutIcon}>
                        <Icon name={shortcut.icon} size={24} weight="medium" tintColor={c.iconGlyph} />
                      </View>
                      {/* 大きい文字の設定でも、名前を「残業…」と切らない。入りきらないときだけ、この欄の文字を縮める */}
                      <Text style={styles.shortcutTitle} numberOfLines={1} adjustsFontSizeToFit>
                        {shortcut.short ?? shortcut.title}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <EmptyState
            styles={styles}
            colors={c}
            loading={apps === null && error === null}
            error={error}
            query={query}
            onRetry={reload}
          />
        }
        // いちばん下に、動いている版（問い合わせのときに伝えてもらう）。一覧を読めなかったときこそ要るので、いつも出す
        ListFooterComponent={<Text style={styles.version}>{versionLabel()}</Text>}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
      />
    </>
  );
}

// ---- この画面の中だけで使う小さな部品 ----

/** 行の間の線。カードの地の上に、アイコンの右（文字の頭）から引く（描くたびに作り直さない部品にする） */
function RowSeparator() {
  const c = useColors();
  return (
    <View style={[separatorStyles.row, { backgroundColor: c.card }]}>
      <View style={[separatorStyles.line, { backgroundColor: c.separator }]} />
    </View>
  );
}

const separatorStyles = StyleSheet.create({
  row: { marginHorizontal: 16 },
  line: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 60, // 16（左の余白）+ 30（アイコン）+ 14（すきま）
  },
});

function EmptyState({
  styles,
  colors,
  loading,
  error,
  query,
  onRetry,
}: {
  styles: ReturnType<typeof createStyles>;
  colors: Colors;
  loading: boolean;
  error: string | null;
  query: string;
  onRetry: () => void;
}) {
  if (loading) {
    return <ActivityIndicator style={styles.empty} color={colors.textSecondary} />;
  }
  if (error) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>{error}</Text>
        <Pressable onPress={onRetry} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.retryText}>もう一度読み込む</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>
        {query.trim() ? `「${query.trim()}」に当てはまるアプリはありません。` : '使えるアプリはありません。'}
      </Text>
    </View>
  );
}

function createStyles(c: Colors) {
  return StyleSheet.create({
    list: {
      flex: 1,
      backgroundColor: c.background,
    },
    listContent: {
      paddingBottom: 32,
    },
    // 審査用のデモの知らせ（気づくように、黄色の地）
    demoNote: {
      marginHorizontal: 16,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      overflow: 'hidden',
      fontSize: 13,
      lineHeight: 18,
      color: c.developing.text,
      backgroundColor: c.developing.background,
    },
    // 小見出しは、アプリの中の画面（お知らせ・今日と未登録の日 など）と同じ 13pt の太字の灰色
    sectionTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: c.textSecondary,
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 8,
    },
    // 2 つ目からの枠の見出しは、上のカードとのあいだを空ける
    laterSection: { paddingTop: 24 },
    // 近道がない（検索中など）ときの、いちばん上の見出し
    firstSectionAlone: { paddingTop: 16 },
    // よく使う: 1枚のカードに、4つを同じ幅で横に並べる
    shortcuts: {
      flexDirection: 'row',
      marginHorizontal: 16,
      marginTop: 16,
      marginBottom: 20,
      paddingHorizontal: 8,
      paddingTop: 16,
      paddingBottom: 14,
      borderRadius: sizes.cardRadius,
      backgroundColor: c.card,
    },
    shortcutIcon: {
      width: 48,
      height: 48,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.iconTile,
    },
    shortcut: {
      flex: 1,
      alignItems: 'center',
      gap: 8,
      minHeight: 76,
      // 大きい文字で名前が欄いっぱいになっても、となりの名前とくっつかないように
      paddingHorizontal: 3,
    },
    pressed: {
      opacity: 0.6,
    },
    shortcutTitle: {
      fontSize: 12,
      color: c.text,
    },
    empty: {
      marginTop: 64,
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 32,
    },
    emptyText: {
      fontSize: 15,
      color: c.textSecondary,
      textAlign: 'center',
    },
    version: {
      marginTop: 24,
      fontSize: 12,
      color: c.textSecondary,
      textAlign: 'center',
    },
    retryText: {
      fontSize: 15,
      fontWeight: '600',
      color: c.accent,
    },
    // 一覧を新しくできなかった知らせ（一覧の上。カードと同じ白の地に、灰色の文）
    staleNote: {
      marginHorizontal: 16,
      marginTop: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 12,
      gap: 4,
      backgroundColor: c.card,
    },
    staleTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: c.text,
    },
    staleText: {
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
    },
  });
}
