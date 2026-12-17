// CoCoToru の会議室・予約を読み、アプリの形（src/models/rooms.ts）に直す。予約の登録・変更・取消も、ここから送る。
//
// 読む口（2026-12-12 に確かめた。どれも GET /api/...）:
//   resource_groups/get_list/enable/          拠点（品川会議室 など）: id・name・sort_key
//   resources/get_list/<拠点>                 会議室: id・name・description・event_types（種別）・permission・sort_key
//                                             permission は、サインインした人ごとの値（CoCoToru の管理側で決める）。Web 版の扱い:
//                                             0 会議室も予約も出さない、1 見るだけ（時間を選べず、予約・変更の会議室の選択肢にも出ない）、
//                                             2・12 自分が登録者か主催者の予約を変えられる、3・13 同じ部門の人の予約も、4 以上 すべて
//   events/get_list_resource_group/<拠点>?range_s=YYYY/MM/DD HH:MM:SS&range_e=...   その期間にかかる予約
//   events/my_get_list/?range_s=...&range_e=...                                     自分の予約（期間が要る）
//   events/get/<予約>                         予約 1 件（主催者の名前・種別の名前はない。なければ data が false）
//   予約の項目: id・resource_id・start_datetime / end_datetime（'YYYY-MM-DD HH:MM:SS'）・name・detail・event_type_id / event_type_name・
//              user_id / user_name / user_sections（登録した人）・organizer { id, name, has_sections }（主催者）・
//              entrant_users [{ id, name }]（参加者）・event_group_id（繰り返しのまとまり）
//   予約の決まり（予約できる時刻・刻み・何日先まで・曜日）は API になく、画面の HTML の `let settings = {...};` にある。
//   曜日は「表示曜日」（SLOT_TIME。Web 版はほかの曜日を出さない）と「予約可能曜日」の両方にあるもの。
//   祝日の一覧（holidays/...）は、この会社では登録されていない（2026-12-12 に 0 件）。祝日は、アプリが日本の祝日を数えて外す。
// 自分の予約かは、CoCoToru の画面と同じく「登録した人か主催者が自分」で見る。変えられるかは、会議室の権限で見る（Web 版と同じ）。
//
// 書く口（2026-12-12 に今日の予約で確かめた。返事の data はどれも null）:
//   POST events/news      { is_sync_outlook, is_sync_gcalendar, events: [予約] }   登録。予約の ID は返らない
//   POST events/changes/  [予約（id つき）]                                         変更
//   DELETE events/delete/<予約>/                                                    取消（CoCoToru では削除。消した予約は残らない。もうないものを消しても success）
//   予約: resource_id・start_datetime / end_datetime（'YYYY/MM/DD HH:MM:SS'）・name・detail・event_type_id・organize_user_id（主催者）・
//         entrant_user_ids（参加者）。変更には id と event_group_id も付ける
//   断ったときは 400 で error_detail に理由（重なれば「既に他の予定がある場所があります」）。
// Outlook・Google カレンダーへは写さない（is_sync_* は false）。CoCoToru の画面で写した予約を取り消しても、写した先の予定は残る。
// 繰り返しの予約（event_group_id がある）は、その 1 件だけを変える・取り消す（CoCoToru の画面の「この予約のみ」と同じ。変えた予約はまとまりから外れる）。
import { addDays, slash } from '../../core/calendar';
import type { Reservation, ReservationDraft, Room, RoomAccess, RoomRules, RoomSite } from '../../models/rooms';
import { CoCoToruShapeError, getJson, getPage, myself, sendJson, type Me } from './client';

type Options = { signal?: AbortSignal };

type RawGroup = { id: number; name: string; sort_key?: number | null };

type RawResource = {
  id: number;
  name: string;
  description?: string | null;
  permission?: number | null;
  sort_key?: number | null;
  resource_group_id?: number | null;
  event_types?: { id: number; name: string }[] | null;
};

type RawSection = { id?: number | null; name?: string | null };

