This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npm test                    # unit tests (jest-expo; files in src/__tests__/ named *-test.ts)
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint, typecheck and `npm test` before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Architecture (layers under `src/`)

A folder may import from its own layer and from lower layers, never from a higher one. `src/__tests__/architecture-test.ts` enforces this (and fails on a file placed outside these folders, on runtime import cycles, on a provider folder under `src/server/` imported from anywhere but `api/`, `auth/` or a feature's `*Source.ts`, and on a table name (`'t_...'`) or the `WriteRow` type outside `server/`).

| Layer | Folders | What lives there |
| --- | --- | --- |
| 7 | `app/` | Expo Router routes only. A route wires a screen: it reads params, sets navigator options and passes callbacks; the screen UI lives in `screens/` or `components/`. |
| 6 | `screens/` | Screens (`LoginScreen`, `MyAppsScreen`, and one folder per app: `tims/` `payslip/` `health/` `qualifications/` `walk/` `rooms/`). |
| 5 | `components/` | UI parts. Shared screen parts and hooks live in `components/ui/` (`kit.tsx`, `pickers.tsx`, `swipe.tsx`, `tabBar.tsx`, `useServerData.ts`, `useWrite.ts`, `useUnsavedGuard.ts`, `usePrivacyScreen.ts`). |
| 4 | `myApps/` `shortcuts/` `attendance/` `apply/` `approval/` `payslip/` `health/` `qualifications/` `walk/` `rooms/` `session/` `demo/` `employee/` | Features. Provider-independent: they work with `models/` types. The only file in a feature that may import a provider folder is its `*Source.ts`. `demo/` is the App Review demo mode (sample data, never touches the server; see below). `rooms/` is meeting-room booking (CoCoToru, not an EZCraft app: `myApps/extraApps.ts` adds its My Apps row, and My Apps lists apps under one heading per system — "EZCraft", then "CoCoToru" — since each has its own sign-in). `roomsSource.ts` reads and writes CoCoToru (book, change, cancel — CoCoToru deletes a cancelled booking); when a call needs a CoCoToru sign-in it asks `rooms/roomsSignIn.ts` for the sign-in sheet (`screens/rooms/RoomsSignInSheet.tsx`, placed in `app/(app)/_layout.tsx` next to `ReloginHost`) and retries once. The sheet sends the company e-mail address by itself (the one used last time, else TiMS's `email`) and passes it to Microsoft as `login_hint`, so people type only their password. Like CoCoToru's web pages, the screens never show or book days outside `RoomRules.days` or Japanese public holidays (`isRoomDay` in `rooms/roomRules.ts`), and follow CoCoToru's per-room, per-person permission (`Room.access`): a view-only room (`permission` 1) can be looked at but not booked and is left out of the form's room list, and a booking can be changed or cancelled only as the room's permission allows (own bookings, bookings of one's section, or all — `editableBy` in `server/cocotoru/rooms.ts`). The device may change hands: logging out of the app signs out of CoCoToru and Microsoft and then clears every cookie on the device (`clearCookies` in `platform/cookies.ts`, React Native's own Networking module: the cookies that `expo/fetch` and the sign-in WebView share), and before someone else logs in (`prepareLogin` in `session/SessionContext.tsx`, called by the login screen) the previous person's cookies are cleared the same way; when they cannot be cleared, the record `rooms.account` is kept until a sign-out is confirmed, and `roomsSource` reads nothing for a new person until it is. After a sign-in it reads nothing until it has checked that CoCoToru's `users/get_me` is the e-mail address that was used (a sign-in left unchecked — the sheet closed early — is checked before the next read; when `get_me` returns no address, nothing is read). Android backups are off (`android.allowBackup: false` in `app.json`) so the 30-day SSO cookie is not copied to another device. |
| 3 | `auth/` | The login flow and credential storage. |
| 2 | `server/` | Talking to servers (named `server/`, not `api/`: the app uses no REST API key; EZCraft is called with the login session). `server/http.ts` is the transport shared by every API (timeouts, network errors, error text). Each provider has its own folder: `server/ezcraft/`, `server/cocotoru/` (CoCoToru's JSON API with the cookie session; the session comes from a SAML sign-in through Microsoft, done once in a WebView sheet with SSO's "remember me" mark, then renewed by following `/login/request/` redirects one at a time, only to CoCoToru, SSO and Microsoft — see the comment at the top of `server/cocotoru/client.ts`. The sheet's WebView gets a fresh cookie store each time (`cacheEnabled={false}`), but on iOS `sharedCookiesEnabled` copies the app's cookies into it, and on Android it shares one cookie store with the app, so only clearing the cookies removes a previous sign-in. On iOS the cookies the WebView receives (the SSO mark) reach the app only because `patches/react-native-webview+14.0.1.patch` copies them before the WebView reports a page as loaded; the sheet closes on `onLoad` (not `onNavigationStateChange`, which also fires when a page starts loading). It opens only those sign-in pages (`isSignInPage`; other links go to the browser); API calls never follow a redirect (it means the login expired). Never call `users/get_list`: it returns e-mail addresses and IC card numbers). `server/ezcraft/session/` calls EZCraft's internal endpoints with the login session, the way its pages do: `sql` builds the query with escaped values, `pack` wraps the body like the pages, `client` sends it (`getData`). Use-case functions next to it (`server/ezcraft/holidays.ts`) hold the SQL and turn rows into `models/` types, and turn the write shapes in `models/` (`DayEntry`, `NewApply`, `ApplyChange`, …) into the rows they write; features never name a table or column. Never log SQL, rows or the passphrase. Plan: `docs/native-architecture.md`. |
| 1 | `models/` `platform/` `core/` `shims/` | Provider-independent data types / per-device adapters / config, clock, calendar (date maths and the page's `YYYY/MM/DD` form, used by every layer), theme / Metro shims. The company's servers keep Japan dates and times, so the app's "today" and "now" and the times it writes are Japan time whatever the device's time zone: take them from `core/clock.ts` (`todayString`, `japanTime`, `japanInstant`), never from a `Date`'s local fields (`getHours()`, `new Date(y, m, d)` for a moment in time). Steps are the one exception: a day of steps is the device's own day, as in the Health app. |

Adding an external API (e.g. a new REST API next to EZCraft):

1. Put its client in `src/server/<provider>/` and use `serverFetch` and the errors from `src/server/http.ts`. Provider-specific rules (auth headers, tokens, how it reports an expired login) stay in that folder, like `server/ezcraft/server.ts`.
2. Convert responses into a type in `src/models/` inside the client; nothing outside `server/<provider>/` sees the raw response shape.
3. Screens and components never import `src/server/<provider>/`. Expose the call through a feature module that names the source in one place — e.g. `src/myApps/myAppsSource.ts` re-exports today's EZCraft `fetchMyApps`; switching the list to another API means changing that file only.
4. Put base URLs and other endpoint settings in `src/core/config.ts`.

## Demo mode (App Review)

TestFlight external testing and App Store review need a way into the app, and no EZCraft account can be given to Apple. Signing in with `DEMO_USERNAME` / `DEMO_PASSWORD` (`src/demo/demoAccount.ts`) opens a demo session (`session.demo`): My Apps lists `DEMO_APPS` (`src/demo/demoApps.ts`), and each feature's `*Source.ts` returns in-memory sample data from `src/demo/` instead of calling `api/` (writes change only that sample data). A demo session never calls the server (no login, list, read, write or logout request). When adding a screen or feature that talks to the server, make its `*Source.ts` return sample data for a demo session, and add the app to `DEMO_APPS` if reviewers should see it. Credentials and review notes: `docs/distribution.md`.

## Building and distributing (TestFlight via GitHub Actions — no EAS)

This project does not use EAS (no `eas.json`, no `eas build` / `eas submit` / `eas update`, no `expo-updates`).
Every push to `develop` (a merged pull request, except docs/tests/scripts-only changes) and a monthly schedule run the `release` job of `.github/workflows/testflight.yml` on a GitHub-hosted macOS runner:
checks → `npx expo prebuild --platform ios` → `xcodebuild archive` (automatic signing with the App Store Connect API key, stored only in the `testflight` GitHub Environment) → upload to TestFlight → revoke the Apple Development certificate Xcode created for the archive (`.github/testflight/revoke-dev-certs.mjs`; its private key dies with the runner, and leftover ones hit Apple's certificate limit and stop the archive). Pull requests run the unsigned `build` job (no secrets). The shared steps live in `.github/actions/prepare-ios/`.
The build number and commit are set by the workflow (`ios.buildNumber`, `extra.gitSha`); do not add them to `app.json`.
`develop` is what testers run via TestFlight; `main` (when it exists) records what was released on the App Store. Details: `docs/distribution.md`.
To ship a fix, merge it into `develop` — there are no over-the-air updates.

Android (distributed through Google Play's testing tracks — internal testing and closed testing — not public): `.github/workflows/android.yml` on an ubuntu runner. Pull requests run the `build` job (`npx expo prebuild --platform android` → `./gradlew assembleRelease`, debug key, no secrets). `release` (`./gradlew bundleRelease` signed with the upload key from the `google-play` GitHub Environment, kept as an Actions artifact, then sent to a Play testing track by `.github/android/upload-to-play.mjs`, our own script on Node built-ins) runs on a push to `develop` when the repository variable `ANDROID_PLAY_AUTO` is `true` (internal testing), or on a manual run on `develop` / `hotfix/*` (choose internal, closed = `alpha`, or none). Shared steps: `.github/actions/prepare-android/`. The workflow sets `android.versionCode` (minutes since 1970) and `extra.gitSha`; do not add them to `app.json`. Release signing is inserted into the generated `app/build.gradle` by `plugins/withAndroidReleaseSigning.js` from the `ANDROID_UPLOAD_*` environment variables (debug key when they are missing). Details: `docs/android-release.md`.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios` locally (the simulator needs no signing).
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Every dependency runs during the signed release builds next to the App Store Connect key (iOS) and the Android upload key, so add one only when an Expo module or a few lines of our own code cannot do the job.
- A package patched in `patches/` is pinned to the exact patched version in `package.json` (no `~`/`^`). When upgrading it, re-create the patch or drop it if upstream fixed the issue.
- Our own native code lives only in local Expo modules under `modules/` (`health`: daily steps from HealthKit on iOS and Health Connect on Android, the same functions on both; `ezcraft-cipher`: the PBKDF2, raw DEFLATE and CryptoJS-style AES that wrap bodies for EZCraft's internal endpoints, the same functions on both), each called through one wrapper in `src/platform/` that returns a no-op/`null` when the module is missing (Expo Go, or a device without it). Config plugins of our own live in `plugins/` and are listed in `app.json`.
- One codebase for iOS and Android: do not write `{ ios, android }` names or `Platform.OS` branches in screens or data files. A per-device difference lives in exactly one small module that the rest of the code calls by a device-independent name — icons in `src/platform/icons.tsx`, `mimeFor` in `src/platform/files.ts`, biometric names, strength and whether saving also asks for biometrics (`saveAsksBiometrics`) in `src/auth/faceId.ts`, Liquid Glass in `src/components/GlassButton.tsx`, steps and the step source's name (`healthSourceName`, given by the native module) in `src/platform/health.ts`, app-switcher privacy in `src/platform/privacyScreen.ts`, the keyboards for ID and password fields (`ID_KEYBOARD`, `PASSWORD_KEYBOARD`) in `src/platform/keyboard.ts`, the build number shown in the version label in `src/core/appVersion.ts`, whether a sheet reports that it finished closing (`MODAL_REPORTS_DISMISS`) in `src/platform/modal.ts`. Prefer asking whether a capability exists (the module returns `null` / `false`) over asking which device it is.
