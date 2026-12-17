// 会議室予約の決まり（src/rooms/roomRules.ts）と見本（src/demo/demoRooms.ts）。
import {
  cancelDemoReservation,
  createDemoReservation,
  DEMO_ROOM_RULES,
  DEMO_ROOMS,
  demoMyReservations,
  demoReservationsOn,
  updateDemoReservation,
} from '../demo/demoRooms';
import { addDays } from '../core/calendar';
import { japanInstant, japanTime, todayString } from '../core/clock';
import type { Reservation, ReservationDraft, Room } from '../models/rooms';
import {
  canBookOn,
  changeableOnDay,
  checkinDue,
  closedDaysText,
  conflictsOf,
  draftOf,
  draftProblem,
  earliestStart,
  firstRoomDay,
  freeSpans,
  hm,
  inUse,
  isBookable,
  isPast,
  isRoomDay,
  keepAhead,
  lengthChoices,
  lengthText,
  madeFrom,
  minutesOf,
  movableOnGrid,
  nudgeSpan,
  nowOn,
  overlaps,
  roomChoices,
  roomDayFrom,
  sameDraft,
  shiftSpan,
  spanAt,
  tapSpanAt,
} from '../rooms/roomRules';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const rules = DEMO_ROOM_RULES; // 9:00〜21:00、15 分刻み、365 日先まで
/** 日本の時刻の、その時（テストを動かす端末の時間帯によらない。CI は UTC で動く） */
const jst = japanInstant;
const r = (start: number, end: number, extra: Partial<Reservation> = {}): Reservation => ({
  id: `${start}-${end}`,
  roomId: 'a',
  date: '2026-12-14',
  start,
  end,
  title: '会議',
  detail: '',
  kind: { id: 'internal', name: '社内' },
  organizer: { id: 'p', name: '山田', dept: '' },
  attendees: [],
  mine: false,
  organizerIsMe: false,
  editable: false,
  repeating: false,
  hidden: false,
  ...extra,
});

describe('時刻の文字', () => {
  test('分と HH:MM を行き来する', () => {
    expect(hm(9 * 60 + 5)).toBe('09:05');
    expect(minutesOf('13:30')).toBe(810);
    expect(minutesOf('')).toBeNull();
    expect(minutesOf('1330')).toBeNull();
  });
});

describe('重なり', () => {
  test('続けての予約（10:00〜11:00 と 11:00〜12:00）は重ならない', () => {
    expect(overlaps({ start: 600, end: 660 }, { start: 660, end: 720 })).toBe(false);
    expect(overlaps({ start: 600, end: 661 }, { start: 660, end: 720 })).toBe(true);
  });

  test('同じ会議室・同じ日だけを数え、変える予約そのものは外す', () => {
    const list = [r(600, 660), r(600, 660, { id: 'other-room', roomId: 'b' }), r(600, 660, { id: 'other-day', date: '2026-12-15' })];
    expect(conflictsOf({ roomId: 'a', date: '2026-12-14', start: 630, end: 690 }, list).map((x) => x.id)).toEqual(['600-660']);
    expect(conflictsOf({ roomId: 'a', date: '2026-12-14', start: 630, end: 690 }, list, '600-660')).toEqual([]);
  });
});

