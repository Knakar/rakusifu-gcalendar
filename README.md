# rakusifu-gcalendar

らくしふの確定シフトを Google カレンダーへ同期する Google Apps Script です。東京時間を基準に当月 1 日から翌月末日までの確定シフトを取得し、新規登録・差分更新・今日以降の削除同期を行います。

## セットアップ

Node.js 22.12 以降の 22 系が必要です。

```bash
npm ci
npm run check
```

### 設定ファイルの作成

`npm run build`（または `npm run check`）を実行すると、`dist/settings.html` がまだない場合はリポジトリルートのテンプレート `settings.example.html` から自動生成されます。生成された `dist/settings.html` を編集して、認証情報とカレンダー設定を記入します。すでに `dist/settings.html` がある場合は、再ビルドしても上書きされません。`dist/` は Git の対象外です。

`dist/settings.html` は JSON 形式ですが、文字列（`"..."`）の外側に `//` 行コメントや `/* ... */` ブロックコメントを記述できます（末尾の余分なカンマは使えません）。コメントのない通常の JSON もそのまま読み込めます。

```jsonc
{
  // らくしふのログイン情報（必須）
  "rakushifu": {
    "employeeCode": "<従業員コード>",
    "password": "<パスワード>",
    "enterpriseCode": "<企業コード>"
  },

  /*
   * Google カレンダー同期の設定（省略可）
   * 省略した項目には既定値が使われます
   */
  "calendar": {
    // 同期先カレンダーID（"primary" または省略でデフォルトカレンダー）
    "calendarId": "primary",

    // 予定のタイトル
    "title": "シフト",

    // true かつポジションがある場合、タイトルを「シフト (ポジション)」にする
    "includePositionInTitle": true,

    // 予定の基本色（null で指定なし。色名・"1"〜"11"・6桁HEXに対応）
    "color": "BLUE",

    // ポジションごとの色上書き（一致するポジションは color より優先）
    "positionColors": {
      "キッチン": "#51B749",
      "ホール": "ORANGE"
    },

    // 通知設定（null でカレンダー既定、[] で通知なし、配列で個別指定）
    "reminders": [
      { "method": "popup", "minutes": 60 },
      { "method": "email", "minutes": 1440 }
    ],

    // true のとき説明欄の末尾に managedLabel を記載する（false でも非表示タグは付与）
    "showManagedLabel": true,

    // 説明欄の末尾に記載する文言
    "managedLabel": "らくしふから自動登録 (rakusifu-gcalendar)"
  }
}
```

#### 設定項目

`rakushifu` は必須です。`calendar` とその各項目は省略でき、省略時は既定値が使われます。

| 項目 | 必須 | 既定値 | 説明 |
|---|---|---|---|
| `rakushifu.employeeCode` | 必須 | — | らくしふの従業員コード |
| `rakushifu.password` | 必須 | — | らくしふのパスワード |
| `rakushifu.enterpriseCode` | 必須 | — | らくしふの企業コード（`<企業コード>.enterprise.rakushifu.com` のサブドメイン） |
| `calendar.calendarId` | 任意 | `"primary"` | 同期先のカレンダー ID。`"primary"` または省略でデフォルトカレンダーを使う。指定した ID のカレンダーが見つからない場合はエラーになる |
| `calendar.title` | 任意 | `"シフト"` | カレンダーに登録する予定タイトルの基本文字列 |
| `calendar.includePositionInTitle` | 任意 | `true` | `true` かつシフトにポジションがある場合、タイトルを `<title> (<ポジション>)` にする。`false` またはポジションがない場合は `title` のみ |
| `calendar.color` | 任意 | `null` | 予定の基本色。`null` で色指定なし（新規作成時はカレンダー既定色、既存予定の更新時は既存色を維持） |
| `calendar.positionColors` | 任意 | `{}` | ポジション名ごとに色を上書きするマップ（キーはポジション名と完全一致）。一致した場合は `color` より優先する |
| `calendar.reminders` | 任意 | `null` | 通知設定。`null` でカレンダー既定を維持（更新時は既定へ戻す）、`[]` で通知なし、`method`（`"popup"` または `"email"`）と `minutes`（0 以上の整数）のオブジェクト配列で個別指定 |
| `calendar.showManagedLabel` | 任意 | `true` | `true` のとき説明欄末尾に `managedLabel` を追加する。`false` のときは非表示タグのみで管理する |
| `calendar.managedLabel` | 任意 | `"らくしふから自動登録 (rakusifu-gcalendar)"` | `showManagedLabel` が `true` のときに説明欄末尾へ記載する文言 |

`color` と `positionColors` の値には Google カレンダーの `CalendarApp.EventColor` の色名（大文字・小文字を区別しない）、ID 文字列（`"1"` 〜 `"11"`）、または 6 桁 HEX（`#RRGGBB` / `RRGGBB`）を指定できます。HEX を指定した場合は、次の 11 色のうち RGB が最も近い色へ自動変換されます。指定形式が不正な場合はエラーになります。

