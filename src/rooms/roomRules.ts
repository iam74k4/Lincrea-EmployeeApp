// 会議室予約の決まり（読み先によらない計算だけ）: 時刻の文字・重なり・空いている時間・時間割で選ぶ時間（タップ・長押し・つまみ・下の帯の長さとずらし・会議室の選び直し）・
// 登録した予約の見つけ方・時間割の上で変えられる予約・見る日・入力の確かめ・チェックインを見に行くとき・チェックインに答えてよいか。
// 「いま」は日本の時刻で比べる（CoCoToru の予約は日本の時刻。core/clock の japanTime）。today は core/clock の todayString（日本の暦の日）。
import { addDays, dateOf, isNationalHoliday } from '../core/calendar';
import { japanTime } from '../core/clock';
import type { CheckinAnswer, CheckinItem, Reservation, ReservationDraft, Room, RoomRules } from '../models/rooms';

/** 分 → 'HH:MM' */
export function hm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 'HH:MM' → 分（空・読めないときは null） */
export function minutesOf(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 「10:00〜11:00」 */
export function rangeText(start: number, end: number): string {
  return `${hm(start)}〜${hm(end)}`;
}

/** その日のいまの時刻（分。日本の時刻）。今日でなければ null */
export function nowOn(date: string, today: string, now: Date): number | null {
  return date === today ? japanTime(now).minutes : null;
}

/** 会議室を見て予約できる日か: 決まりの曜日（CoCoToru の設定）で、祝日でない。Web 版と同じく、ほかの日は空き状況も出さない */
export function isRoomDay(date: string, rules: RoomRules): boolean {
  const d = dateOf(date);
  return rules.days.includes(d.getDay()) && !isNationalHoliday(date);
}

/** 予約できる会議室か（見るだけの会議室は、Web 版と同じく、空き時間・予約の入口・会議室の選択肢に出さない） */
export function isBookable(room: Room): boolean {
  return room.access !== 'view';
}

/** date から step の向き（1 は先、-1 は前）に数えて、最初の会議室の日（date がそうなら date）。見つからなければ date */
export function roomDayFrom(date: string, rules: RoomRules, step: 1 | -1 = 1): string {
  for (let i = 0, d = date; i < 31; i++, d = addDays(d, step)) {
    if (isRoomDay(d, rules)) return d;
  }
  return date;
}

/** 画面を開いたときの日: 今日が会議室の日で、まだ予約できる時間（刻み 1 つ分）が残っていれば今日。でなければ次の会議室の日 */
export function firstRoomDay(today: string, rules: RoomRules, now: Date): string {
  if (isRoomDay(today, rules) && hasTimeLeft(rules, japanTime(now).minutes)) return today;
  return roomDayFrom(addDays(today, 1), rules);
}

/** 今日、まだ予約できる時間（刻み 1 つ分）が残っているか */
function hasTimeLeft(rules: RoomRules, now: number): boolean {
  return earliestStart(rules, now) + rules.step <= rules.close;
}

/**
 * その日に予約できるか（時間割で時間を選べるか）: 過ぎた日・予約できる期間より先の日は不可。
 * 今日は、まだ予約できる時間（刻み 1 つ分）が残っているときだけ。now は今日のいまの時刻（分。ほかの日は null）
 */
export function canBookOn(date: string, today: string, now: number | null, rules: RoomRules): boolean {
  if (date < today || date > addDays(today, rules.maxDays)) return false;
  return date > today || hasTimeLeft(rules, now ?? 0);
}

const WEEKDAY_NAMES = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];

/** 予約できない日の言い方（「土曜日・日曜日・祝日」。月曜から並べる） */
export function closedDaysText(rules: RoomRules): string {
  const closed = [1, 2, 3, 4, 5, 6, 0].filter((d) => !rules.days.includes(d)).map((d) => WEEKDAY_NAMES[d]);
  return [...closed, '祝日'].join('・');
}

type Span = { start: number; end: number };

/** 2 つの時間が重なるか（10:00〜11:00 と 11:00〜12:00 は重ならない） */
export function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