describe('空いている時間', () => {
  test('予約の間と前後を、予約できる時間の中で出す', () => {
    expect(freeSpans([r(600, 660), r(780, 840)], rules)).toEqual([
      { start: 540, end: 600 },
      { start: 660, end: 780 },
      { start: 840, end: 1260 },
    ]);
  });

  test('重なった予約・続けての予約の間には、空きを出さない', () => {
    expect(freeSpans([r(600, 700), r(650, 720), r(720, 780)], rules)).toEqual([
      { start: 540, end: 600 },
      { start: 780, end: 1260 },
    ]);
  });

  test('今日は、いまの時刻を刻みに切り上げた所から', () => {
    expect(freeSpans([], rules, 10 * 60 + 7)).toEqual([{ start: 615, end: 1260 }]);
    expect(freeSpans([], rules, 21 * 60)).toEqual([]);
  });

  test('いま使っている予約', () => {
    expect(inUse([r(600, 660)], 630)?.id).toBe('600-660');
    expect(inUse([r(600, 660)], 660)).toBeNull();
    expect(inUse([r(600, 660)], null)).toBeNull();
  });

  test('終わった予約', () => {
    const now = jst(2026, 12, 14, 11, 0);
    expect(isPast(r(600, 660), '2026-12-14', now)).toBe(true);
    expect(isPast(r(600, 661), '2026-12-14', now)).toBe(false);
    expect(isPast(r(600, 660, { date: '2026-12-13' }), '2026-12-14', now)).toBe(true);
  });

  test('チェックインを見に行くとき（自分の予約が始まってから 5 分のあいだ。日本の時刻で比べる）', () => {
    const list = [r(600, 660), r(840, 900, { date: '2026-12-15' })];
    expect(checkinDue(list, jst(2026, 12, 14, 9, 59))).toBe(false);
    expect(checkinDue(list, jst(2026, 12, 14, 10, 0))).toBe(true);
    expect(checkinDue(list, jst(2026, 12, 14, 10, 4, 59))).toBe(true);
    expect(checkinDue(list, jst(2026, 12, 14, 10, 5))).toBe(false);
    // 別の日の同じ時刻は見ない
    expect(checkinDue(list, jst(2026, 12, 15, 10, 0))).toBe(false);
    expect(checkinDue(list, jst(2026, 12, 15, 14, 2))).toBe(true);
    expect(checkinDue([], jst(2026, 12, 14, 10, 0))).toBe(false);
  });
});

describe('時間割で選ぶ時間（長押しとつまみ）', () => {
  // 10:00〜11:00 と 13:00〜14:00 に予約がある会議室（予約できる時間は 9:00〜21:00、15 分刻み）
  const list = [r(600, 660), r(780, 840)];

  test('予約できるいちばん早い時刻: 今日はいまを刻みに切り上げ、ほかの日は始まり', () => {
    expect(earliestStart(rules, null)).toBe(540);
    expect(earliestStart(rules, 10 * 60 + 7)).toBe(615);
    expect(earliestStart(rules, 8 * 60)).toBe(540);
  });

  test('長押し: 押した時刻を刻みに切り下げた所から 1 時間。次の予約で止める', () => {
    expect(spanAt(11 * 60 + 20, list, rules, null)).toEqual({ start: 675, end: 735 }); // 11:15〜12:15
    expect(spanAt(12 * 60 + 40, list, rules, null)).toEqual({ start: 750, end: 780 }); // 12:30〜13:00（13:00 の予約まで）
    expect(spanAt(20 * 60 + 30, list, rules, null)).toEqual({ start: 1230, end: 1260 }); // 21:00 で止める
  });

  test('長押し: 予約の上・過ぎた時間では選ばない。いまの刻みの中なら、いまの次の刻みから', () => {
    expect(spanAt(10 * 60 + 30, list, rules, null)).toBeNull();
    expect(spanAt(9 * 60 + 30, list, rules, 11 * 60)).toBeNull(); // いまは 11:00
    expect(spanAt(11 * 60 + 10, list, rules, 11 * 60 + 5)).toEqual({ start: 675, end: 735 }); // 11:05 に 11:10 を押す → 11:15 から
    expect(spanAt(9 * 60 + 50, [r(540, 600), r(615, 660)], rules, null)).toBeNull(); // 刻み 1 つも空いていない所はない（9:45 は空き 15 分）
  });

  test('つまみ: 刻みにそろえ、隣の予約・過ぎた時間・予約できる時間で止める。短くても刻み 1 つ', () => {
    const span = { start: 690, end: 720 }; // 11:30〜12:00（10:00〜11:00 と 13:00〜14:00 の間）
    expect(shiftSpan(span, 'end', 40, list, rules, null)).toEqual({ start: 690, end: 765 }); // 12:40 → 12:45
    expect(shiftSpan(span, 'end', 200, list, rules, null)).toEqual({ start: 690, end: 780 }); // 13:00 の予約で止める
    expect(shiftSpan(span, 'end', -60, list, rules, null)).toEqual({ start: 690, end: 705 }); // 刻み 1 つは残す
    expect(shiftSpan(span, 'start', -120, list, rules, null)).toEqual({ start: 660, end: 720 }); // 11:00 の予約の終わりで止める
    expect(shiftSpan(span, 'start', 60, list, rules, null)).toEqual({ start: 705, end: 720 });
    expect(shiftSpan({ start: 690, end: 720 }, 'start', -60, list, rules, 11 * 60 + 20)).toEqual({ start: 690, end: 720 }); // いまは 11:20 → 11:30 より前にしない
    expect(shiftSpan({ start: 1200, end: 1230 }, 'end', 120, [], rules, null)).toEqual({ start: 1200, end: 1260 }); // 21:00 で止める
  });

  test('全体を動かす: 長さを保ち、予約に重なってもよい（赤く出す）。過ぎた時間と予約できる時間の外には出さない', () => {
    const span = { start: 690, end: 750 };
    expect(shiftSpan(span, 'move', -60, list, rules, null)).toEqual({ start: 630, end: 690 }); // 10:00〜11:00 の予約に重なる
    expect(shiftSpan(span, 'move', -500, list, rules, null)).toEqual({ start: 540, end: 600 });
    expect(shiftSpan(span, 'move', 900, list, rules, null)).toEqual({ start: 1200, end: 1260 });
    expect(shiftSpan(span, 'move', -100, list, rules, 11 * 60)).toEqual({ start: 660, end: 720 }); // いまは 11:00
  });

  test('重なっている枠のつまみは、予約では止めない（予約できる時間で止める）', () => {
    expect(shiftSpan({ start: 630, end: 690 }, 'end', 200, list, rules, null)).toEqual({ start: 630, end: 885 });
  });
});

