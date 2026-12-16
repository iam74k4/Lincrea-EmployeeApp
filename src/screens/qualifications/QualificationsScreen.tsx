// 資格取得者の検索: 取得年度・春秋・資格名・姓・名で探して、名前と資格と取得年度を並べる。
// 結果は何件でも並ぶので、見えている行だけを描く一覧にする（CardList）。条件は条件の欄だけで持つ（打つたびに結果の一覧を描き直さない）。
import { memo, useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button, CardList, Empty, Field, Loaded, Note, Row, Section } from '../../components/ui/kit';
import { tidyText } from '../../core/text';
import { SelectField, type Option } from '../../components/ui/pickers';
import { failureOf, useServerData, useWithSession, type LoadFailure } from '../../components/ui/useServerData';
import { useColors } from '../../core/theme';
import type { QualificationFilters, QualificationHit, QualificationQuery } from '../../models/qualification';
import { findQualifications, loadQualificationFilters } from '../../qualifications/qualificationsSource';
import { useSignedInSession } from '../../session/SessionContext';

const EMPTY: QualificationQuery = { year: '', season: '', exam: '', lastName: '', firstName: '' };
const ALL: Option<string> = { value: '', label: 'すべて' };

export function QualificationsScreen() {
  const session = useSignedInSession();
  const c = useColors();
  const filters = useServerData((signal) => loadQualificationFilters(session, { signal }), [session]);
  const withSession = useWithSession();
  const [hits, setHits] = useState<QualificationHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const current = useRef<AbortController | null>(null);

  const search = useCallback(
    async (query: QualificationQuery) => {
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      setSearching(true);
      setFailure(null);
      try {
        const found = await withSession(() => findQualifications(session, query, { signal: controller.signal }));
        if (!controller.signal.aborted) setHits(found);
      } catch (e) {
        if (!controller.signal.aborted) setFailure(failureOf(e));
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    },
    [withSession, session],
  );
  const clear = useCallback(() => {
    current.current?.abort();
    setHits(null);
    setFailure(null);
    setSearching(false);
  }, []);

  // 読めなかったときは、前の結果を出さない（知らせだけを出す）
  const shown = filters.data && !failure && hits ? hits : [];

  return (
    <CardList
      items={shown}
      keyExtractor={hitKey}
      renderItem={renderHit}
      title={`${shown.length}件`}
      // 検索したら、結果の見出しまで送る（小さい画面では、条件の欄の下に隠れる）
      revealOn={hits ?? undefined}
      refreshing={filters.refreshing}
      onRefresh={filters.refresh}
      header={
        <Loaded data={filters.data} failure={filters.failure} loading={filters.loading} onRetry={filters.reload}>
          {(f) => (
            <>
              <QueryForm filters={f} searching={searching} onSearch={search} onClear={clear} />
              {searching && hits === null ? (
                <ActivityIndicator color={c.textSecondary} />
              ) : failure ? (
                <Note text={failure.message} />
              ) : hits === null ? (
                <Empty text={'条件を選んで「検索」を押してください。'} />
              ) : hits.length === 0 ? (
                <Empty text="該当する人はいません。" />
              ) : null}
            </>
          )}
        </Loaded>
      }
    />
  );
}

/** 条件の欄と、クリア・検索のボタン。条件はここだけで持ち、検索のときに渡す */
function QueryForm({
  filters: f,
  searching,
  onSearch,
  onClear,
}: {
  filters: QualificationFilters;
  searching: boolean;
  onSearch: (query: QualificationQuery) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState<QualificationQuery>(EMPTY);
  const search = () => onSearch(query);
  const clear = () => {
    setQuery(EMPTY);
    onClear();
  };
  return (
    <>
      <Section title="条件">
        <SelectField
          first
          label="取得年度"
          value={query.year}
          options={[ALL, ...f.years.map((y) => ({ value: y, label: `${y}年度` }))]}
          onChange={(year) => setQuery({ ...query, year })}
          placeholder="すべて"
        />
        <SelectField label="春・秋" value={query.season} options={[ALL, ...f.seasons]} onChange={(season) => setQuery({ ...query, season })} placeholder="すべて" />
        <SelectField label="資格名" value={query.exam} options={[ALL, ...f.exams]} onChange={(exam) => setQuery({ ...query, exam })} placeholder="すべて" />
        <Field label="姓" value={query.lastName} onChangeText={(lastName) => setQuery({ ...query, lastName })} maxLength={20} returnKeyType="search" onSubmitEditing={search} />
        <Field label="名" value={query.firstName} onChangeText={(firstName) => setQuery({ ...query, firstName })} maxLength={20} returnKeyType="search" onSubmitEditing={search} />
      </Section>
      <View style={styles.buttons}>
        <View style={styles.button}>
          <Button title="クリア" kind="secondary" onPress={clear} />
        </View>
        <View style={styles.button}>
          <Button title="検索" onPress={search} busy={searching} />
        </View>
      </View>
    </>
  );
}

const hitKey = (h: QualificationHit, i: number) => `${h.name}-${h.exam}-${h.year}-${i}`;
const renderHit = (h: QualificationHit, first: boolean) => <HitRow hit={h} first={first} />;

const HitRow = memo(function HitRow({ hit: h, first }: { hit: QualificationHit; first: boolean }) {
  // 年度は右に出して、行を 2 段にする（名前と資格名）。全角の英字（ＩＴ）は半角にして出す
  return <Row first={first} label={h.name} detail={tidyText(h.exam)} value={h.year} />;
});

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1 },
});
