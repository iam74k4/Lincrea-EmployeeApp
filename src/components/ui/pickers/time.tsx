// 時刻・時間を選ぶ: 時と分を回して選ぶ欄（TimeField）と、始まりと終わりを 1 行に並べる欄（TimeRange）。時刻は 'HH:MM' の文字でやりとりする（空は ''）。
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '../kit';
import { japanTime } from '../../../core/clock';
import { useColors } from '../../../core/theme';
import { PickerChip, PickerRow } from './rows';
import { Sheet } from './sheet';
import { common } from './styles';
import { Wheel } from './wheel';

/** 分 → 'HH:MM' */
function hhmmOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 'HH:MM' → 分（空・読めないときは null） */
function minutesIn(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** いまの時刻（日本の時刻）を 5 分に丸めた分（終わりの時刻を空から開いたときの始めの値。いま帰る） */
export function nowMinutes(now: Date = new Date()): number {
  return Math.min(23 * 60 + 55, Math.round(japanTime(now).minutes / 5) * 5);
}

/** 時刻・時間の上限（24:00） */
const DIAL_MAX = 24 * 60;

/**
 * 時刻・時間の欄。押すと、キーボードではなく、時と分を回して選ぶシートを出す（前の版の勤怠のダイヤルと同じ）。
 * 空の欄を開いたときは startAt（分）から始める。時は 0〜24。ページと同じく 24:00 が上限（ページの chkTime は、越えると
 * 「入力時刻の上限は24:00です。」と出して 24:00 に直す）なので、24 時を選んだら分は 00 にする。
 * duration は時刻ではなく長さ（工数の時間: 「2 時間 30 分」と読む）
 */
export function TimeField({
  label,
  value,
  onChange,
  first,
  disabled,
  startAt = 9 * 60,
  duration,
  chip,
  placeholder = '選択',
  step = 1,
}: {
  label: string;
  value: string;
  onChange: (time: string) => void;
  first?: boolean;
  disabled?: boolean;
  startAt?: number;
  duration?: boolean;
  /** 分の刻み（会議室の予約は 15 分。1 なら 00〜59 のすべて）。60 を割り切れる数 */
  step?: number;
  /** 行ではなく、行の中に並べる小さな欄にする（PickerChip。TimeRange が使う） */
  chip?: boolean;
  /** 空のときの字（何を入れる欄か。日付の欄と同じく「選択」、範囲は「開始」「終了」）。読むだけのときは「—」 */
  placeholder?: string;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const begin = () => {
    const cur = minutesIn(value);
    // 刻みのある欄は、刻みにそろえてから開く（ダイヤルにない分から始めない）
    setPicked(Math.min(DIAL_MAX, Math.round((cur ?? Math.max(0, startAt)) / step) * step));
    setOpen(true);
  };
  const h = Math.floor(picked / 60);
  const m = picked % 60;
  const hours = useMemo(() => Array.from({ length: 25 }, (_, i) => ({ label: duration ? String(i) : String(i).padStart(2, '0'), value: i })), [duration]);
  const minutes = useMemo(() => Array.from({ length: Math.floor(60 / step) }, (_, i) => ({ label: String(i * step).padStart(2, '0'), value: i * step })), [step]);
  const pickHour = useCallback((v: number) => setPicked((p) => v * 60 + (p % 60)), []);
  const pickMinute = useCallback((v: number) => setPicked((p) => Math.floor(p / 60) * 60 + v), []);
  const shown = duration && value ? `${Number(value.slice(0, value.indexOf(':')))}:${value.slice(-2)}` : value;
  return (
    <>
      {chip ? (
        <PickerChip label={label} value={shown} placeholder={disabled ? '—' : placeholder} onPress={begin} disabled={disabled} />
      ) : (
        <PickerRow label={label} value={shown} placeholder={disabled ? '—' : placeholder} onPress={begin} first={first} disabled={disabled} />
      )}
      <Sheet compact visible={open} title={label} onClose={() => setOpen(false)}>
        {open ? (
          <View style={styles.dial}>
            <Wheel name={duration ? '時間' : '時'} values={hours} value={h} onPick={pickHour} />
            <Text style={[styles.dialSep, { color: c.text }]}>{duration ? '時間' : ':'}</Text>
            <Wheel name="分" values={minutes} value={m} onPick={pickMinute} />
            {duration ? <Text style={[styles.dialSep, { color: c.text }]}>分</Text> : null}
          </View>
        ) : null}
        <View style={styles.dialFoot}>
          <Button
            title="決定"
            onPress={() => {
              setOpen(false);
              const t = hhmmOf(Math.min(DIAL_MAX, picked));
              if (t !== value) onChange(t);
            }}
          />
          {value ? (
            <Pressable
              onPress={() => {
                setOpen(false);
                onChange('');
              }}
              accessibilityRole="button"
              style={common.clear}
            >
              <Text style={[common.clearText, { color: c.danger }]}>{duration ? '時間を消す' : '時刻を消す'}</Text>
            </Pressable>
          ) : null}
        </View>
      </Sheet>
    </>
  );
}

/** 時刻の欄（TimeField）の始まりと終わり */
/** placeholder は空のときの字（省くと、範囲では「開始」「終了」、時刻 1 つでは「選択」） */
export type TimeEnd = { label: string; value: string; onChange: (time: string) => void; startAt?: number; placeholder?: string; step?: number };

/**
 * 始まりと終わりの時刻を 1 行に並べる欄（勤務 09:00 〜 18:00）。押した側の時刻のダイヤルが開く（題は from・to の label）。
 * to を省くと、時刻が 1 つの行（遅刻の出勤 09:30）。勤怠実績も申請も、時刻はこの行の形にそろえる。
 * trailing は右の端に置くもの（休憩の行を消す × など）
 */
export function TimeRange({ label, from, to, first, disabled, trailing }: { label: string; from: TimeEnd; to?: TimeEnd; first?: boolean; disabled?: boolean; trailing?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[common.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator }]}>
      <Text style={[styles.rangeLabel, { color: c.text }]} numberOfLines={1}>
        {label}
      </Text>
      <TimeField chip label={from.label} value={from.value} onChange={from.onChange} startAt={from.startAt} step={from.step} disabled={disabled} placeholder={from.placeholder ?? (to ? '開始' : '選択')} />
      {to ? (
        <>
          <Text style={[styles.rangeSep, { color: c.textSecondary }]} accessible={false}>
            〜
          </Text>
          <TimeField chip label={to.label} value={to.value} onChange={to.onChange} startAt={to.startAt} step={to.step} disabled={disabled} placeholder={to.placeholder ?? '終了'} />
        </>
      ) : null}
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  rangeLabel: { flex: 1, fontSize: 17 },
  rangeSep: { fontSize: 15 },
  dial: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 24 },
  dialSep: { fontSize: 22, fontWeight: '600', marginHorizontal: 8 },
  dialFoot: { padding: 16, gap: 4 },
});