describe('タップで選ぶ時間と、下の帯（長さ・ずらし）', () => {
  // 10:00〜11:00 と 13:00〜14:00 に予約がある会議室
  const list = [r(600, 660), r(780, 840)];

  test('タップ: 押した時刻を 30 分に切り下げた所から 1 時間。次の予約・予約できる時間の終わりで止める', () => {
    expect(tapSpanAt(12 * 60 + 5, list, rules, null)).toEqual({ start: 720, end: 780 }); // 12:05 → 12:00〜13:00
    expect(tapSpanAt(12 * 60 + 25, list, rules, null)).toEqual({ start: 720, end: 780 }); // 12:25 も 12:00 から（長押しは 12:15 から）
    expect(tapSpanAt(12 * 60 + 40, list, rules, null)).toEqual({ start: 750, end: 780 }); // 12:30〜13:00（13:00 の予約まで）
    expect(tapSpanAt(20 * 60 + 50, list, rules, null)).toEqual({ start: 1230, end: 1260 }); // 21:00 で止める
  });

  test('タップ: 切り下げた所が予約の中・いまより前なら、空きの始まり（刻みに切り上げ）から', () => {
    expect(tapSpanAt(11 * 60 + 5, [r(600, 665)], rules, null)).toEqual({ start: 675, end: 735 }); // 11:05 の予約の終わり → 11:15 から
    expect(tapSpanAt(11 * 60 + 20, list, rules, 11 * 60 + 10)).toEqual({ start: 675, end: 735 }); // いまは 11:10 → 11:15 から
  });

  test('タップ: 予約の上・過ぎた時間・刻み 1 つも空いていない所では選ばない', () => {
    expect(tapSpanAt(10 * 60 + 30, list, rules, null)).toBeNull();
    expect(tapSpanAt(9 * 60 + 30, list, rules, 11 * 60)).toBeNull(); // いまは 11:00
    expect(tapSpanAt(10 * 60 + 5, [r(540, 600), r(610, 660)], rules, null)).toBeNull(); // 10:00〜10:10 は刻み（15 分）より短い
  });

  test('‹ ›: 長さを保って刻みごとにずらす。予約に重なる・過ぎた時間・予約できる時間の外へは、ずらせない（null）', () => {
    const span = { start: 690, end: 750 }; // 11:30〜12:30
    expect(nudgeSpan(span, 15, list, rules, null)).toEqual({ start: 705, end: 765 });
    expect(nudgeSpan(span, -15, list, rules, null)).toEqual({ start: 675, end: 735 });
    expect(nudgeSpan({ start: 660, end: 720 }, -15, list, rules, null)).toBeNull(); // 10:00〜11:00 の予約に重なる
    expect(nudgeSpan({ start: 720, end: 780 }, 15, list, rules, null)).toBeNull(); // 13:00 の予約に重なる
    expect(nudgeSpan({ start: 540, end: 600 }, -15, [], rules, null)).toBeNull(); // 9:00 より前
    expect(nudgeSpan({ start: 1200, end: 1260 }, 15, [], rules, null)).toBeNull(); // 21:00 より後
    expect(nudgeSpan({ start: 690, end: 750 }, -15, list, rules, 11 * 60 + 20)).toBeNull(); // いまは 11:20 → 11:15 からにはできない
  });

  test('長さ: 始まりから、その長さで予約に重ならず、予約できる時間に収まるものだけ選べる', () => {
    const ok = (span: { start: number; end: number }, l: typeof list) => lengthChoices(span, l, rules).map((c) => [c.label, c.ok]);
    expect(ok({ start: 690, end: 720 }, list)).toEqual([
      ['30分', true],
      ['1時間', true],
      ['1.5時間', true], // 11:30〜13:00
      ['2時間', false], // 13:00 の予約に重なる
    ]);
    expect(ok({ start: 1200, end: 1230 }, [])).toEqual([
      ['30分', true],
      ['1時間', true],
      ['1.5時間', false], // 21:00 を越える
      ['2時間', false],
    ]);
  });

  test('長さの言い方', () => {
    expect(lengthText(15)).toBe('15分');
    expect(lengthText(60)).toBe('1時間');
    expect(lengthText(75)).toBe('1時間15分');
    expect(lengthText(120)).toBe('2時間');
  });

  test('登録した予約: 同じ会議室・日・時間の、自分が変えられる予約（取り消すため）', () => {
    const made = { roomId: 'a', date: '2026-12-14', start: 720, end: 780 };
    const mine = r(720, 780, { id: 'new', mine: true, editable: true });
    expect(madeFrom(made, [r(600, 660), mine])?.id).toBe('new');
    expect(madeFrom(made, [r(720, 780)])).toBeNull(); // ほかの人の予約（先に入った）
    expect(madeFrom(made, [r(720, 780, { mine: true, editable: false })])).toBeNull(); // 変えられない
    expect(madeFrom({ ...made, end: 765 }, [mine])).toBeNull();
    expect(madeFrom({ ...made, roomId: 'b' }, [mine])).toBeNull();
  });
});

