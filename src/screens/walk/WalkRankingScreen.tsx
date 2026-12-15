// Walk the Talk のランキング: 個人と団体。名前で絞れる（順位は全員で付けたまま）。更新日は、ポイントの表の更新日。
// 並びと順位はページと同じ SQL で読む（src/server/ezcraft/walk.ts）。
// 全員が並ぶので、見えている行だけを描く一覧にする（CardList）。打っている文字は絞り込みの欄だけで持つ（打つたびに一覧を描き直さない）。
import { memo, useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CardList, Empty, Field, Loaded, Note, Row, Section, Segmented } from '../../components/ui/kit';
import { useServerData } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import { useSignedInSession } from '../../session/SessionContext';
import { comma, updatedLabel } from '../../walk/walkRules';
import { loadPersonRanking, loadRankingUpdated, loadTeamRanking } from '../../walk/walkSource';

type Tab = 'person' | 'team';
const TABS = [
  { key: 'person', label: '個人' },
  { key: 'team', label: '団体' },
] as const;

type RankLine = { key: string; rank: number; label: string; value: string; detail: string; mine?: boolean };

export function WalkRankingScreen() {
  const session = useSignedInSession();
  const [tab, setTab] = useState<Tab>('person');
  const [query, setQuery] = useState('');

  const updated = useServerData((signal) => loadRankingUpdated(session, { signal }).then((date) => ({ date })), [session]);
  const list = useServerData(
    async (signal) =>
      tab === 'person'
        ? { tab, rows: (await loadPersonRanking(session, query, { signal })).map((r): RankLine => ({ key: `${r.rank}-${r.name}`, rank: r.rank, label: r.mine ? `${r.name}（あなた）` : r.name, value: `${comma(Math.ceil(r.point))}pt`, detail: [`${comma(r.totalSteps)}歩`, r.base, r.team].filter(Boolean).join('・'), mine: r.mine })) }
        : { tab, rows: (await loadTeamRanking(session, query, { signal })).map((r): RankLine => ({ key: `${r.rank}-${r.team}`, rank: r.rank, label: r.team, value: `平均 ${comma(Math.ceil(r.averagePoint))}pt`, detail: `合計 ${comma(r.totalSteps)}歩` })) },
    [session, tab, query],
  );
  const { refresh: refreshUpdated } = updated;
  const { refresh: refreshList } = list;
  const refresh = useCallback(() => {
    refreshUpdated();
    refreshList();
  }, [refreshUpdated, refreshList]);
  // タブを変えたら、絞り込みを空にする（欄は key で作り直す）
  const changeTab = useCallback((k: Tab) => {
    setTab(k);
    setQuery('');
  }, []);

  const mine = list.data?.tab === 'person' ? list.data.rows.find((r) => r.mine) : undefined;

  return (
    <CardList
      items={list.data?.rows ?? []}
      keyExtractor={rankKey}
      renderItem={renderRank}
      refreshing={list.refreshing}
      onRefresh={refresh}
      header={
        <>
          <Segmented items={TABS} value={tab} onChange={changeTab} />
          <Section>
            <NameFilter key={tab} label={tab === 'person' ? '氏名' : '団体名'} onQuery={setQuery} />
          </Section>
          {mine ? (
            <Section>
              <Row first label="あなたの順位" value={`${mine.rank}位`} detail={mine.value} accessory={<RankMark rank={mine.rank} />} />
            </Section>
          ) : null}
          {updated.data?.date ? <Note text={`${updatedLabel(updated.data.date)}（毎週金曜日 9:00 更新）`} /> : null}
          <Loaded data={list.data} failure={list.failure} loading={list.loading} onRetry={list.reload}>
            {({ rows }) => (rows.length === 0 ? <Empty text={query ? '当てはまる人・団体はありません。' : 'まだランキングはありません。'} /> : null)}
          </Loaded>
        </>
      }
    />
  );
}

/** 絞り込みの欄。打ち終わるまで少し待ってから onQuery（打っている文字は、この欄だけで持つ） */
function NameFilter({ label, onQuery }: { label: string; onQuery: (query: string) => void }) {
  const [text, setText] = useState('');
  useEffect(() => {
    const t = setTimeout(() => onQuery(text.trim()), 400);
    return () => clearTimeout(t);
  }, [text, onQuery]);
  return <Field first label={label} value={text} onChangeText={setText} placeholder="絞り込む" align="left" maxLength={20} returnKeyType="search" clearButtonMode="while-editing" />;
}

const rankKey = (r: RankLine) => r.key;
const renderRank = (r: RankLine, first: boolean) => <RankRow row={r} first={first} />;

const RankRow = memo(function RankRow({ row: r, first }: { row: RankLine; first: boolean }) {
  const c = useColors();
  const row = <Row first={first} label={r.label} value={r.value} detail={r.detail} spoken={`${r.rank}位、${r.label}、${r.value}、${r.detail}`} accessory={<RankMark rank={r.rank} />} />;
  // 自分の行は、勤務表の今日の行と同じ薄い差し色で塗る（一覧の中で探しやすく）
  return r.mine ? <View style={{ backgroundColor: `${c.accent}1F` }}>{row}</View> : row;
});

/** 順位のしるし（1〜3 位は金・銀・銅） */
function RankMark({ rank }: { rank: number }) {
  const c = useColors();
  const medal = rank === 1 ? '#FFD700' : rank === 2 ? '#C0C0C0' : rank === 3 ? '#C89B72' : null;
  return (
    <View style={[styles.mark, { backgroundColor: medal ?? c.pressed }]}>
      <Text style={[styles.markText, { color: medal ? '#000' : c.text }]}>{rank}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { minWidth: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  markText: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