/** 同じ会議室・同じ日の予約のうち、span と重なるもの（変える予約そのものは exceptId で外す） */
export function conflictsOf(span: Span & { roomId: string; date: string }, reservations: readonly Reservation[], exceptId?: string): Reservation[] {
  return reservations.filter((r) => r.id !== exceptId && r.roomId === span.roomId && r.date === span.date && overlaps(r, span));
}

/** 予約の入っていない時間（予約できる時間の中だけ。from より前は数えない: 今日の過ぎた時間） */
export function freeSpans(reservations: readonly Reservation[], rules: RoomRules, from: number | null = null): Span[] {
  const sorted = [...reservations].sort((a, b) => a.start - b.start);
  const spans: Span[] = [];
  // 今日は、いまの時刻を刻みに切り上げた所から
  let at = earliestStart(rules, from);
  for (const r of sorted) {
    if (r.start > at) spans.push({ start: at, end: Math.min(r.start, rules.close) });
    at = Math.max(at, r.end);
  }
  if (at < rules.close) spans.push({ start: at, end: rules.close });
  return spans.filter((s) => s.end > s.start);
}

/** 予約できるいちばん早い時刻: 今日は、いまの時刻を刻みに切り上げた所（ほかの日は、予約できる時間の始まり） */
export function earliestStart(rules: RoomRules, now: number | null): number {
  return now === null ? rules.open : Math.max(rules.open, Math.ceil(now / rules.step) * rules.step);
}

/**
 * 時間割で空いている所を長押ししたときに選ぶ時間: 押した時刻を刻みに切り下げた所から 1 時間（次の予約・予約できる時間の終わりまで）。
 * length を渡すと、その長さ（予約を時間割の上で変えているときは、いまの長さ）。
 * 予約の上・過ぎた時間・空きが刻みより短い所は null。reservations は、その会議室のその日の予約
 */
export function spanAt(minute: number, reservations: readonly Reservation[], rules: RoomRules, now: number | null, length = 60): Span | null {
  if (now !== null && minute < now) return null;
  const start = Math.max(Math.floor(minute / rules.step) * rules.step, earliestStart(rules, now));
  const free = freeSpans(reservations, rules, now).find((s) => s.start <= start && start < s.end);
  if (!free) return null;
  const end = Math.min(start + length, free.end);
  return end - start >= rules.step ? { start, end } : null;
}

/** タップで選ぶときに、押した時刻を切り下げる幅（分）。刻み（15 分）より粗くして、狙った時刻から始めやすくする */
export const TAP_SNAP = 30;

/**
 * 時間割で空いている所をタップしたときに選ぶ時間: 押した時刻を 30 分に切り下げた所から 1 時間（次の予約・予約できる時間の終わりまで）。
 * length を渡すと、その長さ（予約を時間割の上で変えているときは、いまの長さ）。
 * 切り下げた所が空きの前（予約の終わり・いまの時刻）なら、空きの始まり（刻みに切り上げ）から。
 * 予約の上・過ぎた時間・空きが刻みより短い所は null。reservations は、その会議室のその日の予約
 */
export function tapSpanAt(minute: number, reservations: readonly Reservation[], rules: RoomRules, now: number | null, length = 60): Span | null {
  if (now !== null && minute < now) return null;
  const free = freeSpans(reservations, rules, now).find((s) => s.start <= minute && minute < s.end);
  if (!free) return null;
  const start = Math.max(Math.floor(minute / TAP_SNAP) * TAP_SNAP, Math.ceil(free.start / rules.step) * rules.step);
  const end = Math.min(start + length, free.end);
  return end - start >= rules.step ? { start, end } : null;
}

/**
 * 選んだ時間を、長さを保って delta 分ずらす（下の帯の ‹ ›）。予約に重なる・過ぎた時間・予約できる時間の外になるなら null（押せない）。
 * reservations は、その会議室のその日の予約
 */