describe('下の帯から会議室を選び直す', () => {
  const room = (id: string, access: Room['access'] = 'own'): Room => ({ id, siteId: 's', name: id, description: '', kinds: [], access });
  const rooms = [room('a'), room('b'), room('c', 'view'), room('d')];

  test('選んだ時間で、会議室ごとに 空き・重複あり（その時間に予約がある）・閲覧のみ を出す（会議室の順のまま）', () => {
    // a は 12:00〜13:00 に重なる予約、b は 13:00 からで重ならない、d は空き
    const list = [r(690, 750), r(780, 840, { roomId: 'b' }), r(720, 780, { roomId: 'c' })];
    expect(roomChoices({ start: 720, end: 780 }, rooms, list).map((x) => [x.room.id, x.state])).toEqual([
      ['a', 'clash'],
      ['b', 'free'],
      ['c', 'view'],
      ['d', 'free'],
    ]);
  });

  test('見るだけの会議室は、予約がなくても 閲覧のみ。予約がなければ、ほかは 空き', () => {
    expect(roomChoices({ start: 600, end: 660 }, rooms, []).map((x) => x.state)).toEqual(['free', 'free', 'view', 'free']);
  });
});

describe('予約を時間割の上で変える', () => {
  test('タップ・長押しで出し直す枠は、渡した長さ（変えている予約の長さ）。次の予約で止める', () => {
    const list = [r(600, 660), r(780, 840)];
    expect(tapSpanAt(11 * 60 + 5, list, rules, null, 90)).toEqual({ start: 660, end: 750 }); // 11:00〜12:30
    expect(tapSpanAt(12 * 60 + 5, list, rules, null, 90)).toEqual({ start: 720, end: 780 }); // 13:00 の予約まで
    expect(spanAt(14 * 60 + 20, list, rules, null, 30)).toEqual({ start: 855, end: 885 }); // 14:15〜14:45
  });

  test('時間割の上で変えられるのは、変えられる予約で、刻みにそろい、予約できる時間の中の、まだ始まっていないもの', () => {
    const mine = (start: number, end: number, extra: Partial<Reservation> = {}) => r(start, end, { mine: true, editable: true, ...extra });
    expect(movableOnGrid(mine(600, 660), rules, null)).toBe(true);
    expect(movableOnGrid(mine(600, 660), rules, 9 * 60 + 50)).toBe(true); // いまは 9:50（始まりは 10:00）
    expect(movableOnGrid(r(600, 660), rules, null)).toBe(false); // 変えられない予約
    expect(movableOnGrid(mine(600, 660), rules, 10 * 60 + 10)).toBe(false); // 使用中
    expect(movableOnGrid(mine(605, 660), rules, null)).toBe(false); // 15 分刻みでない
    expect(movableOnGrid(mine(0, 600), rules, null)).toBe(false); // 前の日からの予約（0 時から）
    expect(movableOnGrid(mine(1200, 1440), rules, null)).toBe(false); // 次の日へ続く予約（24 時まで）
    expect(movableOnGrid(mine(600, 660, { hidden: true }), rules, null)).toBe(false);
  });

  test('予約一覧の「変更」で、会議室の 1 日を開いて動かせるのは、予約できる会議室の、見る日の、まだ始まっていない予約', () => {
    const room = DEMO_ROOMS.find((x) => x.access !== 'view')!;
    const viewOnly = DEMO_ROOMS.find((x) => x.access === 'view')!;
    const mine = (date: string, start: number, end: number, roomId = room.id) => r(start, end, { roomId, date, mine: true, editable: true });
    const today = '2026-12-14'; // 月
    const nine = jst(2026, 12, 14, 9, 50);
    expect(changeableOnDay(mine('2026-12-15', 600, 660), room, rules, today, nine)).toBe(true);
    expect(changeableOnDay(mine(today, 600, 660), room, rules, today, nine)).toBe(true); // 10:00 から（いまは 9:50）
    expect(changeableOnDay(mine(today, 600, 660), room, rules, today, jst(2026, 12, 14, 10, 10))).toBe(false); // 使用中
    expect(changeableOnDay(mine('2026-12-11', 600, 660), room, rules, today, nine)).toBe(false); // 過ぎた日
    expect(changeableOnDay(mine('2026-12-19', 600, 660), room, rules, today, nine)).toBe(false); // 土曜（時間割に出さない日）
    expect(changeableOnDay(mine(addDays(today, rules.maxDays + 1), 600, 660), room, rules, today, nine)).toBe(false); // 予約できる期間より先
    expect(changeableOnDay(mine('2026-12-15', 605, 660), room, rules, today, nine)).toBe(false); // 15 分刻みでない
    expect(changeableOnDay(mine('2026-12-15', 600, 660, viewOnly.id), viewOnly, rules, today, nine)).toBe(false); // 見るだけの会議室
    expect(changeableOnDay(mine('2026-12-15', 600, 660), undefined, rules, today, nine)).toBe(false); // 会議室が見つからない
  });

  test('予約を入力の形にし、何も変えていないかを比べる', () => {
    const x = r(600, 660, { title: '定例', detail: 'メモ', kind: { id: 'guest', name: '来客' } });
    const draft = draftOf(x);
    expect(draft).toEqual({ roomId: 'a', date: '2026-12-14', start: 600, end: 660, title: '定例', detail: 'メモ', kindId: 'guest' });
    expect(sameDraft(draft, { ...draft })).toBe(true);
    expect(sameDraft(draft, { ...draft, end: 675 })).toBe(false);
    expect(sameDraft(draft, { ...draft, title: '定例会' })).toBe(false);
    expect(sameDraft(draft, { ...draft, kindId: 'internal' })).toBe(false);
  });
});

