// 新規申請の種類（7 種）を選ぶシート。勤務表の右上の＋と日の行の右スワイプ、日の画面の「新規申請」から開く。
// date を渡すと、その日を入れた申請の画面を開く（シートの上に対象日を出す）。overToApply（申請がまだの残業の分）があれば、残業申請に「要申請」を付ける。
// 選んだら、閉じ終えてから申請の画面へ進む（閉じきる前に進むと、iOS で画面が出ないことがある）。
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { APPLY_FORMS, hm, type ApplyForm } from '../../apply/applyRules';
import { Badge, Row, Section } from '../../components/ui/kit';
import { Sheet } from '../../components/ui/pickers';
import { dateLabel } from '../../core/calendar';
import { useColors } from '../../core/theme';

/** 申請の画面を開く（date があれば、その日を入れておく） */
export function openNewApply(form: ApplyForm, date?: string) {
  router.push({ pathname: '/tims/apply/new', params: date ? { form, date } : { form } });
}

export function NewApplySheet({ visible, date, overToApply = 0, onClose }: { visible: boolean; date?: string; overToApply?: number; onClose: () => void }) {
  const c = useColors();
  // 選んだ申請（閉じ終えてから開く。開く日は選んだときの物）
  const [next, setNext] = useState<{ form: ApplyForm; date?: string } | null>(null);
  return (
    <Sheet
      visible={visible}
      title="新規申請"
      onClose={onClose}
      onClosed={() => {
        if (next) openNewApply(next.form, next.date);
        setNext(null);
      }}
    >
      <ScrollView contentContainerStyle={styles.list}>
        {date ? <Text style={[styles.target, { color: c.textSecondary }]}>{`対象日  ${dateLabel(date)}`}</Text> : null}
        <Section>
          {APPLY_FORMS.map((f, i) => {
            const over = f.form === 'frmApply_zangyo' && overToApply > 0;
            return (
              <Row
                key={f.form}
                first={i === 0}
                label={f.label}
                detail={over ? `残業 ${hm(overToApply)}` : f.note}
                trailing={over ? <Badge text="要申請" tone="wait" /> : undefined}
                onPress={() => {
                  setNext({ form: f.form, date });
                  onClose();
                }}
              />
            );
          })}
        </Section>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingBottom: 40 },
  target: { fontSize: 14, fontVariant: ['tabular-nums'], paddingHorizontal: 4, marginBottom: 8 },
});
