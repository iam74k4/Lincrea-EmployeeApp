// 勤怠実績登録の「別の日からコピー」で、コピー元の日を選ぶシート。
// 月ごとに、コピーできる日（出勤・退勤か工数を登録した日）を新しい日から並べ、行ごとに勤務の時刻と工数（プロジェクト・作業内訳・時間）を出す。
// 何が登録されているかを見て選べるように、カレンダーではなく一覧にする。前回の登録の日（この日より前の 3 か月で働いた最後の日）には「前回」の印を付け、その月から開く。
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { loadCopySources } from '../../attendance/timsSource';
import { hhmm, hm, type CopySourceDay } from '../../attendance/timsRules';
import { Badge, Empty, Loaded, Note, Row, Section } from '../../components/ui/kit';
import { Sheet } from '../../components/ui/pickers';
import { useServerData } from '../../components/ui/useServerData';
import { dateLabel } from '../../core/calendar';
import { useSignedInSession } from '../../session/SessionContext';
import { MonthBar } from './MonthBar';

type Props = {
  /** 勤務表の人（自分か、部下の日を直す上司のときはその人） */
  empNo: string;
  /** 写す先の日（一覧に出さない） */
  target: string;
  /** 前回の登録の日（なければ null） */
  latest: string | null;
  today: string;
  onPick: (date: string) => void;
};

export function CopySourceSheet({ visible, onClose, onClosed, ...props }: Props & { visible: boolean; onClose: () => void; onClosed?: () => void }) {
  return (
    <Sheet visible={visible} title="コピー元の日" onClose={onClose} onClosed={onClosed}>
      {/* シートを開くたびに読む（閉じているあいだは中身がない） */}
      <CopySourceList {...props} />
    </Sheet>
  );
}

function CopySourceList({ empNo, target, latest, today, onPick }: Props) {
  const session = useSignedInSession();
  // 今日の月より先は、コピーできる日がない
  const last = today.slice(0, 7);
  const [month, setMonth] = useState(() => {
    const first = (latest ?? target).slice(0, 7);
    return first > last ? last : first;
  });
  const state = useServerData((signal) => loadCopySources(session, empNo, month, target, today, { signal }), [session, empNo, month, target, today]);
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Note text="選んだ日の勤務・休憩・工数を、この日の欄に入れます（登録するまで保存されません）。" />
      <MonthBar month={month} setMonth={setMonth} max={last} />
      <Loaded data={state.data} failure={state.failure} loading={state.loading} onRetry={state.reload}>
        {(days) =>
          days.length === 0 ? (
            <Empty text="この月にコピーできる日はありません。" />
          ) : (
            <Section>
              {days.map((day, i) => (
                <CopyDayRow key={day.date} day={day} first={i === 0} latest={day.date === latest} onPress={() => onPick(day.date)} />
              ))}
            </Section>
          )
        }
      </Loaded>
    </ScrollView>
  );
}

/** 1 日の行: 日付と出勤〜退勤、下に工数を 1 行ずつ（プロジェクト・作業内訳 時間） */
function CopyDayRow({ day, first, latest, onPress }: { day: CopySourceDay; first: boolean; latest: boolean; onPress: () => void }) {
  const time = day.end ? `${hhmm(day.start)}–${hhmm(day.end)}` : '';
  const lines = day.lines.map((l) => [[l.projectName, l.contentName].filter(Boolean).join('・'), hm(l.minutes)].filter(Boolean).join('  '));
  const detail = lines.length > 0 ? lines.join('\n') : '工数なし';
  const spoken = [dateLabel(day.date), time ? time.replace('–', '〜') : '', ...(lines.length > 0 ? lines : ['工数なし']), latest ? '前回の登録の日' : ''].filter(Boolean).join('、');
  return (
    <Row
      first={first}
      label={[dateLabel(day.date).slice(5), time].filter(Boolean).join('  ')}
      detail={detail}
      trailing={latest ? <Badge text="前回" tone="plain" /> : undefined}
      spoken={spoken}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 16, paddingBottom: 40 },
});
