// 生体認証（Face ID など）と鍵の置き場のテストで使う、端末の部品の代わり（faceId-test・payslipPassword-test）。
//   jest.mock('expo-local-authentication', () => jest.requireActual('./support/deviceMocks').localAuthentication());

/** expo-constants: 開発用のビルド（Expo Go ではない） */
export const constants = () => ({
  __esModule: true,
  ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' },
  default: { executionEnvironment: 'bare' },
});

/** expo-local-authentication: 答えは、テストごとに決める */
export const localAuthentication = () => ({
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  getEnrolledLevelAsync: jest.fn(),
  supportedAuthenticationTypesAsync: jest.fn(),
  authenticateAsync: jest.fn(),
});

/** expo-secure-store: 入れた・読んだ・消したを、テストが見る */
export const secureStore = () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
});