| ID | 色名 | 基準 RGB |
|---|---|---|
| `"1"` | `PALE_BLUE` | `#A4BDFC` |
| `"2"` | `PALE_GREEN` | `#7AE7BF` |
| `"3"` | `MAUVE` | `#DBADFF` |
| `"4"` | `PALE_RED` | `#FF887C` |
| `"5"` | `YELLOW` | `#FBD75B` |
| `"6"` | `ORANGE` | `#FFB878` |
| `"7"` | `CYAN` | `#46D6DB` |
| `"8"` | `GRAY` | `#E1E1E1` |
| `"9"` | `BLUE` | `#5484ED` |
| `"10"` | `GREEN` | `#51B749` |
| `"11"` | `RED` | `#DC2127` |

## 同期の仕様

- 取得期間と対象シフト: 実行時点の東京時間で当月 1 日から翌月末日までの確定シフトを取得します。休み（`off`）や削除済みのシフトは対象外です。`25:30` のような 24 時以降の終了時刻も翌日の時刻として登録します。
- 予定の内容と識別タグ: 説明欄にはポジション（ある場合）と休憩時間（`HH:MM-HH:MM` 形式、休憩がない場合は `休憩なし`）を記載し、`showManagedLabel` が `true` のときは末尾に `managedLabel` を追加します。このスクリプトが作成・更新した予定には、識別用の非表示タグ（`managedBy: "rakusifu-gcalendar"`、`shiftId`、`shiftDate`、`fingerprint`）を常に付与します。
- 既存予定との重複許可: `managedBy` タグが `"rakusifu-gcalendar"` ではない予定（手動登録や別ツールで作成した予定）には一切触れず、時間帯が重なっていてもそのまま残した上でシフト予定を登録します。
- 差分更新: 取得した確定シフトを、このスクリプトが管理する予定と `shiftId` タグで照らし合わせます。未登録なら新規作成し、内容（日付・時刻・タイトル・説明欄・色・通知）に変更がなければ何もしません。変更がある場合は予定を作り直さず、既存予定を更新します。
- 今日以降の削除同期: このスクリプトが管理する予定のうち、`shiftId` が今回の確定シフトに含まれないものは、タグの `shiftDate` が**東京時間の今日以降かつ翌月末日以下**の範囲にある場合だけ削除します。実行日より前の過去シフトや取得範囲外の予定は削除しません。前月末から当月 1 日にまたがるシフトであっても、`shiftDate` タグの日付で判定するため誤って削除しません。
- 排他制御とエラー時の保護: 実行時は `LockService.getScriptLock()` でロックを取得し、終了時に必ず解放します。ロックの取得やらくしふからの取得に失敗した場合、または設定エラーが起きた場合は、Google カレンダーを一切変更せず終了します。

## ビルドと clasp によるデプロイ・日次トリガーの設定

### 1. clasp の初期設定とビルド・デプロイ

事前に Google Apps Script の設定画面（`https://script.google.com/home/usersettings`）で **Google Apps Script API** をオンにしておきます。`clasp` は `npx @google/clasp` で実行できます。導入済みの場合は `clasp` に読み替えてください。

1. Google アカウントでログインします。

```bash
npx @google/clasp login
```

2. 新規プロジェクトを作るか、既存の Apps Script プロジェクト（スクリプト ID: `<スクリプトID>`）を `dist/` に紐づけます。作成される `.clasp.json` は Git の対象外です。

```bash
# 新規作成する場合
npx @google/clasp create --type standalone --title "rakusifu-gcalendar" --rootDir dist

# 既存プロジェクトへ紐づける場合
npx @google/clasp clone <スクリプトID> --rootDir dist
```

3. `npm run build` を実行して `dist/main.js` と `dist/settings.html`（未作成時のみ）を生成します。[設定ファイルの作成](#設定ファイルの作成) を参照して `dist/settings.html` に認証情報とカレンダー設定を記入し、必要であれば `dist/appsscript.json` の `timeZone` を `"Asia/Tokyo"` にします。
4. `dist/` 配下（`dist/main.js`・`dist/settings.html`・`dist/appsscript.json`）を Google Apps Script へ反映します。コードを更新したあとは再度 `npm run build` してから `push` してください（既存の `dist/settings.html` は上書きされません）。

```bash
npm run build
npx @google/clasp push
```

5. `npx @google/clasp open` を実行するか、Google Drive / Apps Script 一覧から Apps Script エディタを開きます。上部メニューで実行する関数に `App` を選んで「実行」をクリックし、外部リクエストと Google カレンダーへのアクセス権限を承認します。

### 2. 毎日 1 回の時間主導型トリガーの設定

1. Apps Script エディタの左メニューから「トリガー」（時計アイコン）を開きます。
2. 右下の「トリガーを追加」をクリックします。
3. 次の内容を設定して「保存」をクリックします。
   - 実行する関数を選択: `App`
   - 実行するデプロイを選択: `Head`
   - イベントのソースを選択: `時間主導型`
   - 時間ベースのトリガーのタイプを選択: `日付ベースのタイマー`
   - 時刻を選択: 毎日実行したい時間帯（例: `午前 6 時～ 7 時`）
   - エラー通知設定: 任意（例: `毎日通知を受け取る`）

差分更新で動作するため、同じ日に手動で `App` を再実行しても重複登録は起きません。

## コマンド

| コマンド | 内容 |
|---|---|
| `npm test` | テストを実行する |
| `npm run typecheck` | 型を検査する |
| `npm run build` | `dist/main.js` を作る（`dist/settings.html` が未作成なら `settings.example.html` から生成する） |
| `npm run check` | 型検査、テスト、ビルドを順に実行する（CIと同じ内容） |