describe('見る日（CoCoToru の Web 版と同じく、決まりの曜日だけ。祝日は見ない）', () => {
  test('決まりの曜日で、祝日でない日だけ', () => {
    expect(isRoomDay('2026-12-14', rules)).toBe(true); // 月
    expect(isRoomDay('2026-12-12', rules)).toBe(false); // 土
    expect(isRoomDay('2026-12-13', rules)).toBe(false); // 日
    expect(isRoomDay('2027-01-11', rules)).toBe(false); // 成人の日（月）
    expect(isRoomDay('2026-12-12', { ...rules, days: [0, 1, 2, 3, 4, 5, 6] })).toBe(true);
  });

  test('前・次の日は、見ない日を飛ばす（見る日なら、その日のまま）', () => {
    expect(roomDayFrom('2026-12-12', rules)).toBe('2026-12-14');
    expect(roomDayFrom('2026-12-13', rules, -1)).toBe('2026-12-11');
    expect(roomDayFrom('2027-01-09', rules)).toBe('2027-01-12'); // 土・日・成人の日を飛ばす
    expect(roomDayFrom('2026-12-15', rules)).toBe('2026-12-15');
  });

  test('画面を開いたときの日: 今日が見る日で、まだ予約できる時間（刻み 1 つ分）が残っていれば今日。でなければ次の見る日', () => {
    expect(firstRoomDay('2026-12-14', rules, jst(2026, 12, 14, 20, 45))).toBe('2026-12-14'); // 20:45〜21:00 が残る
    expect(firstRoomDay('2026-12-14', rules, jst(2026, 12, 14, 20, 46))).toBe('2026-12-15'); // 何も選べない
    expect(firstRoomDay('2026-12-14', rules, jst(2026, 12, 14, 21, 0))).toBe('2026-12-15'); // 21:00 を過ぎた月曜
    expect(firstRoomDay('2026-12-18', rules, jst(2026, 12, 18, 22, 0))).toBe('2026-12-21'); // 金曜の夜 → 月曜
    expect(firstRoomDay('2026-12-12', rules, jst(2026, 12, 12, 9, 0))).toBe('2026-12-14'); // 土曜
  });

  test('時間割で時間を選べる日: 過ぎた日・予約できる期間より先は不可。今日は、刻み 1 つ分が残っているときだけ', () => {
    const today = '2026-12-14';
    expect(canBookOn(today, today, 20 * 60 + 45, rules)).toBe(true);
    expect(canBookOn(today, today, 20 * 60 + 46, rules)).toBe(false);
    expect(canBookOn('2026-12-11', today, null, rules)).toBe(false);
    expect(canBookOn(addDays(today, 365), today, null, rules)).toBe(true);
    expect(canBookOn(addDays(today, 366), today, null, rules)).toBe(false);
  });

  test('今日といまは日本の時刻で決める（端末の時間帯が日本でなくても）', () => {
    // 日本の 12/15 0:30 は、UTC では 12/14 15:30
    const at = new Date(Date.UTC(2026, 11, 14, 15, 30));
    expect(japanTime(at)).toEqual({ date: '2026-12-15', time: '00:30:00', minutes: 30 });
    expect(todayString(at)).toBe('2026-12-15');
    expect(nowOn('2026-12-15', todayString(at), at)).toBe(30);
    expect(nowOn('2026-12-14', todayString(at), at)).toBeNull();
  });

  test('予約できない日の言い方', () => {
    expect(closedDaysText(rules)).toBe('土曜日・日曜日・祝日');
    expect(closedDaysText({ ...rules, days: [0, 1, 2, 3, 4, 5, 6] })).toBe('祝日');
  });
});

