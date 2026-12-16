// 1 枚のシートを出して閉じるまで待つ頼み（src/core/sheetRequest.ts。CoCoToru・L-Connec+ のサインインのシート）。
import { createSheetRequest } from '../core/sheetRequest';

test('頼むとシートを出してほしいことになり、閉じると答えが返って、出さないことに戻る', async () => {
  const sheet = createSheetRequest<'ok' | 'cancel'>();
  expect(sheet.requested()).toBe(false);
  const answer = sheet.request();
  expect(sheet.requested()).toBe(true);
  sheet.settle('ok');
  await expect(answer).resolves.toBe('ok');
  expect(sheet.requested()).toBe(false);
});

test('同時に頼まれたら、1 枚のシートの答えを分け合う（知らせは出すときと閉じるときの 1 回ずつ）', async () => {
  const sheet = createSheetRequest<'ok' | 'cancel'>();
  const changes = jest.fn();
  const stop = sheet.subscribe(changes);
  const first = sheet.request();
  const second = sheet.request();
  expect(second).toBe(first);
  expect(changes).toHaveBeenCalledTimes(1);
  sheet.settle('cancel');
  await expect(Promise.all([first, second])).resolves.toEqual(['cancel', 'cancel']);
  expect(changes).toHaveBeenCalledTimes(2);
  stop();
  sheet.request();
  expect(changes).toHaveBeenCalledTimes(2); // やめたあとは知らせない
  sheet.settle('ok');
});

test('頼まれていないときに閉じても何もしない。閉じたあとに頼むと、新しいシートになる', async () => {
  const sheet = createSheetRequest<'ok' | 'cancel'>();
  const changes = jest.fn();
  sheet.subscribe(changes);
  sheet.settle('ok');
  expect(changes).not.toHaveBeenCalled();
  const first = sheet.request();
  sheet.settle('cancel');
  sheet.settle('ok'); // 二度目は何もしない
  await expect(first).resolves.toBe('cancel');
  const next = sheet.request();
  expect(next).not.toBe(first);
  sheet.settle('ok');
  await expect(next).resolves.toBe('ok');
});

test('settled は、出しているなら閉じるまで待ち、出していなければすぐ返る', async () => {
  const sheet = createSheetRequest<'ok' | 'cancel'>();
  await expect(sheet.settled()).resolves.toBeUndefined();
  void sheet.request();
  let done = false;
  const waiting = sheet.settled().then(() => {
    done = true;
  });
  await Promise.resolve();
  expect(done).toBe(false);
  sheet.settle('ok');
  await waiting;
  expect(done).toBe(true);
});

test('頼みは相手ごとに別（CoCoToru と L-Connec+ のシートは、互いの答えを受け取らない）', async () => {
  const rooms = createSheetRequest<'ok' | 'cancel'>();
  const vouchers = createSheetRequest<'ok' | 'cancel'>();
  const a = rooms.request();
  expect(vouchers.requested()).toBe(false);
  vouchers.settle('ok');
  expect(rooms.requested()).toBe(true);
  rooms.settle('cancel');
  await expect(a).resolves.toBe('cancel');
});