export type RawEvent = {
  id: number;
  resource_id: number;
  start_datetime: string;
  end_datetime: string;
  name?: string | null;
  detail?: string | null;
  event_type_id?: number | null;
  event_type_name?: string | null;
  user_id?: number | null;
  user_name?: string | null;
  user_sections?: RawSection[] | null;
  organizer?: { id?: number | null; name?: string | null; has_sections?: RawSection[] | null } | null;
  entrant_users?: { id?: number | null; name?: string | null }[] | null;
  event_group_id?: number | null;
};

const DAY_MINUTES = 24 * 60;

/** 設定が読めないときの決まり（CoCoToru の初期値に近いもの） */
export const FALLBACK_RULES: RoomRules = { open: 8 * 60, close: 22 * 60, step: 15, maxDays: 365, days: [1, 2, 3, 4, 5] };

function list<T>(data: unknown): T[] {
  if (!Array.isArray(data)) throw new CoCoToruShapeError();
  return data as T[];
}

const bySortKey = (a: { sort_key?: number | null; id: number }, b: { sort_key?: number | null; id: number }) => (a.sort_key ?? 0) - (b.sort_key ?? 0) || a.id - b.id;

/** 拠点。名前の終わりの「会議室」は省く（「品川会議室」→「品川」。拠点の切り替えと「品川 会議室-1」の見出しで、くどくならないように） */
export function sitesOf(groups: readonly RawGroup[]): RoomSite[] {
  return [...groups].sort(bySortKey).map((g) => ({ id: String(g.id), name: g.name.replace(/会議室$/, '') || g.name }));
}

/** 会議室の権限の値 → できること（Web 版の calendar_default.js と同じ場合分け）。見えないもの（0）は null */
export function accessOf(permission: number | null | undefined): RoomAccess | null {
  const p = permission ?? 0;
  if (p < 1) return null;
  if (p < 2) return 'view';
  if (p === 2 || p === 12) return 'own';
  if (p === 3 || p === 13) return 'section';
  return 'all';
}

/** 会議室（見えないもの〔permission 0〕は外す） */
export function roomsOf(resources: readonly RawResource[], siteId: string): Room[] {
  return [...resources].sort(bySortKey).flatMap((r) => {
    const access = accessOf(r.permission);
    if (!access) return [];
    return [
      {
        id: String(r.id),
        siteId,
        name: r.name,
        description: r.description ?? '',
        kinds: (r.event_types ?? []).map((t) => ({ id: String(t.id), name: t.name })),
        access,
      },
    ];
  });
}

