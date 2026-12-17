// CoCoToru のリマインド・チェックイン（Web 版の「リマインド・チェックイン一覧」〔/remind_checkin/list/〕と同じ口）。
//
// CoCoToru の管理者が有効にしていると、予約の前に利用確認（使うか）を、始まるころにチェックインを求め、
// 答えないと決まった時間で予約を自動で取り消す（CoCoToru の従業員マニュアルの 5 章）。会社では会議室の端末に IC カードを
// 当ててチェックインしているが、Web 版の一覧（スマホのブラウザーでも開ける）からも同じことができる。一覧に出るのは、いま答えられるものだけ。
//
// 口（2026-12-17 に Web 版の画面の JS〔/js/remind_checkin_list.js・/js/util.js〕で確かめ、同じ日にチェックインを本物で通した。
// 会社の設定では、チェックインは予約の開始の時刻に一覧に出て、5 分で自動で取り消される。利用確認は本物ではまだ見ていない）:
//   GET  remind_checkin_user/get_list_me      いまチェックイン・利用確認ができる自分の予約
//        項目: id（チェックイン・利用確認の ID。予約の ID〔event_id〕とは別）・event_actual_code（18 は利用確認、ほかはチェックイン。本物のチェックインは 25）・
//              resource_name・start_datetime / end_datetime（'YYYY-MM-DD HH:MM:SS'）・event_name・event_type_name・organizer { name }
//   POST remind_checkin_user/checkin/<id>     チェックイン（本文なし。Web 版の「チェックイン」）
//   POST remind_checkin_user/confirm/<id>     利用確認で使う（Web 版の「確定する」）
//   POST remind_checkin_user/cancel/<id>      利用確認で使わない（Web 版の「キャンセル」。予約が取り消される）
// 返事は、ほかの口と同じ { status, data }。断ったときは、ほかの書き込みと同じく error_detail を画面の文にする（sendJson）。
import type { CheckinAnswer, CheckinItem } from '../../models/rooms';
import { CoCoToruShapeError, getJson, sendJson } from './client';
import { whenOf } from './rooms';

type Options = { signal?: AbortSignal };

/** 利用確認の印（event_actual_code。ほかの値はチェックイン。Web 版の一覧と同じ分け方） */
const CONFIRM_CODE = 18;

const DAY_MINUTES = 24 * 60;

export type RawCheckin = {
  id?: number | string | null;
  event_actual_code?: number | string | null;
  resource_name?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  event_name?: string | null;
  organizer?: { name?: string | null } | null;
};

/** 一覧の 1 件をアプリの形にする（ID・日時が読めなければ null。日をまたぐ予約は、始まる日の 24:00 までに切る） */
export function checkinOf(raw: RawCheckin): CheckinItem | null {
  const id = raw.id === null || raw.id === undefined ? '' : String(raw.id);
  if (!/^\d+$/.test(id)) return null;
  const start = whenOf(raw.start_datetime);
  const end = whenOf(raw.end_datetime);
  if (!start || !end) return null;
  const to = end.date === start.date ? end.minutes : end.date > start.date ? DAY_MINUTES : -1;
  if (to <= start.minutes) return null;
  return {
    id,
    kind: Number(raw.event_actual_code) === CONFIRM_CODE ? 'confirm' : 'checkin',
    roomName: raw.resource_name ?? '',
    date: start.date,
    start: start.minutes,
    end: to,
    title: raw.event_name ?? '',
    organizer: raw.organizer?.name ?? '',
  };
}

/** 一覧（始まる順）。並びでなければ CoCoToruShapeError、読めない項目は外す */
export function checkinsOf(data: unknown): CheckinItem[] {
  if (!Array.isArray(data)) throw new CoCoToruShapeError();
  return data
    .flatMap((d: unknown) => (d && typeof d === 'object' ? (checkinOf(d as RawCheckin) ?? []) : []))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.end - b.end);
}

/** いまチェックイン・利用確認ができる自分の予約 */
export async function fetchCheckins(options: Options = {}): Promise<CheckinItem[]> {
  return checkinsOf(await getJson<unknown>('remind_checkin_user/get_list_me', options));
}

/** チェックイン・利用確認に答える（答えてよいかは、送る前に roomsSource が一覧と突き合わせる） */
export async function sendCheckinAnswer(id: string, answer: CheckinAnswer): Promise<void> {
  if (!/^\d+$/.test(id)) throw new Error('対象の予約が見つかりませんでした。');
  await sendJson<unknown>('POST', `remind_checkin_user/${answer}/${id}`);
}
