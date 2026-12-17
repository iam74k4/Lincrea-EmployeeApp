// 会議室予約の見本（サーバーには聞かない）。審査用のデモと、CoCoToru につなぐ前の画面づくりに使う。
// 予約は端末のメモリに持つ（予約・変更・取消は、この見本だけを変える。アプリを閉じると元に戻る）。
// 名前はすべて作り物。予約は今日を中心に、前後の平日に決まった並びで置く（開くたびに同じ見た目になるよう、乱数は日と会議室から作る）。
import { addDays } from '../core/calendar';
import type { CheckinAnswer, CheckinItem, Person, Reservation, ReservationDraft, ReservationKind, Room, RoomAccess, RoomRules, RoomSite } from '../models/rooms';
import { byTime, conflictsOf, isPast, isRoomDay } from '../rooms/roomRules';
import { todayString } from '../core/clock';
import { DEMO_PERSON } from './demoAccount';

export const DEMO_ROOM_RULES: RoomRules = { open: 9 * 60, close: 21 * 60, step: 15, maxDays: 365, days: [1, 2, 3, 4, 5] };

export const DEMO_SITES: RoomSite[] = [
  { id: 'shinagawa', name: '品川' },
  { id: 'kansai', name: '関西' },
  { id: 'nagoya', name: '名古屋' },
  { id: 'kyushu', name: '九州' },
];

const INTERNAL: ReservationKind = { id: 'internal', name: '社内' };
const GUEST: ReservationKind = { id: 'guest', name: '来客' };
const KINDS = [INTERNAL, GUEST];

const room = (siteId: string, no: string, name: string, description: string, kinds = KINDS, access: RoomAccess = 'own'): Room => ({
  id: `${siteId}-${no}`,
  siteId,
  name,
  description,
  kinds,
  access,
});

export const DEMO_ROOMS: Room[] = [
  room('shinagawa', '1', '会議室-1', '6 名・モニター'),
  room('shinagawa', '2', '会議室-2', '6 名・モニター'),
  room('shinagawa', '3', '会議室-3', '8 名・モニター'),
  room('shinagawa', '4', '会議室-4', '8 名・モニター'),
  room('shinagawa', '5', '会議室-5', '4 名'),
  room('shinagawa', '6', '会議室-6', '12 名・プロジェクター'),
  room('shinagawa', '7', '会議室-7', '4 名・Web 会議用'),
  room('shinagawa', 's1', 'セミナールーム-1', '30 名・プロジェクター'),
  room('shinagawa', 's2', 'セミナールーム-2', '30 名・プロジェクター'),
  // 見るだけの会議室（CoCoToru で予約の権限がない会議室の見え方）
  room('shinagawa', 'x', '役員会議室', '10 名', [INTERNAL], 'view'),
  room('kansai', '1', '会議室-1', '6 名・モニター'),
  room('kansai', '2', '会議室-2', '8 名・モニター'),
  room('kansai', '3', '会議室-3', '4 名'),
  room('nagoya', '1', '会議室-1', '6 名・モニター'),
  room('nagoya', '2', '会議室-2', '4 名'),
  room('kyushu', '1', '会議室-1', '6 名・モニター'),
  room('kyushu', '2', '会議室-2', '4 名'),
];

export const DEMO_ME: Person = { id: 'me', name: DEMO_PERSON, dept: 'デモ部 見本課' };

const PEOPLE: Person[] = [
  { id: 'p1', name: '山田 花子', dept: '営業部' },
  { id: 'p2', name: '佐藤 一郎', dept: '開発部' },
  { id: 'p3', name: '鈴木 次郎', dept: '開発部' },
  { id: 'p4', name: '高橋 美咲', dept: '人事総務部' },
  { id: 'p5', name: '田中 健', dept: '営業部' },
  { id: 'p6', name: '伊藤 さくら', dept: '企画部' },
];

const TITLES = ['チーム会議', '定例会', '1on1', '打ち合わせ', '面談', '勉強会', 'レビュー', '顧客打ち合わせ'];
const LENGTHS = [30, 60, 60, 90, 120];