/** 'HH:MM' → 分（読めなければ null） */
function minutesOfText(value: unknown): number | null {
  const m = typeof value === 'string' ? value.match(/^(\d{1,2}):(\d{2})/) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 画面の HTML の `let settings = {...};`（なければ null）。値は、JSON の文字（{"current": ...}）のものと、そのままの文字のものがある */
export function settingsOf(html: string): Record<string, unknown> | null {
  const m = html.match(/let settings\s*=\s*(\{[\s\S]*?\});\s*\n/);
  if (!m) return null;
  try {
    const parsed: unknown = JSON.parse(m[1]);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type Setting = { current?: unknown; children?: Record<string, Setting> };

/** 曜日の設定（[1, 2, "3"] など。0 が日曜）→ 数の並び。読めなければ null */
function weekdaysOf(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const days = [...new Set(value.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  return days.length > 0 ? days : null;
}

function settingOf(settings: Record<string, unknown>, key: string): Setting | null {
  let value = settings[key];
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { current: value };
    }
  }
  if (value && typeof value === 'object') return value as Setting;
  return value === undefined || value === null ? null : { current: value };
}

/** 予約の決まり: 予約できる時刻（「営業時間・曜日を反映」なら営業時間）・時刻の刻み・何日先まで・曜日（表示曜日と予約可能曜日の両方にあるもの） */
export function rulesOf(html: string): RoomRules {
  const settings = settingsOf(html);
  if (!settings) return FALLBACK_RULES;
  const useBusiness = settingOf(settings, 'IS_DISABLE_OUT_OF_BUSINESS_HOURS')?.current;
  const hours = settingOf(settings, useBusiness === true || useBusiness === 'true' ? 'BUSINESS_HOURS' : 'USEING_HOURS');
  const open = minutesOfText(hours?.children?.START?.current) ?? FALLBACK_RULES.open;
  const close = minutesOfText(hours?.children?.END?.current) ?? FALLBACK_RULES.close;
  const step = minutesOfText(settingOf(settings, 'SLOT_DURATION')?.current) || FALLBACK_RULES.step;
  const days = Number(settingOf(settings, 'USE_DURATION')?.current);
  // 0 は「期限なし」。画面では、決まりの日数（1 年）までにする
  const maxDays = Number.isFinite(days) && days > 0 ? days : FALLBACK_RULES.maxDays;
  const shown = weekdaysOf(settingOf(settings, 'SLOT_TIME')?.children?.DAY_OF_WEEK?.current) ?? FALLBACK_RULES.days;
  const bookable = weekdaysOf(hours?.children?.DAY_OF_WEEK?.current) ?? [0, 1, 2, 3, 4, 5, 6];
  const both = shown.filter((d) => bookable.includes(d));
  return close > open ? { open, close, step, maxDays, days: both.length > 0 ? both : FALLBACK_RULES.days } : FALLBACK_RULES;
}

/** 'YYYY-MM-DD HH:MM:SS' → 日と分（チェックインの一覧も使う: checkin.ts） */
export function whenOf(text: unknown): { date: string; minutes: number } | null {
  const m = typeof text === 'string' ? text.match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2})/) : null;
  return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, minutes: Number(m[4]) * 60 + Number(m[5]) } : null;
}

const sectionIdsOf = (list: RawSection[] | null | undefined) => (list ?? []).flatMap((s) => (typeof s?.id === 'number' ? [s.id] : []));

/**
 * 変えられる予約か（Web 版と同じ。終わったかどうかは、ここでは見ない）: 見るだけの会議室は不可。
 * own は登録者か主催者が自分、section は登録者か主催者が自分と同じ部門（部門が分からなければ不可）、all はすべて
 */
export function editableBy(e: RawEvent, me: Me, access: RoomAccess): boolean {
  if (!e.id || access === 'view') return false;
  if (access === 'all') return true;
  if (e.user_id === me.id || e.organizer?.id === me.id) return true;
  if (access === 'own') return false;
  const mine = new Set(me.sections);
  return [...sectionIdsOf(e.user_sections), ...sectionIdsOf(e.organizer?.has_sections)].some((id) => mine.has(id));
}

/**
 * 予約をアプリの形にする。on を渡すと、その日にかかる分だけにする（日をまたぐ予約は、その日の 0 時〜24 時で切る）。
 * on を渡さなければ、始まる日の分。access は、その会議室の権限（変えられるかを決める）。読めない・その日にかからないものは null
 */
