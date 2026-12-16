This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Documentation

`docs/README.md` is the index: `docs/architecture.md` (systems, design decisions, layers, folders), `docs/data-flow.md` (reads and writes, sign-ins, demo mode, what the device keeps, logout), `docs/screens.md` (routes, screen flows, shared UI rules), `docs/screens/*.md` (one per app: for each screen a demo image, its items, actions and events, and input checks with their messages), `docs/features/*.md` (how a feature outside EZCraft works and the rules it keeps: `rooms.md`, `vouchers.md`), and the release and device-testing guides. They are written in Japanese and describe the code; this file and the code win when they disagree. When a change alters what they describe (a screen, its items or messages, a flow, what is stored on the device, a connection), update them in the same pull request. The images in `docs/screens/images/` are the demo session drawn on the web; retake the ones a change affects with `scripts/screenshots/` (see its README; it changes only `node_modules`, so run `npm ci` afterwards).

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npm test                    # unit tests (jest-expo; files in src/__tests__/ named *-test.ts; helpers shared by tests in src/__tests__/support/)
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint, typecheck and `npm test` before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Screens under `app/(app)/` (shown only while someone is logged in) take the session with `useSignedInSession()` from `session/SessionContext.tsx`, never `useSession().session!`.
- Docs: https://docs.expo.dev/router/introduction.md

## Architecture (layers under `src/`)

