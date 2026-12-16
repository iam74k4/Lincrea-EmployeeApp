// L-Connec+（金券）のサインインのシートを出す頼み（しくみは src/core/sheetRequest.ts。会議室予約と同じ）。読み込みが
// 「サインインが要る」で止まったら頼み、シートが閉じたら答えが返る。シートを出すのは
// src/screens/vouchers/VouchersSignInSheet.tsx の VouchersSignInHost（ログイン後の画面の組に置く）。
// 同時に頼まれたら（所有金券と承認の件数を一緒に読んでいたときなど）、1 枚のシートの答えを分け合う。
import { createSheetRequest } from '../core/sheetRequest';

export type VouchersSignInOutcome = 'ok' | 'cancel';

const sheet = createSheetRequest<VouchersSignInOutcome>();

/** シートを出してほしいかが変わったら知らせる（useSyncExternalStore） */
export const subscribeVouchersSignIn = sheet.subscribe;
/** シートを出してほしいか */
export const vouchersSignInRequested = sheet.requested;
/** シートを出して、閉じるまで待つ（ok: サインインできた、cancel: 閉じた） */
export const requestVouchersSignIn = sheet.request;
/** シートを出しているなら、閉じるまで待つ（出していなければ、すぐ返る） */
export const vouchersSignInSettled = sheet.settled;
/** シートが閉じた（待っていた読み込みに答えを返す）。頼まれていなければ何もしない */
export const settleVouchersSignIn = sheet.settle;