export function reservationOf(e: RawEvent, me: Me, on?: string, access: RoomAccess = 'view'): Reservation | null {
  const start = whenOf(e.start_datetime);
  const end = whenOf(e.end_datetime);
  if (!start || !end) return null;
  const date = on ?? start.date;
  if (date < start.date || date > end.date) return null;
  const from = date === start.date ? start.minutes : 0;
  const to = date === end.date ? end.minutes : DAY_MINUTES;
  if (to <= from) return null;
  const organizer = e.organizer ?? null;
  // id が 0 の予約は、中身が公開されていない（CoCoToru の画面も開けない）
  const hidden = !e.id;
  return {
    id: hidden ? `hidden-${e.resource_id}-${e.start_datetime}` : String(e.id),
    roomId: String(e.resource_id),
    date,
    start: from,
    end: to,
    title: hidden ? '非公開の予約' : (e.name ?? ''),
    detail: hidden ? '' : (e.detail ?? ''),
    kind: { id: e.event_type_id === null || e.event_type_id === undefined ? '' : String(e.event_type_id), name: e.event_type_name ?? '' },
    organizer: {
      id: String(organizer?.id ?? e.user_id ?? ''),
      name: organizer?.name ?? e.user_name ?? '',
      dept: (organizer?.has_sections ?? e.user_sections ?? [])[0]?.name ?? '',
    },
    attendees: hidden ? [] : (e.entrant_users ?? []).flatMap((u) => (u?.name ? [u.name] : [])),
    mine: !hidden && (e.user_id === me.id || (organizer?.id ?? null) === me.id),
    organizerIsMe: !hidden && (organizer?.id ?? e.user_id ?? null) === me.id,
    editable: editableBy(e, me, access),
    repeating: !hidden && typeof e.event_group_id === 'number',
    hidden,
  };
}

/** 会議室ごとの権限（会議室の一覧にない会議室は、見るだけ） */
type AccessOf = (roomId: string) => RoomAccess;

function accessIn(rooms: readonly Room[]): AccessOf {
  const map = new Map(rooms.map((r) => [r.id, r.access]));
  return (roomId) => map.get(roomId) ?? 'view';
}

/** その日にかかる予約（その日の分に切る） */
export function reservationsOn(events: readonly RawEvent[], date: string, me: Me, access: AccessOf = () => 'view'): Reservation[] {
  return events.flatMap((e) => reservationOf(e, me, date, access(String(e.resource_id))) ?? []);
}

/** 期間の問い合わせ（range_s・range_e。両端の日を含む） */
function rangeQuery(from: string, to: string): string {
  return `range_s=${encodeURIComponent(`${slash(from)} 00:00:00`)}&range_e=${encodeURIComponent(`${slash(to)} 23:59:59`)}`;
}

// ---- 拠点・会議室・決まり（めったに変わらないので、しばらく覚える） ----

export type CoCoToruBase = { sites: RoomSite[]; rooms: Room[]; rules: RoomRules };

const BASE_FRESH_MS = 10 * 60_000;
let base: { at: number; value: Promise<CoCoToruBase> } | null = null;

async function readBase(): Promise<CoCoToruBase> {
  // 拠点を先に読む（サインインが要るかは、ここで分かる。ログインしていない画面の HTML は、サインインの画面に着かずに 500 を返す）
  const sites = sitesOf(list<RawGroup>(await getJson<unknown>('resource_groups/get_list/enable/')));
  const [html, rooms] = await Promise.all([
    getPage('/client/main_menu/'),
    Promise.all(sites.map(async (s) => roomsOf(list<RawResource>(await getJson<unknown>(`resources/get_list/${encodeURIComponent(s.id)}`)), s.id))),
  ]);
  return { sites, rooms: rooms.flat(), rules: rulesOf(html) };
}

/** 拠点・会議室・予約の決まり。10 分は読み直さない（画面ごとに読むため） */
export function fetchRoomsBase(): Promise<CoCoToruBase> {
  if (base && Date.now() - base.at < BASE_FRESH_MS) return base.value;
  const value = readBase();
  base = { at: Date.now(), value };
  value.catch(() => {
    if (base?.value === value) base = null;
  });
  return value;
}

/** 覚えていた拠点・会議室を忘れる（ログアウトしたとき） */
export function forgetRoomsBase(): void {
  base = null;
}

// ---- 予約 ----

async function groupEvents(siteId: string, from: string, to: string, options: Options): Promise<RawEvent[]> {
  return list<RawEvent>(await getJson<unknown>(`events/get_list_resource_group/${encodeURIComponent(siteId)}?${rangeQuery(from, to)}`, options));
}