describe('入力の確かめ', () => {
  const today = '2026-12-14';
  const now = jst(2026, 12, 14, 10, 0);
  const ok: ReservationDraft = { roomId: 'a', date: today, start: 11 * 60, end: 12 * 60, title: '定例', detail: '', kindId: 'internal' };

  test('すべて入っていれば予約できる', () => {
    expect(draftProblem(ok, rules, today, now)).toBeNull();
  });

  test('足りない・おかしい入力は、その理由を返す', () => {
    expect(draftProblem({ ...ok, roomId: '' }, rules, today, now)).toBe('会議室を選択してください。');
    expect(draftProblem({ ...ok, start: null }, rules, today, now)).toBe('時間を選択してください。');
    expect(draftProblem({ ...ok, title: '  ' }, rules, today, now)).toBe('件名を入力してください。');
    expect(draftProblem({ ...ok, end: 11 * 60 }, rules, today, now)).toBe('終了時刻は開始時刻より後にしてください。');
    expect(draftProblem({ ...ok, start: 11 * 60 + 5 }, rules, today, now)).toBe('時刻は 15 分単位で選択してください。');
    expect(draftProblem({ ...ok, start: 8 * 60 }, rules, today, now)).toBe('予約可能な時間は 09:00〜21:00 です。');
    expect(draftProblem({ ...ok, start: 9 * 60 }, rules, today, now)).toBe('過去の日時は予約できません。');
    expect(draftProblem({ ...ok, date: '2026-12-11' }, rules, today, now)).toBe('過去の日時は予約できません。');
    expect(draftProblem({ ...ok, date: '2026-12-19' }, rules, today, now)).toBe('土曜日・日曜日・祝日は予約できません。');
    expect(draftProblem({ ...ok, date: '2027-01-11' }, rules, today, now)).toBe('土曜日・日曜日・祝日は予約できません。'); // 成人の日
    expect(draftProblem({ ...ok, date: addDays(today, 366) }, rules, today, now)).toBe('予約可能な期間は 365 日先までです。');
  });

  test('見るだけの会議室（CoCoToru で予約の権限がない）は予約できない', () => {
    const room = (access: Room['access']): Room => ({ id: 'a', siteId: 's', name: '役員会議室', description: '', kinds: [], access });
    expect(isBookable(room('view'))).toBe(false);
    expect(isBookable(room('own'))).toBe(true);
    expect(draftProblem(ok, rules, today, now, { room: room('view') })).toBe('選択した会議室は閲覧のみのため、予約できません。');
    expect(draftProblem(ok, rules, today, now, { room: room('own') })).toBeNull();
  });

  test('使用中の予約の変更: 開始時刻を変えなければ、開始が過ぎていてもよい（延長・早めの終了）。終了は現在より後', () => {
    const editing = r(9 * 60 + 30, 10 * 60 + 30, { date: today, editable: true }); // 9:30〜10:30。いまは 10:00
    const draft = { ...ok, start: 9 * 60 + 30, end: 11 * 60 };
    expect(draftProblem(draft, rules, today, now, { editing })).toBeNull(); // 11:00 まで延長
    expect(draftProblem({ ...draft, end: 10 * 60 + 15 }, rules, today, now, { editing })).toBeNull(); // 10:15 で早めに終える
    expect(draftProblem({ ...draft, end: 10 * 60 }, rules, today, now, { editing })).toBe('終了時刻は現在時刻より後にしてください。');
    // 開始を変えるなら、過ぎた時刻にはできない
    expect(draftProblem({ ...draft, start: 9 * 60 + 45 }, rules, today, now, { editing })).toBe('過去の日時は予約できません。');
    // 新規なら、いつもどおり
    expect(draftProblem(draft, rules, today, now)).toBe('過去の日時は予約できません。');
  });

  test('日時を変えない変更は、刻みと予約可能な時間を見ない（Web 版で入った 10:05 始まりの予約・日をまたぐ予約も、件名などを直せる）', () => {
    const odd = r(11 * 60 + 5, 11 * 60 + 50, { date: '2026-12-15', editable: true });
    const draft = { ...ok, date: '2026-12-15', start: odd.start, end: odd.end, title: '直した' };
    expect(draftProblem(draft, rules, today, now, { editing: odd })).toBeNull();
    // 時刻を変えるなら、いつもどおり刻みにそろえる
    expect(draftProblem({ ...draft, end: 12 * 60 + 5 }, rules, today, now, { editing: odd })).toBe('時刻は 15 分単位で選択してください。');
    // 日をまたぐ予約（アプリでは、始まる日の 24:00 までに切って見せる）
    const overnight = r(18 * 60, 24 * 60, { date: '2026-12-15', editable: true });
    expect(draftProblem({ ...draft, start: 18 * 60, end: 24 * 60 }, rules, today, now, { editing: overnight })).toBeNull();
    expect(draftProblem({ ...draft, start: 18 * 60, end: 22 * 60 }, rules, today, now, { editing: overnight })).toBe('予約可能な時間は 09:00〜21:00 です。');
  });

  test('日付を変えない変更は、曜日を見ない（土日に入った予約も、件名などを直せる）', () => {
    const saturday = '2026-12-19';
    const editing = r(11 * 60, 12 * 60, { date: saturday, editable: true });
    expect(draftProblem({ ...ok, date: saturday, title: '直した' }, rules, today, now, { editing })).toBeNull();
    // ほかの土日へは動かせない
    expect(draftProblem({ ...ok, date: '2026-12-20' }, rules, today, now, { editing })).toBe('土曜日・日曜日・祝日は予約できません。');
  });
});