export function nudgeSpan(span: Span, delta: number, reservations: readonly Reservation[], rules: RoomRules, now: number | null): Span | null {
  const next = { start: span.start + delta, end: span.end + delta };
  if (next.start < earliestStart(rules, now) || next.end > rules.close) return null;
  return reservations.some((r) => overlaps(r, next)) ? null : next;
}

/** 下の帯で選べる長さ（分）と、その札の字 */
export const LENGTHS: readonly { minutes: number; label: string }[] = [
  { minutes: 30, label: '30分' },
  { minutes: 60, label: '1時間' },
  { minutes: 90, label: '1.5時間' },
  { minutes: 120, label: '2時間' },
];

/** 選んだ時間の始まりから、その長さにできるか（予約に重ならず、予約できる時間の終わりまでに収まる）。LENGTHS の順 */
export function lengthChoices(span: Span, reservations: readonly Reservation[], rules: RoomRules): { minutes: number; label: string; ok: boolean }[] {
  return LENGTHS.map((l) => {
    const next = { start: span.start, end: span.start + l.minutes };
    return { ...l, ok: next.end <= rules.close && !reservations.some((r) => overlaps(r, next)) };
  });
}

/** 長さの言い方（「45分」「1時間」「1時間15分」） */
export function lengthText(minutes: number): string {
  if (minutes < 60) return `${minutes}分`;
  return minutes % 60 === 0 ? `${minutes / 60}時間` : `${Math.floor(minutes / 60)}時間${minutes % 60}分`;
}

/** 選んだ時間での会議室の状態: 空き・重複あり（その時間に予約がある）・閲覧のみ（予約の権限がない） */
export type RoomState = 'free' | 'clash' | 'view';

/**
 * 下の帯から会議室を選び直すときに並べる、選んだ時間（span）での会議室ごとの状態（rooms の順）。
 * reservations は、その日の予約（ほかの会議室の分も。予約を変えているときは、変える予約そのものを外したもの）
 */
export function roomChoices(span: Span, rooms: readonly Room[], reservations: readonly Reservation[]): { room: Room; state: RoomState }[] {
  return rooms.map((room) => ({
    room,
    state: !isBookable(room) ? 'view' : reservations.some((r) => r.roomId === room.id && overlaps(r, span)) ? 'clash' : 'free',
  }));
}

/**
 * 登録した予約を、その日の予約の中から探す（「取り消す」で消す予約。CoCoToru は、登録しても予約の番号を返さないので）。
 * 同じ会議室の同じ時間に重なる予約は 1 つしかないので、会議室・日・始まり・終わりが同じで、自分が変えられる予約
 */
export function madeFrom(draft: { roomId: string; date: string; start: number; end: number }, reservations: readonly Reservation[]): Reservation | null {
  return reservations.find((r) => r.roomId === draft.roomId && r.date === draft.date && r.start === draft.start && r.end === draft.end && r.mine && r.editable) ?? null;
}

/** 予約を、入力の形にする（変更の入力の始まり・変更を元に戻すとき） */
export function draftOf(r: Reservation): ReservationDraft {
  return { roomId: r.roomId, date: r.date, start: r.start, end: r.end, title: r.title, detail: r.detail, kindId: r.kind.id };
}

/** 2 つの入力が同じか（変更で、何も変えていないか） */
export function sameDraft(a: ReservationDraft, b: ReservationDraft): boolean {
  return a.roomId === b.roomId && a.date === b.date && a.start === b.start && a.end === b.end && a.title === b.title && a.detail === b.detail && a.kindId === b.kindId;
}

/**
 * 予約を、時間割の上で（つまみ・下の帯で時間を動かして）変えられるか。変えられる予約（editable）のうち、時刻が刻みにそろい、
 * 予約できる時間の中にあって、まだ始まっていないもの（now は今日のいまの時刻。ほかの日は null）。
 * ほかの予約（使用中・15 分刻みでない・日をまたぐ など）は、予約の変更の画面で変える
 */
export function movableOnGrid(r: Reservation, rules: RoomRules, now: number | null): boolean {
  if (!r.editable || r.hidden) return false;
  if (r.start % rules.step !== 0 || r.end % rules.step !== 0) return false;
  return r.start >= earliestStart(rules, now) && r.end <= rules.close && r.end > r.start;
}

