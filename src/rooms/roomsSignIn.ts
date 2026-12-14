// CoCoToru のサインインのシートを出す頼み（しくみは src/core/sheetRequest.ts）。読み込みが「サインインが要る」で止まったら頼み、
// シートが閉じたら答えが返る。シートを出すのは src/screens/rooms/RoomsSignInSheet.tsx の RoomsSignInHost（ログイン後の画面の組に置く）。
// 同時に頼まれたら（拠点と予約を一緒に読んでいたときなど）、1 枚のシートの答えを分け合う。
import { createSheetRequest } from '../core/sheetRequest';

export type RoomsSignInOutcome = 'ok' | 'cancel';

const sheet = createSheetRequest<RoomsSignInOutcome>();

/** シートを出してほしいかが変わったら知らせる（useSyncExternalStore） */
export const subscribeRoomsSignIn = sheet.subscribe;
/** シートを出してほしいか */
export const roomsSignInRequested = sheet.requested;
/** シートを出して、閉じるまで待つ（ok: サインインできた、cancel: 閉じた） */
export const requestRoomsSignIn = sheet.request;
/** シートを出しているなら、閉じるまで待つ（出していなければ、すぐ返る） */
export const roomsSignInSettled = sheet.settled;
/** シートが閉じた（待っていた読み込みに答えを返す）。頼まれていなければ何もしない */
export const settleRoomsSignIn = sheet.settle;