describe('見本の予約', () => {
  const today = todayString();

  test('同じ会議室で重なる予約はない', () => {
    for (let i = -7; i <= 21; i++) {
      const date = addDays(today, i);
      for (const site of ['shinagawa', 'kansai', 'nagoya', 'kyushu']) {
        const list = demoReservationsOn(site, date);
        for (const x of list) expect(conflictsOf(x, list, x.id)).toEqual([]);
      }
    }
  });

  test('自分の予約は会議室の日（土日・祝日でない）だけに置き、今日（会議室の日でなければ次の会議室の日）にもある', () => {
    const mine = demoMyReservations();
    expect(mine.every((x) => x.mine)).toBe(true);
    expect(mine.every((x) => isRoomDay(x.date, rules))).toBe(true);
    expect(mine.some((x) => x.date === roomDayFrom(today, rules))).toBe(true);
  });

  test('予約・変更・取消は見本だけを変え、重なる予約は断る', () => {
    const room = DEMO_ROOMS[0];
    const date = addDays(today, 30);
    const draft: ReservationDraft = { roomId: room.id, date, start: 9 * 60, end: 10 * 60, title: 'テスト', detail: '', kindId: room.kinds[0].id };
    const busy = demoReservationsOn(room.siteId, date).filter((x) => x.roomId === room.id);
    const free = freeSpans(busy, rules)[0];
    const added = createDemoReservation({ ...draft, start: free.start, end: free.start + 15 });
    expect(added.mine).toBe(true);
    expect(() => createDemoReservation({ ...draft, start: free.start, end: free.start + 15 })).toThrow('指定の時間には既に予約があります。');
    const moved = updateDemoReservation(added.id, { ...draft, start: free.start, end: free.start + 15, title: '変えた' });
    expect(moved.title).toBe('変えた');
    cancelDemoReservation(added.id);
    expect(demoMyReservations().some((x) => x.id === added.id)).toBe(false);
  });

  test('見るだけの会議室は、見本でも予約できない', () => {
    const viewOnly = DEMO_ROOMS.find((x) => x.access === 'view')!;
    const date = addDays(today, 30);
    expect(() =>
      createDemoReservation({ roomId: viewOnly.id, date, start: 9 * 60, end: 10 * 60, title: 'テスト', detail: '', kindId: viewOnly.kinds[0].id }),
    ).toThrow('選択した会議室は閲覧のみのため、予約できません。');
  });

  test('ほかの人の予約は変えられない', () => {
    const others = demoReservationsOn('shinagawa', today).find((x) => !x.mine);
    if (!others) return;
    expect(() => cancelDemoReservation(others.id)).toThrow('予約が見つかりませんでした。');
  });
});