/**
 * 予約を、その会議室の 1 日の時間割の上で変えられるか（予約一覧の「変更」）。会議室を予約でき（見るだけでない）、
 * その日を時間割に出し（見る日）、その日に予約でき（canBookOn）、時間割の上で動かせる予約（movableOnGrid）。
 * today は今日（日本の暦の日）、clock はいまの時（日本の時刻で比べる）
 */
export function changeableOnDay(r: Reservation, room: Room | undefined, rules: RoomRules, today: string, clock: Date): boolean {
  if (!room || room.id !== r.roomId || !isBookable(room) || !isRoomDay(r.date, rules)) return false;
  const now = nowOn(r.date, today, clock);
  return canBookOn(r.date, today, now, rules) && movableOnGrid(r, rules, now);
}

/**
 * 選んだ時間を、いまの時刻より後に寄せる（画面を開いたまま時刻が進み、始まりが過ぎたとき）。
 * 刻み 1 つ分も残らなければ null（選んだ時間を消す）。now は今日のいまの時刻（分。ほかの日は null で、そのまま返す）
 */
export function keepAhead(span: Span, rules: RoomRules, now: number | null): Span | null {
  const start = Math.max(span.start, earliestStart(rules, now));
  return span.end - start >= rules.step ? { start, end: span.end } : null;
}

/**
 * 選んだ時間を、指で動かした分（delta）だけずらす（刻みにそろえる）。
 *   - start・end: その端だけを動かす。重なっていなければ、隣の予約の所で止める。短くても刻み 1 つ
 *   - move: 長さを保って全体を動かす。予約と重なってもよい（重なりは赤く出し、予約させない）
 * どれも、過ぎた時間と予約できる時間の外には出さない。reservations は、その会議室のその日の予約
 */
export function shiftSpan(span: Span, edge: 'start' | 'end' | 'move', delta: number, reservations: readonly Reservation[], rules: RoomRules, now: number | null): Span {
  const snap = (t: number) => Math.round(t / rules.step) * rules.step;
  const earliest = earliestStart(rules, now);
  const free = !reservations.some((r) => overlaps(r, span));
  if (edge === 'move') {
    const length = span.end - span.start;
    const start = Math.min(Math.max(snap(span.start + delta), earliest), Math.max(earliest, rules.close - length));
    return { start, end: Math.min(start + length, rules.close) };
  }
  if (edge === 'start') {
    const floor = free ? Math.max(earliest, ...reservations.filter((r) => r.end <= span.start).map((r) => r.end)) : earliest;
    const start = Math.max(Math.min(snap(span.start + delta), span.end - rules.step), floor);
    // 時刻が進み、刻み 1 つ分も残らない（長さ 0・逆向きにしない）
    return span.end - start >= rules.step ? { start, end: span.end } : span;
  }
  const ceiling = free ? Math.min(rules.close, ...reservations.filter((r) => r.start >= span.end).map((r) => r.start)) : rules.close;
  return { start: span.start, end: Math.min(Math.max(snap(span.end + delta), span.start + rules.step), ceiling) };
}

/** いま使っている予約（今日でなければ null） */
export function inUse(reservations: readonly Reservation[], now: number | null): Reservation | null {
  if (now === null) return null;
  return reservations.find((r) => r.start <= now && now < r.end) ?? null;
}

/** 予約の並び（日付・始まりの時刻の順） */
export function byTime(a: Reservation, b: Reservation): number {
  return a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1;
}

/** 終わった予約か（今日の終わった時刻のものも。日本の時刻で） */
export function isPast(r: Reservation, today: string, now: Date): boolean {
  if (r.date !== today) return r.date < today;
  return r.end <= japanTime(now).minutes;
}

/**
 * 入力の確かめ。予約できないときは、その理由の文（できるときは null）。
 * 重なりは、ここでは見ない（予約を読んで conflictsOf で確かめる）。
 * room は選んだ会議室（見るだけなら予約できない）、editing は変える予約（変更のとき）
 */