/** 拠点の、その日の予約 */
export async function fetchSiteDay(siteId: string, date: string, options: Options = {}): Promise<Reservation[]> {
  const [events, me, { rooms }] = await Promise.all([groupEvents(siteId, date, date, options), myself(), fetchRoomsBase()]);
  return reservationsOn(events, date, me, accessIn(rooms));
}

/** 会議室の、その日の予約 */
export async function fetchRoomDay(roomId: string, date: string, options: Options = {}): Promise<Reservation[]> {
  const { rooms } = await fetchRoomsBase();
  const siteId = rooms.find((r) => r.id === roomId)?.siteId;
  if (!siteId) return [];
  return (await fetchSiteDay(siteId, date, options)).filter((r) => r.roomId === roomId);
}

/** 自分の予約（today の 90 日前から 1 年先まで） */
export async function fetchMyReservations(today: string, options: Options = {}): Promise<Reservation[]> {
  const [events, me, { rooms }] = await Promise.all([
    getJson<unknown>(`events/my_get_list/?${rangeQuery(addDays(today, -90), addDays(today, 366))}`, options).then((d) => list<RawEvent>(d)),
    myself(),
    fetchRoomsBase(),
  ]);
  const access = accessIn(rooms);
  return events.flatMap((e) => reservationOf(e, me, undefined, access(String(e.resource_id))) ?? []);
}

/**
 * 予約 1 件の CoCoToru の形（なければ null）。full は、その日の拠点の一覧にあった形（主催者・参加者・種別の名前つき）。
 * 1 件の口には主催者の名前と種別の名前がないので、その日の拠点の予約から同じものを探す
 */
async function rawEvent(id: string, options: Options): Promise<{ bare: RawEvent; full: RawEvent | null; room: Room | null } | null> {
  if (!/^\d+$/.test(id)) return null; // 中身が公開されていない予約（hidden-…）は開けない
  const bare = await getJson<RawEvent | false | null>(`events/get/${id}`, options);
  if (!bare || typeof bare !== 'object') return null;
  const start = whenOf(bare.start_datetime);
  if (!start) return null;
  const { rooms } = await fetchRoomsBase();
  const room = rooms.find((r) => r.id === String(bare.resource_id)) ?? null;
  const full = room ? ((await groupEvents(room.siteId, start.date, start.date, options)).find((e) => String(e.id) === id) ?? null) : null;
  return { bare, full, room };
}

/** 予約 1 件（なければ null: 取り消された・見えない） */
export async function fetchReservation(id: string, options: Options = {}): Promise<Reservation | null> {
  const [found, me] = await Promise.all([rawEvent(id, options), myself()]);
  if (!found) return null;
  const access = found.room?.access ?? 'view';
  if (found.full) return reservationOf(found.full, me, undefined, access);
  // 拠点の一覧に見つからなかった（会議室の一覧が古い など）: 主催者・参加者が分からないので、変えられないことにする
  const { bare, room } = found;
  const kindName = room?.kinds.find((k) => k.id === String(bare.event_type_id))?.name ?? '';
  const r = reservationOf({ ...bare, event_type_name: bare.event_type_name ?? kindName }, me, undefined, access);
  return r && { ...r, editable: false };
}

// ---- 予約の登録・変更・取消 ----

/** 分 → 'HH:MM:00' */
function clockOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;
}

type EventInput = {
  resource_id: string;
  start_datetime: string;
  end_datetime: string;
  name: string;
  detail: string;
  event_type_id: string;
  organize_user_id: string;
  entrant_user_ids: string[];
};

/** 予約の入力を、CoCoToru の予約の形にする（ID は CoCoToru の画面と同じく文字で送る） */
export function eventInputOf(draft: ReservationDraft, organizerId: number, entrantIds: readonly number[] = []): EventInput {
  if (draft.start === null || draft.end === null || !draft.roomId || !draft.kindId) throw new Error('入力内容を確認してください。');
  const day = slash(draft.date);
  return {
    resource_id: draft.roomId,
    start_datetime: `${day} ${clockOf(draft.start)}`,
    end_datetime: `${day} ${clockOf(draft.end)}`,
    name: draft.title.trim(),
    detail: draft.detail.trim(),
    event_type_id: draft.kindId,
    organize_user_id: String(organizerId),
    entrant_user_ids: entrantIds.map(String),
  };
}