/** 日と会議室から決まる、0 以上 1 未満の数の並び */
function seeded(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** 見本の予約を置く日（会議室の日: 土日・祝日でない。アプリが見せない日に置かない） */
const isWeekday = (date: string) => isRoomDay(date, DEMO_ROOM_RULES);

/** 自分の予約の印（主催者が自分で、変えられる） */
const mineMarks = () => ({ attendees: [] as string[], mine: true, organizerIsMe: true, editable: true, repeating: false, hidden: false });

let nextId = 1;
const newId = () => `demo-${nextId++}`;

/**
 * 今日から数えて n 番目の会議室の日（0 は今日、土日・祝日なら次の日。負の数は今日より前）。
 * 見本の自分の予約を、土日・祝日に置かないため
 */
function weekday(today: string, n: number): string {
  const step = n < 0 ? -1 : 1;
  let date = today;
  if (n >= 0) while (!isWeekday(date)) date = addDays(date, 1);
  for (let left = Math.abs(n); left > 0; ) {
    date = addDays(date, step);
    if (isWeekday(date)) left--;
  }
  return date;
}

/** 自分の予約（先に置き、ほかの予約はこれと重ならないように置く。平日だけ） */
function mineAround(today: string): Reservation[] {
  const mine = (n: number, roomId: string, start: number, end: number, title: string, kind = INTERNAL): Reservation => ({
    id: newId(),
    roomId,
    date: weekday(today, n),
    start,
    end,
    title,
    detail: '',
    kind,
    organizer: DEMO_ME,
    ...mineMarks(),
  });
  return [
    mine(-4, 'shinagawa-3', 15 * 60, 16 * 60, '週次の振り返り'),
    mine(-2, 'shinagawa-5', 10 * 60, 11 * 60, '1on1'),
    mine(0, 'shinagawa-5', 13 * 60, 14 * 60, 'リフレクション'),
    mine(1, 'shinagawa-6', 16 * 60, 17 * 60 + 30, '顧客打ち合わせ', GUEST),
    mine(3, 'shinagawa-2', 10 * 60, 11 * 60, '定例会'),
    mine(7, 'kansai-1', 14 * 60, 15 * 60, '関西チームとの打ち合わせ'),
  ];
}

/** ほかの人の予約（前後の平日に、決まった並びで置く） */
function othersAround(today: string, taken: Reservation[]): Reservation[] {
  const out: Reservation[] = [];
  for (let offset = -7; offset <= 21; offset++) {
    const date = addDays(today, offset);
    if (!isWeekday(date)) continue;
    DEMO_ROOMS.forEach((r, i) => {
      const rand = seeded(Math.abs(offset + 40) * 1009 + i * 97 + 13);
      // 先の日ほど空いている
      const busy = offset <= 2 ? 0.55 : offset <= 7 ? 0.4 : 0.25;
      for (let t = DEMO_ROOM_RULES.open; t < DEMO_ROOM_RULES.close - 30; ) {
        if (rand() < busy) {
          const length = LENGTHS[Math.floor(rand() * LENGTHS.length)];
          const span = { roomId: r.id, date, start: t, end: Math.min(t + length, DEMO_ROOM_RULES.close) };
          if (conflictsOf(span, [...taken, ...out]).length === 0) {
            const kind = r.kinds[Math.floor(rand() * r.kinds.length)];
            out.push({
              id: newId(),
              ...span,
              title: kind === GUEST ? '来客対応' : TITLES[Math.floor(rand() * TITLES.length)],
              detail: '',
              kind,
              organizer: PEOPLE[Math.floor(rand() * PEOPLE.length)],
              attendees: [],
              mine: false,
              organizerIsMe: false,
              editable: false,
              repeating: false,
              hidden: false,
            });
          }
          t = span.end + 30 * Math.floor(rand() * 3);
        } else {
          t += 60;
        }
      }
    });
  }
  return out;
}

let made: { today: string; list: Reservation[] } | null = null;

/** 見本の予約（初めて使った日の今日を中心に作る） */
function reservations(): Reservation[] {
  if (!made) {
    const today = todayString();
    const mine = mineAround(today);
    made = { today, list: [...mine, ...othersAround(today, mine)] };
  }
  return made.list;
}

export function demoReservationsOn(siteId: string, date: string): Reservation[] {
  const rooms = new Set(DEMO_ROOMS.filter((r) => r.siteId === siteId).map((r) => r.id));
  return reservations().filter((r) => r.date === date && rooms.has(r.roomId));
}

export function demoRoomReservations(roomId: string, date: string): Reservation[] {
  return reservations().filter((r) => r.roomId === roomId && r.date === date);
}

export function demoMyReservations(): Reservation[] {
  return reservations().filter((r) => r.mine);
}

export function demoReservation(id: string): Reservation | null {
  return reservations().find((r) => r.id === id) ?? null;
}

/** 予約する（入力は確かめ済みのこと。重なっていたら投げる: 先に入った予約がある） */
export function createDemoReservation(draft: ReservationDraft): Reservation {
  const added = toReservation(newId(), draft);
  if (conflictsOf(added, reservations()).length > 0) throw new Error('指定の時間には既に予約があります。');
  reservations().push(added);
  return added;
}

export function updateDemoReservation(id: string, draft: ReservationDraft): Reservation {
  const list = reservations();
  const at = list.findIndex((r) => r.id === id && r.editable);
  if (at < 0) throw new Error('予約が見つかりませんでした。');
  const changed = toReservation(id, draft);
  if (conflictsOf(changed, list, id).length > 0) throw new Error('指定の時間には既に予約があります。');
  list[at] = changed;
  return changed;
}

export function cancelDemoReservation(id: string): void {
  const list = reservations();
  const at = list.findIndex((r) => r.id === id && r.editable);
  if (at < 0) throw new Error('予約が見つかりませんでした。');
  list.splice(at, 1);
}

/** 答えたチェックイン・利用確認の予約（一覧から外す） */
const answered = new Set<string>();

/** チェックイン・利用確認を待たせる予約（初めて一覧を出したときに決める。答えたり取り消したりしても、ほかの予約が繰り上がらない） */
let waiting: string[] | null = null;

const CHECKIN_PREFIX = 'checkin-';

/**
 * 見本のチェックイン・利用確認: 初めて開いたときの、これからの自分の予約の 1 件目はチェックイン、2 件目は利用確認を待っている。
 * 本物は CoCoToru の管理者が決めた時間だけ出るが、見本は、終わるまでいつ開いても出す（答えたものは外す）
 */
export function demoCheckins(): CheckinItem[] {
  const today = todayString();
  const now = new Date();
  waiting ??= reservations()
    .filter((r) => r.mine && !isPast(r, today, now))
    .sort(byTime)
    .slice(0, 2)
    .map((r) => r.id);
  return waiting.flatMap((rid, i): CheckinItem[] => {
    const r = demoReservation(rid);
    if (!r || answered.has(rid) || isPast(r, today, now)) return [];
    return [
      {
        id: `${CHECKIN_PREFIX}${rid}`,
        kind: i === 0 ? 'checkin' : 'confirm',
        roomName: DEMO_ROOMS.find((x) => x.id === r.roomId)?.name ?? '',
        date: r.date,
        start: r.start,
        end: r.end,
        title: r.title,
        organizer: r.organizer.name,
      },
    ];
  });
}

/** 見本のチェックイン・利用確認に答える（答えてよいかは、呼ぶ側が確かめ済み）。取消なら、その予約を取り消す */
export function answerDemoCheckin(id: string, answer: CheckinAnswer): void {
  const reservationId = id.startsWith(CHECKIN_PREFIX) ? id.slice(CHECKIN_PREFIX.length) : '';
  if (!demoReservation(reservationId)) throw new Error('対象の予約が見つかりませんでした。');
  if (answer === 'cancel') cancelDemoReservation(reservationId);
  answered.add(reservationId);
}

function toReservation(id: string, draft: ReservationDraft): Reservation {
  const room = DEMO_ROOMS.find((r) => r.id === draft.roomId);
  const kind = room?.kinds.find((k) => k.id === draft.kindId);
  if (!room || !kind || draft.start === null || draft.end === null) throw new Error('入力内容を確認してください。');
  if (room.access === 'view') throw new Error('選択した会議室は閲覧のみのため、予約できません。');
  return {
    id,
    roomId: room.id,
    date: draft.date,
    start: draft.start,
    end: draft.end,
    title: draft.title.trim(),
    detail: draft.detail.trim(),
    kind,
    organizer: DEMO_ME,
    ...mineMarks(),
  };
}