A folder may import from its own layer and from lower layers, never from a higher one. `src/__tests__/architecture-test.ts` enforces this, counting `require()` and `import()` like `import` (and fails on a file placed outside these folders, on runtime import cycles, on a provider folder under `src/server/` imported from anywhere but `server/` itself, `auth/` or a feature's `*Source.ts`, on a `*Source.ts` anywhere but directly in a feature folder, on one feature using another that `FEATURE_USES` does not list, and on a table name (`t_…`, `m_…`, `TMS_…`, `TM_…`, quoted or in SQL) or the `WriteRow` type outside `server/`).

| Layer | Folders | What lives there |
| --- | --- | --- |
| 7 | `app/` | Expo Router routes only. A route wires a screen: it reads params, sets navigator options and passes callbacks; the screen UI lives in `screens/` or `components/`. |
| 6 | `screens/` | Screens (`LoginScreen`, `MyAppsScreen`, and one folder per app: `tims/` `payslip/` `health/` `qualifications/` `walk/` `rooms/`). |
| 5 | `components/` | UI parts. Shared screen parts and hooks live in `components/ui/` (`kit.tsx`, `pickers.tsx` — the entry of the pickers, whose parts are in `pickers/` —, `swipe.tsx`, `tabBar.tsx`, `useServerData.ts`, `useWrite.ts`, `useMoreItems.ts`, `useUnsavedGuard.ts`, `usePrivacyScreen.ts`). A screen that reloads when you come back to it passes `reloadIfStale` to `useReloadOnFocus` (it reloads only after a write from this device — every write goes through `useWrite`, which counts it — or 60 seconds after the last read, or after a failed read); a screen with input takes the "today" it loads with from `useOpenedDay()`, not from `todayString()` in render, so a date change does not reload it and wipe the input. A sign-in sheet closed during a read is `SignInDeclinedError` (`server/http.ts`, `failure.kind === 'signIn'`); never tell failures apart by their message text. |
| 4 | `myApps/` `attendance/` `apply/` `approval/` `payslip/` `health/` `qualifications/` `walk/` `rooms/` `vouchers/` `session/` `demo/` `employee/` | Features. Provider-independent: they work with `models/` types. The only file in a feature that may import a provider folder is its `*Source.ts`, placed directly in the feature folder; it is also where a demo session gets its sample data (My Apps and the server-side logout included: `myApps/myAppsSource.ts`, `session/sessionSource.ts`). Who is logged in (the TiMS employee, with the company e-mail address) is `loadTimsMe` in `employee/employeeSource.ts`, used by attendance, rooms and vouchers alike. `demo/` is the App Review demo mode (sample data, never touches the server; see below). `rooms/` is meeting-room booking (CoCoToru) and `vouchers/` is the company vouchers of L-Connec+ (show what you hold, give vouchers, apply to be paid back, approve others' applications); neither is an EZCraft app: `myApps/extraApps.ts` adds their My Apps rows, and My Apps lists apps under one heading per system — "EZCraft", then "CoCoToru", then "L-Connec+" — since each has its own sign-in. Which feature uses which is listed in `architecture-test.ts` (`FEATURE_USES`); a new pairing is added there on purpose. Their rules are under "Feature rules" below; how each works is in `docs/features/`. |
| 3 | `auth/` | The login flow and credential storage. |
| 2 | `server/` | Talking to servers (named `server/`, not `api/`: the app uses no REST API key; EZCraft is called with the login session). `server/http.ts` is the transport shared by every API (timeouts, network errors, error text). Each provider has its own folder: `server/ezcraft/`, `server/cocotoru/` (CoCoToru's JSON API with the cookie session; the session comes from a SAML sign-in through Microsoft, done once in a WebView sheet with SSO's "remember me" mark, then renewed by following `/login/request/` redirects one at a time, only to CoCoToru, SSO and Microsoft — see the comment at the top of `server/cocotoru/client.ts`. The sheet's WebView gets a fresh cookie store each time (`cacheEnabled={false}`), but on iOS `sharedCookiesEnabled` copies the app's cookies into it, and on Android it shares one cookie store with the app, so only clearing the cookies removes a previous sign-in. On iOS the cookies the WebView receives (the SSO mark) reach the app only because `patches/react-native-webview+14.0.1.patch` copies them before the WebView reports a page as loaded; the sheet closes on `onLoad` (not `onNavigationStateChange`, which also fires when a page starts loading). It opens only those sign-in pages (`isSignInPage`; other links go to the browser); API calls never follow a redirect (it means the login expired). Never call `users/get_list`: it returns e-mail addresses and IC card numbers), `server/lconnect/` (L-Connec+'s API Gateway with the Cognito ID token in `Authorization`, like its web pages; the sign-in is Cognito's authorization code with PKCE through Microsoft (IdP `AzureAD-SAML`) in a WebView sheet, stopped at the web pages' registered `/idpcallback` so the app exchanges the code itself; only the refresh token is kept, with the person it belongs to, in the keychain of this device only, and only after the sign-in is checked — see the comment at the top of `server/lconnect/client.ts`; receipts live in its S3 bucket, `server/lconnect/receipts.ts`). `server/microsoftSignIn.ts` tells Microsoft's sign-in pages apart for both sign-in sheets. `server/ezcraft/session/` calls EZCraft's internal endpoints with the login session, the way its pages do: `sql` builds the query with escaped values, `pack` wraps the body like the pages, `client` sends it (`getData`). Use-case functions next to it (`server/ezcraft/holidays.ts`) hold the SQL and turn rows into `models/` types, and turn the write shapes in `models/` (`DayEntry`, `NewApply`, `ApplyChange`, …) into the rows they write; features never name a table or column. Never log SQL, rows or the passphrase. Plan: `docs/native-architecture.md`. |
| 1 | `models/` `platform/` `core/` `shims/` | Provider-independent data types / per-device adapters / config, clock, calendar (date maths, the page's `YYYY/MM/DD` form, the screens' date label `dateLabel` and Japanese public holidays `isNationalHoliday`, used by every layer), theme, one-sheet requests (`core/sheetRequest.ts`: the CoCoToru and L-Connec+ sign-in sheets' `roomsSignIn.ts` / `vouchersSignIn.ts` are one `createSheetRequest` each) / Metro shims. The company's servers keep Japan dates and times, so the app's "today" and "now" and the times it writes are Japan time whatever the device's time zone: take them from `core/clock.ts` (`todayString`, `japanTime`, `japanInstant`), never from a `Date`'s local fields (`getHours()`, `new Date(y, m, d)` for a moment in time). Steps are the one exception: a day of steps is the device's own day, as in the Health app. |

### Feature rules

These must not be broken. How each feature works (algorithms, endpoints, files, why) is in `docs/features/` — `rooms.md`, `vouchers.md` — and in `docs/data-flow.md`; read the one for the feature you change, and update it in the same pull request.

Every feature:

- Input checks live in the feature's rules file (`timsRules.ts`, `applyRules.ts`, `roomRules.ts`, `voucherRules.ts`); their order and messages follow the web pages. The screen calls them first to show the message; a `*Source.ts` write that can be reached without the screen's check (`saveDay`, `submitApply`, `giveVouchers`, `judgeApply`) checks again before writing.
- A write whose outcome is unknown is never sent again; the person is told to reload and check (`WriteUnknownError` for EZCraft, `LConnectUnsureError` for L-Connec+: the app's timeout, a connection lost after sending began, API Gateway's 504, or any other 5xx that carries no refusal message; a 2xx counts as written even when its body could not be read or is not JSON).
- A notification mail (TiMS applications, approvals, rejections, cancellations, the month's approval) is built inside the transaction and sent after the commit (`sendAfterCommit` in `apply/applySource.ts`), never before it. A mail that cannot be sent does not undo the write and is never thrown — throwing a login expiry there would make `withLogin` run the write a second time; the function returns `mailed` / `unsentMails` and the screen says the mail was not sent. A missing recipient address still stops the write inside the transaction.
- Adding an app means four places, checked by `src/__tests__/appRegistry-test.ts` and `demo-test.ts`: `myApps/knownApps.ts` (name, icon, order, route), the route under `src/app/(app)/`, `demo/demoApps.ts`, and — only for an app outside EZCraft — `myApps/extraApps.ts`.

Linked sign-ins (CoCoToru and L-Connec+; the device may change hands):

- A sign-in is used only after it is checked to belong to the person logged in. CoCoToru: nothing is read until `users/get_me` is the e-mail address that was used (a sign-in left unchecked — the sheet closed early — is checked before the next read; when `get_me` returns no address, nothing is read). L-Connec+: `/users/me`'s e-mail address must be TiMS's `email` (when both are known; when TiMS cannot be read, the sign-in is revoked, not kept unchecked), and only then is the refresh token kept, with the person it belongs to, in the keychain of this device only.
- Logging out of the app (by the user) signs out of CoCoToru and Microsoft, revokes and deletes the L-Connec+ sign-in, and then clears every cookie on the device (`clearCookies` in `platform/cookies.ts`). Before someone else logs in (`prepareLogin` in `session/SessionContext.tsx`) another person's sign-ins are revoked and the cookies cleared the same way. Only `session/linkedAccounts.ts` clears cookies, once, after every linked service has signed out (`roomsAccount` and `vouchersAccount` say what to do; `app/_layout.tsx` links them, so `session/` names no feature). When the cookies cannot be cleared, the record `rooms.account` is kept until a sign-out is confirmed, and `roomsSource` reads nothing for a new person until it is.
- Android backups stay off (`android.allowBackup: false` in `app.json`) so the 30-day SSO cookie is not copied to another device.
- Both sign-in sheets are built from `components/SignInSheet.tsx` (the frame, the WebView whose navigation rule is `signInNavigation` in `components/webViewRules.ts`, and the progress view) and open only sign-in pages; a new sign-in provider gets one `createSheetRequest` and a sheet made of those parts. A read that needs a sign-in asks the feature's `*SignIn.ts` for the sheet and retries once.

Meeting rooms (`rooms/`, CoCoToru):

- Never call `users/get_list`: it returns e-mail addresses and IC card numbers.
- Like CoCoToru's web pages, the screens never show or book days outside `RoomRules.days` or Japanese public holidays (`isRoomDay` in `rooms/roomRules.ts`).
- Follow CoCoToru's per-room, per-person permission (`Room.access`): a view-only room (`permission` 1) can be looked at but not booked and is left out of the form's room list, and a booking can be changed or cancelled only as the room's permission allows (own bookings, bookings of one's section, or all — `editableBy` in `server/cocotoru/rooms.ts`).
- API calls never follow a redirect (it means the login expired).

Vouchers (`vouchers/`, L-Connec+):

- Reads and writes use the same endpoints, bodies and codes as L-Connec+'s web pages (`server/lconnect/vouchers.ts`); a demo session changes only its sample data (`demo/demoVouchers.ts`).
- Ranks (`server/ezcraft/ranks.ts`) are read for oneself and the chosen distributees only, to split an application's amount by rank. The web pages read only one's own rank; reading the chosen distributees' ranks for this one use was agreed with HR by the owner (2026-12-14) — never read other people's ranks for anything else.
- As on the web pages, an application's body carries an e-mail address only for the applicant.
- The screens that show coworkers' amounts or ranks are hidden from the app switcher (`usePrivacyScreen`).
- A receipt saved on the device for preview gets a fixed name (`openReceiptFile`), never the server's id.
- The approvers start from L-Connec+'s approval route; the first-approval step holds up to 3 people (the route's first approver included) and the final approver cannot be removed.
- My Apps lists it in every build (`EXTRA_APPS`): on 2026-12-14 the owner chose to ship it to TestFlight before a real write (give, apply, judge) had been sent and checked.

Adding an external API (e.g. a new REST API next to EZCraft):

1. Put its client in `src/server/<provider>/` and use `serverFetch` and the errors from `src/server/http.ts`. Provider-specific rules (auth headers, tokens, how it reports an expired login) stay in that folder, like `server/ezcraft/server.ts`.
2. Convert responses into a type in `src/models/` inside the client; nothing outside `server/<provider>/` sees the raw response shape.
3. Screens and components never import `src/server/<provider>/`. Expose the call through a feature module that names the source in one place — e.g. `src/myApps/myAppsSource.ts` re-exports today's EZCraft `fetchMyApps`; switching the list to another API means changing that file only.
4. Put base URLs and other endpoint settings in `src/core/config.ts`.

## Demo mode (App Review)

TestFlight external testing and App Store review need a way into the app, and no EZCraft account can be given to Apple. Signing in with `DEMO_USERNAME` / `DEMO_PASSWORD` (`src/demo/demoAccount.ts`) opens a demo session (`session.demo`): My Apps lists `DEMO_APPS` (`src/demo/demoApps.ts`, returned by `myApps/myAppsSource.ts`), and each feature's `*Source.ts` returns in-memory sample data from `src/demo/` instead of calling `server/` (writes change only that sample data). A demo session never calls the server (no login, list, read, write or logout request). When adding a screen or feature that talks to the server, make its `*Source.ts` return sample data for a demo session, and add the app to `DEMO_APPS` if reviewers should see it. `src/__tests__/demoNoServer-test.ts` calls every exported `*Source.ts` function that takes a `session` with the demo session and fails if any `server/` function is called. Credentials and review notes: `docs/distribution.md`.

## Building and distributing (TestFlight via GitHub Actions — no EAS)

This project does not use EAS (no `eas.json`, no `eas build` / `eas submit` / `eas update`, no `expo-updates`).
Every push to `develop` (a merged pull request, except docs/tests/scripts-only or Android-only workflow changes) and a monthly schedule run the `release` job of `.github/workflows/testflight.yml` on a GitHub-hosted macOS runner:
checks → `npx expo prebuild --platform ios` → `xcodebuild archive` (automatic signing with the App Store Connect API key, stored only in the `testflight` GitHub Environment) → upload to TestFlight → revoke the Apple Development certificate Xcode created for the archive (`.github/testflight/revoke-dev-certs.mjs`; its private key dies with the runner, and leftover ones hit Apple's certificate limit and stop the archive) → keep only the newest build in internal and external testing (`.github/testflight/latest-only.mjs`, the owner's rule of 2026-12-16: wait for processing, add the build to every beta group, submit it for external beta review, expire older builds, keeping the newest externally approved one until the new build is approved; App Store Connect calls go through `.github/testflight/asc.mjs`). Pull requests run the unsigned `build` job (no secrets). The shared steps live in `.github/actions/prepare-ios/`.
The build number and commit are set by the workflow (`ios.buildNumber`, `extra.gitSha`); do not add them to `app.json`.
`develop` is what testers run via TestFlight; `main` (when it exists) records what was released on the App Store. Details: `docs/distribution.md`.
To ship a fix, merge it into `develop` — there are no over-the-air updates.

Android (distributed through Google Play's testing tracks — internal testing and closed testing — not public): `.github/workflows/android.yml` on an ubuntu runner. Pull requests run the `build` job (`npx expo prebuild --platform android` → `./gradlew assembleRelease`, debug key, no secrets); so does a push to `develop` while `ANDROID_PLAY_AUTO` is not `true`, to keep Gradle's and `node_modules`' caches on `develop`, the only caches a pull request can use besides its own. Gradle runs through `.github/android/gradle-retry.sh`, which runs it again only when it could not download a plugin or library. `release` (`./gradlew bundleRelease` signed with the upload key from the `google-play` GitHub Environment, kept as an Actions artifact, then sent to a Play testing track by `.github/android/upload-to-play.mjs`, our own script on Node built-ins) runs on a push to `develop` when the repository variable `ANDROID_PLAY_AUTO` is `true` (internal testing), or on a manual run on `develop` / `hotfix/*` (choose internal, closed = `alpha`, or none). Shared steps: `.github/actions/prepare-android/`. The workflow sets `android.versionCode` (minutes since 1970) and `extra.gitSha`; do not add them to `app.json`. Release signing is inserted into the generated `app/build.gradle` by `plugins/withAndroidReleaseSigning.js` from the `ANDROID_UPLOAD_*` environment variables (debug key when they are missing). Details: `docs/android-release.md`.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios` locally (the simulator needs no signing).
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Every dependency runs during the signed release builds next to the App Store Connect key (iOS) and the Android upload key, so add one only when an Expo module or a few lines of our own code cannot do the job.
- A package patched in `patches/` is pinned to the exact patched version in `package.json` (no `~`/`^`). When upgrading it, re-create the patch or drop it if upstream fixed the issue.
- `expo-router` is held at 58.0.34 (exact, and listed in `expo.install.exclude` in `package.json`, so `npx expo install --fix` and `expo-doctor` leave it alone). With 58.1.0 the first `useFocusEffect` after a cold start never runs — the focus event fires before the hook starts listening, while `isFocused()` is still false — so My Apps stays on its spinner (found on the iOS simulator, 2026-12-16). Before lifting the hold, make a development build, cold-start it with a saved session and check that My Apps lists the apps; then remove the exclude (`docs/backlog.md`).
- Our own native code lives only in local Expo modules under `modules/` (`health`: daily steps from HealthKit on iOS and Health Connect on Android, the same functions on both; `ezcraft-cipher`: the PBKDF2, raw DEFLATE and CryptoJS-style AES that wrap bodies for EZCraft's internal endpoints, the same functions on both), each called through one wrapper in `src/platform/` that returns a no-op/`null` when the module is missing (Expo Go, or a device without it). Config plugins of our own live in `plugins/` and are listed in `app.json`.
- One codebase for iOS and Android: do not write `{ ios, android }` names or `Platform.OS` branches in screens or data files. A per-device difference lives in exactly one small module that the rest of the code calls by a device-independent name — icons in `src/platform/icons.tsx`, `mimeFor` in `src/platform/files.ts`, biometric names, strength and whether saving also asks for biometrics (`saveAsksBiometrics`) in `src/auth/faceId.ts`, Liquid Glass in `src/components/GlassButton.tsx`, steps and the step source's name (`healthSourceName`, given by the native module) in `src/platform/health.ts`, app-switcher privacy in `src/platform/privacyScreen.ts`, the keyboards for ID and password fields (`ID_KEYBOARD`, `PASSWORD_KEYBOARD`) in `src/platform/keyboard.ts`, the build number shown in the version label in `src/core/appVersion.ts`, whether a sheet reports that it finished closing (`MODAL_REPORTS_DISMISS`) in `src/platform/modal.ts`. Prefer asking whether a capability exists (the module returns `null` / `false`) over asking which device it is.
