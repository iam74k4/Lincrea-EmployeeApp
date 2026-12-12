// Walk the Talk の決まり（週・期限・係数・いまいる所）。日付はページのコードに直に書いてあるもの（private/specs/itee-walk.md 2.3）。
// 期限と週の判定は、端末の時間帯によらず日本の時刻で決める（今日は core/clock の todayString）。
import type { WalkArrival, WalkBonus, WalkStep } from '../models/walk';
import { addDays } from '../core/calendar';
import { japanInstant } from '../core/clock';

export type WalkWeek = {
  week: 1 | 2 | 3 | 4;
  /** 週の初めと終わり（'YYYY-MM-DD'。月〜日） */
  from: string;
  to: string;
  /** 歩数の記録で、この週を開けるようになる日 */
  opensOn: string;
  /** 歩数を打てる最後の日（この日まで） */
  entryUntil: string;
  /** 目標を変えられる最後の日（この日の 23:59:59 まで） */
  goalUntil: string;
};

export const WALK_WEEKS: readonly WalkWeek[] = [
  { week: 1, from: '2026-11-16', to: '2026-11-22', opensOn: '2026-11-16', entryUntil: '2026-11-24', goalUntil: '2026-11-17' },
  { week: 2, from: '2026-11-23', to: '2026-11-29', opensOn: '2026-11-23', entryUntil: '2026-12-01', goalUntil: '2026-11-24' },
  { week: 3, from: '2026-11-30', to: '2026-12-06', opensOn: '2026-11-30', entryUntil: '2026-12-08', goalUntil: '2026-11-30' },
  { week: 4, from: '2026-12-07', to: '2026-12-13', opensOn: '2026-12-07', entryUntil: '2026-12-15', goalUntil: '2026-12-07' },
];

/** 集計の期間（メイン） */
export const WALK_START = '2026-11-16';
export const WALK_END = '2026-12-13';
/** 歩数の記録で週 4 を開いていられる最後の日（ページは 12/15 まで） */
const CALENDAR_LAST = '2026-12-15';

/** 厚生労働省による基準の目標歩数（目標の画面に出す） */
export const STANDARD_GOAL = 8000;

/** 目標の係数の表（目標の画面に出す。ページのラベルと同じ） */
export const BONUS_TABLE: readonly { range: string; bonus: string }[] = [
  { range: '0～3,999歩', bonus: '0.5' },
  { range: '4,000～5,999歩', bonus: '0.6' },
  { range: '6,000～7,999歩', bonus: '0.8' },
  { range: '8,000～9,999歩', bonus: '1' },
  { range: '10,000～11,999歩（推奨）', bonus: '1.1' },
  { range: '12,000～13,999歩', bonus: '1.2' },
  { range: '14,000～15,999歩', bonus: '1.3' },
  { range: '16,000歩～', bonus: '1.4' },
];

/** 歩数の欄・目標の欄の上限（ページの数の欄と同じ。越えたら上限にそろえる） */
export const STEPS_MAX = 999999;
export const GOAL_MAX = 999999999999999;

/** 歩数の記録で、いまの週（1〜4）。期間の外は 0（どの週も開けない） */
export function currentWalkWeek(today: string): number {
  if (today < WALK_WEEKS[0].from || today > CALENDAR_LAST) return 0;
  for (let i = WALK_WEEKS.length - 1; i >= 0; i--) if (today >= WALK_WEEKS[i].opensOn) return WALK_WEEKS[i].week;
  return 0;
}

/** その週の歩数を、まだ打てるか（期限の日まで） */
export function canEnterSteps(week: WalkWeek, today: string): boolean {
  return today <= week.entryUntil;
}

/** その週の目標を、まだ変えられるか（期限の日の 23:59:59 まで。日本の時刻） */
export function canChangeGoal(week: WalkWeek, now: Date): boolean {
  const [y, m, d] = week.goalUntil.split('-').map(Number);
  return now.getTime() <= japanInstant(y, m, d, 23, 59, 59).getTime();
}

/** その週の 7 日（'YYYY-MM-DD'、月〜日） */
export function daysOfWeek(week: WalkWeek): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(week.from, i));
}

/** 目標を保存するときの係数（ページの btn2_onClick: 18,000 歩以上は 1.4、ほかは表の min〜max（両端を含む）の最初の行。なければ 0） */
export function bonusFor(steps: number, table: readonly WalkBonus[]): number {
  if (steps >= 18000) return 1.4;
  const hit = table.find((b) => steps >= b.min && steps <= b.max);
  return hit ? hit.bonus || 0 : 0;
}

/** 進み具合（%）。目標が 0 なら 100（ページと同じ） */
export function progressOf(weekTotal: number, dailyGoal: number): number {
  return dailyGoal > 0 ? Math.round((weekTotal / (dailyGoal * 7)) * 100) : 100;
}

/** いまいる所と次の目的地（ページの mainMenu の文） */
export function arrivalText(arrivals: readonly WalkArrival[], total: number): { current: WalkArrival | null; message: string } {
  let current: WalkArrival | null = null;
  let next: WalkArrival | null = null;
  for (const a of arrivals) {
    if (a.steps <= total) current = a;
    else if (!next) next = a;
  }
  if (next) return { current, message: `次の「${next.place}」まであと${comma(next.steps - total)}歩です。` };
  if (arrivals.length) return { current, message: `最終目的地「${arrivals[arrivals.length - 1].place}」に到着です！お疲れ様でした！` };
  return { current, message: '' };
}

/** 歩数の記録の合計（ページの stepCount: 今週・これまで・1 日の平均＝これまでの合計 ÷ 行の数） */
export function stepTotals(steps: readonly WalkStep[], week: number): { week: number; all: number; average: number } {
  const all = steps.reduce((s, r) => s + r.steps, 0);
  const inWeek = steps.filter((r) => r.week === week).reduce((s, r) => s + r.steps, 0);
  return { week: inWeek, all, average: steps.length ? Math.round(all / steps.length) : 0 };
}

/** 3 桁ごとのカンマ（小数は切り捨て） */
export function comma(n: number): string {
  const v = Math.trunc(n);
  return `${v < 0 ? '-' : ''}${String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** 欄の字を歩数に（数字だけを読む。空は 0。上限を越えたら上限） */
export function stepsOfText(text: string, max: number = STEPS_MAX): number {
  const digits = text.replace(/[^0-9]/g, '');
  if (!digits) return 0;
  return Math.min(Number(digits), max);
}

/** ランキングの締め切り（12/15 0:00〜12/25 17:30 は、管理者でなければ押せない。ページはサーバーの時刻、アプリは日本の時刻） */
export function rankingClosed(now: Date, admin: boolean): boolean {
  if (admin) return false;
  const t = now.getTime();
  return t >= japanInstant(2026, 12, 15).getTime() && t <= japanInstant(2026, 12, 25, 17, 30).getTime();
}

/** 'YYYY-MM-DD' → 'YYYY/M/D（曜）時点' */
export function updatedLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  // ほかの画面の日付（2026/12/04(金)）と同じ書き方
  return `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}(${'日月火水木金土'.charAt(new Date(y, m - 1, d).getDay())}) 時点`;
}
