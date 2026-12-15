# 設定統一（settings.html コメント対応）と Google カレンダー同期の実装

## 目的

らくしふから取得した確定シフトを Google カレンダーへ1日1回の自動実行で安全に同期できるようにする。認証情報とカレンダー設定は既存の `settings.html` に統一し、`settings.html` にコメントを記述しても読み込めるようにする。あわせて、ファイル名にタイポのある空ファイル `src/googleCalnedar.ts` を `src/googleCalendar.ts` へ改める。

## 受け入れ条件

- 統合設定読み込みとコメント対応（`settings.html`）
  - `HtmlService.createHtmlOutputFromFile("settings").getContent()` の内容を、文字列リテラル外（`"..."` の外側）の `//` 行コメントおよび `/* ... */` ブロックコメントを除去した上で JSON として解析すること（文字列リテラル内の `//` や `/*`、たとえば URL 等はそのまま残すこと）。既存のコメントなし JSON もそのまま読み込めること。
  - 最上位の `rakushifu`（既存の `employeeCode`、`password`、`enterpriseCode`）に加えて、省略可能な `calendar` セクションを読み込むこと（`calendar` を省略しても既定値で動作すること）。
  - `calendar` の設定項目と既定値・検証
    - `calendarId`（任意、省略または `"primary"` のときはデフォルトカレンダー、それ以外は `CalendarApp.getCalendarById(calendarId)`。対象カレンダーが存在しない場合はエラーを送出すること）
    - `title`（任意、既定: `"シフト"`）
    - `includePositionInTitle`（任意、既定: `true`。`true` かつシフトの `position` が非 `null` のときはタイトルにポジションを含め、`false` または `position` が `null` のときは `title` のみにすること）
    - `color`（任意、既定: `null`＝色を指定しない。Google カレンダーの `CalendarApp.EventColor` の色名（大文字・小文字を区別しない）または `"1"`〜`"11"`、もしくは 6 桁 HEX（`#RRGGBB` または `RRGGBB`）を受け付け、HEX は公式 11 色の RGB に最も近い `EventColor` 値へ変換すること。不正な値はエラーを送出すること）
    - `positionColors`（任意、既定: `{}`。ポジション名ごとの色上書きマップ。同じ色解決規則を使い、シフトの `position` が一致すればそちらを優先し、一致しなければ `color` を使うこと）
    - `reminders`（任意、既定: `null`＝カレンダー既定の通知を維持。`[]` のときは `removeAllReminders()` のみで通知なし。`{ method: "popup" | "email", minutes: number }[]` のときは `removeAllReminders()` のあと `addPopupReminder(minutes)` / `addEmailReminder(minutes)` を順に設定すること。`minutes` が 0 以上の整数でない場合や不正な `method` はエラーを送出すること）
    - `showManagedLabel`（任意、既定: `true`。`true` のときは非表示タグに加えて説明欄末尾にもこのアプリから追加した旨の文言を入れ、`false` のときは非表示タグのみにすること）
    - `managedLabel`（任意、既定: `"らくしふから自動登録 (rakusifu-gcalendar)"`。`showManagedLabel` が `true` のときに説明欄末尾へ記載する文言）
- 予定の内容と識別タグ
  - 開始・終了時刻は `date`（`YYYY-MM-DD`）と `startTime` / `endTime` から東京時間（UTC+09:00）の `Date` として構築し、`endTime.hour >= 24` の日またぎシフト（例: `25:30` は翌日 `01:30`）も正しく扱うこと。
  - 説明欄にはポジション（`position` がある場合）と休憩時間（複数可、`HH:MM-HH:MM` のゼロ埋め形式。休憩がなければ「なし」等）をテキストで表示し、`showManagedLabel` が `true` のときは末尾に `managedLabel` を添えること。
  - すべての作成・更新イベントに、このアプリから追加したことを示す非表示タグ（`managedBy: "rakusifu-gcalendar"`、`shiftId`、`shiftDate`、`fingerprint`）を必ず `setTag` で付与すること（`showManagedLabel: false` でも非表示タグは必須）。
- 既存予定との重複許可と差分同期・削除同期（`src/googleCalendar.ts`）
  - 空ファイル `src/googleCalnedar.ts` を削除し、カレンダー同期処理を `src/googleCalendar.ts` に実装すること（通信モジュール・変換モジュールと分離すること）。
  - `getTag("managedBy") !== "rakusifu-gcalendar"` の既存予定には一切触れず、時間帯が重複していてもそのまま許可すること。
  - 取得した確定シフトごとに、既存のアプリ管理イベント（`shiftId` 一致）と突き合わせること。
    - 未登録なら `createEvent` で新規作成し、色・通知・タグを設定する。
    - 登録済みかつ `fingerprint` が一致するなら変更しない（No-op）。
    - 登録済みかつ `fingerprint` が異なるなら既存イベントの時刻・タイトル・説明欄・色・通知・タグを更新する（色指定が `null` になった場合は既存の挙動を維持または仕様を設計で明確化する）。
  - 削除同期
    - `getTag("managedBy") === "rakusifu-gcalendar"` かつ `getTag("shiftDate")` が **東京時間の実行日（今日）以降かつ取得範囲の終端以下（`today <= shiftDate <= endDate`）** にあるアプリ管理イベントのうち、今回取得した確定シフトに含まれない `shiftId` のイベントを `deleteEvent()` で削除すること。
    - 実行日より前の過去シフト（`shiftDate < today`）や取得範囲外（`shiftDate > endDate`、または `shiftDate` タグなし）のイベントは削除しないこと（前月末からの 24 時超えシフトが当月 1 日にまたがっていても誤削除しないこと）。
- エントリポイント（`src/index.ts`）と 1 日 1 実行の安全性
  - `main()` は `LockService.getScriptLock()` でロックを取得し、設定読み込み・`getSchedules()` による取得・`src/googleCalendar.ts` による同期を実行し、`finally` で必ず `releaseLock()` を呼ぶこと。ロック取得に失敗した場合はエラーを送出し、取得やカレンダー更新を行わないこと。
  - `getSchedules()` が失敗（例外送出）した場合は、カレンダー API を一切呼ばずに終了すること。
- GAS V8 互換性と品質ゲート
  - `src/` および `dist/main.js` が `URL`・`URLSearchParams`・`module`・`require` に依存しないこと。
  - `tests/build.test.mjs` で `dist/main.js` を GAS 相当の VM（`HtmlService`、`UrlFetchApp`、`CalendarApp`、`LockService` のみ提供）で評価し、`App()` が設定読み込み（コメント付き `settings.html`）・シフト取得・カレンダー同期まで完走することを確認すること。
  - `README.md` に統合した `settings.html`（コメント付き設定例）とカレンダー同期・1日1実行トリガーの説明を反映すること。
  - `npm run check`（型検査、テスト、ビルド）がすべて通ること。

## 対象外

- 実際のらくしふや Google カレンダーへの接続実行、および `clasp push`。
- `dist/settings.html`（実認証情報）の作成・編集・読み取り。
- 複数店舗間のヘルプ店舗名表示やメモ欄（`memo_text`）の表示。