export function draftProblem(
  draft: ReservationDraft,
  rules: RoomRules,
  today: string,
  now: Date,
  { room, editing }: { room?: Room | null; editing?: Reservation | null } = {},
): string | null {
  if (!draft.roomId) return '会議室を選択してください。';
  if (room && !isBookable(room)) return '選択した会議室は閲覧のみのため、予約できません。';
  if (!draft.date) return '日付を選択してください。';
  // 日付を変えない変更は、曜日を見ない（CoCoToru の API などで入った土日の予約も、件名などを直せる）
  const sameDay = !!editing && editing.date === draft.date;
  if (!sameDay && !isRoomDay(draft.date, rules)) return `${closedDaysText(rules)}は予約できません。`;
  if (draft.start === null || draft.end === null) return '時間を選択してください。';
  if (!draft.title.trim()) return '件名を入力してください。';
  if (!draft.kindId) return '種別を選択してください。';
  if (draft.end <= draft.start) return '終了時刻は開始時刻より後にしてください。';
  // 日時を変えない変更は、刻みと予約可能な時間を見ない（CoCoToru の Web 版などで入った 15 分刻みでない予約・日をまたぐ予約も、件名などを直せる）
  const sameTime = sameDay && editing!.start === draft.start && editing!.end === draft.end;
  if (!sameTime) {
    if (draft.start % rules.step !== 0 || draft.end % rules.step !== 0) return `時刻は ${rules.step} 分単位で選択してください。`;
    if (draft.start < rules.open || draft.end > rules.close) return `予約可能な時間は ${rangeText(rules.open, rules.close)} です。`;
  }
  const nowMin = japanTime(now).minutes;
  // 使用中の予約の変更は、開始時刻を変えなければ、開始が過ぎていてもよい（延長・早めの終了・件名の修正。Web 版と同じ）。終了は現在より後
  const started = sameDay && draft.date === today && editing!.start === draft.start && draft.start < nowMin;
  if (started) {
    if (draft.end <= nowMin) return '終了時刻は現在時刻より後にしてください。';
  } else if (draft.date < today || (draft.date === today && draft.start < nowMin)) return '過去の日時は予約できません。';
  if (draft.date > addDays(today, rules.maxDays)) return `予約可能な期間は ${rules.maxDays} 日先までです。`;
  return null;
}

/**
 * 予約が始まってから、チェックインの一覧を見に行く分（会社の CoCoToru では、チェックインは開始の時刻に出て、5 分で自動で取り消される。
 * 管理者の設定〔AUTO_CANCEL〕で変わるが、アプリは読まない。ここが違っても、読み直す間が変わるだけ）
 */
export const CHECKIN_WATCH_MINUTES = 5;

/**
 * いま、自分の予約のどれかが始まったところか（開始から CHECKIN_WATCH_MINUTES 分のあいだ。日本の時刻で比べる）。
 * 予約一覧は、そのあいだ毎分チェックインの一覧を読み直す（画面を開いたままでも、出たらすぐ見えるように）
 */
export function checkinDue(list: readonly Pick<Reservation, 'date' | 'start'>[], now: Date): boolean {
  const { date, minutes } = japanTime(now);
  return list.some((r) => r.date === date && minutes >= r.start && minutes < r.start + CHECKIN_WATCH_MINUTES);
}

/**
 * チェックイン・利用確認に答えてよいか（送る直前に読んだ一覧と突き合わせる）。答えられないときは、その理由の文（よければ null）。
 * チェックインには「チェックイン」だけ、利用確認には「確定する」「取消」だけ（Web 版の一覧の押し手と同じ）
 */
export function checkinProblem(list: readonly CheckinItem[], id: string, answer: CheckinAnswer): string | null {
  const item = list.find((c) => c.id === id);
  if (!item) return '対象の予約が見つかりませんでした。受付時間が過ぎたか、すでに処理済みの可能性があります。';
  const fits = item.kind === 'checkin' ? answer === 'checkin' : answer !== 'checkin';
  return fits ? null : 'この予約には実行できない操作です。';
}