describe('開いたまま時刻が進んだとき', () => {
  test('選んだ時間の始まりが過ぎたら、いまの時刻（刻みに切り上げ）へ寄せる。刻み 1 つ分も残らなければ消す', () => {
    expect(keepAhead({ start: 600, end: 660 }, rules, 590)).toEqual({ start: 600, end: 660 });
    expect(keepAhead({ start: 600, end: 660 }, rules, 607)).toEqual({ start: 615, end: 660 });
    expect(keepAhead({ start: 600, end: 660 }, rules, 646)).toBeNull();
    expect(keepAhead({ start: 600, end: 660 }, rules, null)).toEqual({ start: 600, end: 660 });
  });

  test('始まりのハンドルを動かしても、長さ 0・逆向きの枠にしない（いまの時刻が終わりの刻み 1 つ前を過ぎた）', () => {
    // 10:00〜10:15 を選んだまま 10:07 になった: 始まりは 10:15 より前にできず、刻み 1 つ分が残らない
    expect(shiftSpan({ start: 600, end: 615 }, 'start', -30, [], rules, 607)).toEqual({ start: 600, end: 615 });
    expect(shiftSpan({ start: 600, end: 615 }, 'start', 30, [], rules, 607)).toEqual({ start: 600, end: 615 });
    // 余裕があれば、いまの時刻（刻みに切り上げ）まで
    expect(shiftSpan({ start: 600, end: 660 }, 'start', -30, [], rules, 607)).toEqual({ start: 615, end: 660 });
  });
});
