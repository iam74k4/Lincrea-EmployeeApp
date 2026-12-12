// 端末の HTTP のクッキーをすべて消す（React Native の通信の口 Networking の clearCookies）。
// iOS は HTTPCookieStorage.shared（expo/fetch と、会議室予約のサインインの WebView が使う）、Android は CookieManager
// （expo/fetch と WebView が共有）。EZCraft・CoCoToru・SSO・Microsoft のサインインがすべて消える。
// 口がなければ（テストなど）何もせず false。
import { TurboModuleRegistry, type TurboModule } from 'react-native';

interface Networking extends TurboModule {
  readonly clearCookies: (callback: (result: boolean) => void) => void;
}

/** 答えが返らないときに、待つのをやめるまで（ミリ秒） */
const WAIT = 3000;

/** すべて消せたら true（消すものがなかったときも）。口がない・答えが返らなければ false */
export function clearCookies(): Promise<boolean> {
  const native = TurboModuleRegistry.get<Networking>('Networking');
  if (!native || typeof native.clearCookies !== 'function') return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), WAIT);
    try {
      native.clearCookies(() => {
        clearTimeout(timer);
        resolve(true);
      });
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}
