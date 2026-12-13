// 審査用のデモ（src/demo/）: 決まったユーザー名とパスワードでだけ入る・マイアプリに、作り替えたアプリがすべて出ること。
import { DEMO_APPS } from '../demo/demoApps';
import { DEMO_PASSWORD, DEMO_USERNAME, isDemoCredentials, isDemoSession } from '../demo/demoAccount';
import { KNOWN_APPS } from '../myApps/knownApps';
import { demoTaxNotice } from '../demo/demoPayslip';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

test('決まったユーザー名とパスワードのときだけ、デモで入る', () => {
  expect(isDemoCredentials(DEMO_USERNAME, DEMO_PASSWORD)).toBe(true);
  expect(isDemoCredentials(` ${DEMO_USERNAME.toUpperCase()} `, DEMO_PASSWORD)).toBe(true);
  expect(isDemoCredentials(DEMO_USERNAME, DEMO_PASSWORD.toLowerCase())).toBe(false);
  expect(isDemoCredentials(DEMO_USERNAME, '')).toBe(false);
  expect(isDemoCredentials('taro', DEMO_PASSWORD)).toBe(false);
  expect(isDemoSession({ username: DEMO_USERNAME })).toBe(false); // 名前が同じでも、デモの印がなければ本物
  expect(isDemoSession({ username: DEMO_USERNAME, demo: true })).toBe(true);
});

test('デモのマイアプリには、アプリの画面があるアプリがすべて出る（審査で全部の画面を見られる）', () => {
  const routed = Object.entries(KNOWN_APPS)
    .filter(([, app]) => app.route)
    .map(([id]) => id)
    .sort();
  expect(DEMO_APPS.map((a) => a.logicName).sort()).toEqual(routed);
  expect(DEMO_APPS.every((a) => a.isAvailable)).toBe(true);
});

describe('見本の住民税の通知書', () => {
  test('PDF の形で、xref の位置が合っている', () => {
    const [file] = demoTaxNotice(2026);
    expect(file.mimeType).toBe('application/pdf');
    const pdf = atob(file.base64);
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
