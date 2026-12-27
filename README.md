<img src="docs/images/icon.png" width="96" alt="">

# EmployeeApp

**社員が EZCraft・CoCoToru・L-Connec+ をスマホで使うアプリ「LINCREA」。**

![platform: iOS | Android](https://img.shields.io/badge/platform-iOS%20%7C%20Android-222226?style=flat-square&logo=expo&logoColor=white)
![language: TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)

![マイアプリ・会議室予約・給与明細の画面。中身は見本のデータ](docs/images/screen.png)

## 機能

- **勤怠 TiMS**: 勤務表・工数・各種申請・承認
- **給与・賞与明細、住民税の通知書**
- **健康診断、資格**
- **Walk the Talk**: 歩数のイベント
- **会議室予約**（CoCoToru）
- **社内金券**（L-Connec+）: 配分と精算申請

画面ごとの項目と操作は [docs/screens.md](docs/screens.md)。

## 動作要件

- iPhone か Android の端末
- EZCraft のアカウント。会議室予約と金券は、Microsoft でのサインイン

## インストール

- **iPhone**: TestFlight（[docs/distribution.md](docs/distribution.md)）
- **Android**: Google Play のテスト（[docs/android-release.md](docs/android-release.md)）

## 開発

Expo / React Native。Node.js と、端末に入れた Expo Go が必要。

```bash
npm install
npm run device      # 開発用のサーバーを起動し、出た QR コードを iPhone で読む
npx tsc --noEmit    # 型の確認
npm run lint
npm test
```

- 歩数や内部の口など、Expo Go で動かないものは開発ビルドで試す（[docs/device-testing.md](docs/device-testing.md)）
- 守る決まりは [AGENTS.md](AGENTS.md)
- 作業は枝を切り、PR で `develop` に入れる。マージすると TestFlight に出る（`docs/`・`*.md` だけの変更を除く）

## ドキュメント

| 文書 | 中身 |
|---|---|
| [docs/README.md](docs/README.md) | 文書の目次と用語集 |
| [docs/architecture.md](docs/architecture.md) | システム構成・層・フォルダの地図 |
| [docs/data-flow.md](docs/data-flow.md) | ログイン・読み書き・端末に残すもの |
| [docs/screens.md](docs/screens.md) | 画面の一覧と共通の決まり |
| [docs/distribution.md](docs/distribution.md) | TestFlight で配る流れ |
| [docs/android-release.md](docs/android-release.md) | Google Play で配る流れ |
| [docs/backlog.md](docs/backlog.md) | 残っている課題 |