/** 予約できる会議室か（会議室の一覧にあり、見るだけでない。Web 版は、ほかの会議室を予約・変更の選択肢に出さない） */
async function bookableRoom(roomId: string): Promise<void> {
  const { rooms } = await fetchRoomsBase();
  const room = rooms.find((r) => r.id === roomId);
  if (!room || room.access === 'view') throw new Error('選択した会議室は閲覧のみのため、予約できません。');
}

/** 予約する（主催者は自分） */
export async function createRoomReservation(draft: ReservationDraft): Promise<void> {
  const [me] = await Promise.all([myself(), bookableRoom(draft.roomId)]);
  await sendJson<unknown>('POST', 'events/news', { is_sync_outlook: false, is_sync_gcalendar: false, events: [eventInputOf(draft, me.id)] });
}

/**
 * 予約を変える（主催者と参加者は、いまのまま）。いまの主催者・参加者は、その日の拠点の一覧の形から取る。
 * 一覧に見つからなければ変えない（1 件の口の形には主催者・参加者がなく、送ると主催者が替わり、参加者が消えるため）
 */
export async function updateRoomReservation(id: string, draft: ReservationDraft): Promise<void> {
  const [found, me] = await Promise.all([rawEvent(id, {}), myself(), bookableRoom(draft.roomId)]);
  if (!found) throw new Error('予約が見つかりませんでした。取り消された可能性があります。');
  const now = found.full;
  if (!now) throw new Error('予約の情報を取得できませんでした。しばらくしてから再度お試しください。');
  if (!editableBy(now, me, found.room?.access ?? 'view')) throw new Error('この予約を変更する権限がありません。');
  const organizerId = now.organizer?.id ?? now.user_id ?? me.id;
  const entrants = (now.entrant_users ?? []).flatMap((u) => (typeof u?.id === 'number' ? [u.id] : []));
  const input = eventInputOf(draft, organizerId, entrants);
  // 日時を変えないときは、いまの日時をそのまま送る（日をまたぐ予約は、アプリでは始まる日の 24:00 までに切って見せているので、作り直すと終わりが変わる）
  const current = reservationOf(now, me);
  if (current && current.date === draft.date && current.start === draft.start && current.end === draft.end) {
    input.start_datetime = slashedTime(now.start_datetime) ?? input.start_datetime;
    input.end_datetime = slashedTime(now.end_datetime) ?? input.end_datetime;
  }
  await sendJson<unknown>('POST', 'events/changes/', [{ id, event_group_id: null, ...input }]);
}

/** CoCoToru の日時（'YYYY-MM-DD HH:MM:SS'）を、送る形（'YYYY/MM/DD HH:MM:SS'）にする。読めなければ null */
function slashedTime(text: unknown): string | null {
  const m = typeof text === 'string' ? text.match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/) : null;
  if (!m) return null;
  return `${m[1]}/${m[2]}/${m[3]} ${m[4].length === 5 ? `${m[4]}:00` : m[4]}`;
}

/** 予約を取り消す（CoCoToru では削除）。変えられる予約か（会議室の権限）を、送る前に確かめる */
export async function cancelRoomReservation(id: string): Promise<void> {
  if (!/^\d+$/.test(id)) throw new Error('予約が見つかりませんでした。');
  const [found, me] = await Promise.all([rawEvent(id, {}), myself()]);
  if (!found) throw new Error('予約が見つかりませんでした。取り消された可能性があります。');
  if (!editableBy(found.full ?? found.bare, me, found.room?.access ?? 'view')) throw new Error('この予約を取り消す権限がありません。');
  await sendJson<unknown>('DELETE', `events/delete/${id}/`);
}
