# rakusifu-gcalendar

らくしふの確定シフトを Google カレンダーへ同期する Google Apps Script です。東京時間を基準に当月 1 日から翌月末日までの確定シフトを取得し、新規登録・差分更新・今日以降の削除同期に加えて、今日以降の変更差分の検知を行います。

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

- 取得期間と対象シフト: 実行時点の東京時間で当月 1 日から翌月末日までの確定シフトを取得します。休み（`off: true`）や削除済み（`deleted_at` が `null` 以外）のシフトは対象外です。`22:00〜26:00` や `24:30〜27:00` のような 24 時以降の開始・終了時刻も、勤務日基準で翌日の時刻として登録します。既存予定の検索範囲は東京時間の当月 1 日 0 時から **翌月末日の 48 時（翌々日 0 時）** までとしており（勤務開始は勤務日の 48 時未満を想定）、翌月末日の深夜勤務も検索から漏れず、再同期時の重複作成や削除漏れを防ぎます。
- 予定の内容と識別タグ・旧バージョンからの移行: 説明欄にはポジション（ある場合）と休憩時間（`HH:MM-HH:MM` 形式、休憩がない場合は `休憩なし`）を記載し、`showManagedLabel` が `true` のときは末尾に `managedLabel` を追加します。このスクリプトが作成・更新した予定には、識別用の非表示タグ（`managedBy: "rakusifu-gcalendar"`、`shiftId`、`shiftDate`、`fingerprint`、`shiftSnapshot`）を常に付与します。`shiftSnapshot` に前回同期時のシフト内容（JSON）を保存するため、`PropertiesService` などの追加ストレージや追加権限なしで変更・削除を検知できます。旧バージョンで作成した `shiftSnapshot` のない管理予定（4 タグのみ）でもエラーにせず、`shiftDate` と `fingerprint` の情報（開始・終了時刻と説明欄のポジション・休憩）から 24 時以降の時刻を含めて前回内容を復元し、残す予定には `shiftSnapshot` を自動で補完して移行します。
- 既存予定との重複許可: `managedBy` タグが `"rakusifu-gcalendar"` ではない予定（手動登録や別ツールで作成した予定）には一切触れず、変更検知の対象からも除外します。時間帯が重なっていてもそのまま残した上でシフト予定を登録します。
- 差分更新と重複予定の整理: 取得した確定シフトを、このスクリプトが管理する予定と `shiftId` タグおよび `shiftDate` タグの組（`(shiftId, shiftDate)`）で照らし合わせます。未登録なら新規作成し、表示内容（日付・開始終了時刻・タイトル・説明欄・色・通知設定）に変更がなければ予定を書き換えません（`shiftSnapshot` が未設定・不正、または保存内容が古い場合のみタグを更新します）。同日中の変更（同じ `shiftId` かつ同じ `shiftDate`）は予定を作り直さず、既存予定をそのまま更新します。同じ `shiftId` でも別の日付へ移動した場合は独立した別キーとして扱い、旧日の予定を日時更新で使い回さず、新日の予定を新規作成します。同じ `(shiftId, shiftDate)` の管理予定が重複している場合は、`getEvents` の返却順で先頭 1 件を代表予定とし、シフトが残っているときは代表予定 1 件だけを比較・更新します。2 件目以降の重複予定は、`shiftDate` が今日〜翌月末日の範囲にある場合のみ削除します（過去日や翌月末日より後の重複予定は削除しません）。同じ `shiftId` でも `shiftDate` が異なる予定は重複整理の対象にしません。
- 今日以降の削除同期: このスクリプトが管理する予定のうち、`(shiftId, shiftDate)` の組が今回の確定シフトに含まれないもの（応答から消滅、`off: true`、`deleted_at` が `null` 以外、または同一 `shiftId` で別日へ移動した旧日分）は、タグの `shiftDate` が **東京時間の今日以降かつ翌月末日以下** の範囲にある場合だけ削除します（同じ `(shiftId, shiftDate)` の重複予定があれば全件を削除します）。実行日より前の過去シフトや翌月末日より後の予定は削除しません。前月末から当月 1 日にまたがるシフトや翌月末日の翌日分であっても、`shiftDate` タグの日付で判定するため誤って削除しません。また、`shiftId` や `shiftDate` の形式が不正な予定（実在しない日付を含む）は管理対象から除外し、削除や再利用をしません。同じ日に別 `shiftId` で作り直されたシフトや、同じ `shiftId` のまま別の日付へ移動したシフトでは、旧予定（対象期間内の場合）を削除し、新予定を新規作成します。
- 排他制御とエラー時の保護: 実行時は `LockService.getScriptLock()` でロックを取得し、取得できた場合は終了時に必ず解放します。ロックの取得やらくしふからの取得に失敗した場合、または設定エラーが起きた場合は、Google カレンダーを一切変更せず終了します。

## 変更検知と同期結果

同期処理では前回同期したシフト内容と今回の確定シフトを `shiftId` と勤務日（`date` / `shiftDate`）の組で照合し、追加・変更・削除を構造化データ（`ShiftChanges`）として返します。メールや Webhook など外部への通知送信機能は含まれていません。

### 検知のルール

- 対象期間: 勤務日（`date` / `shiftDate`）が **東京時間の実行日（今日）から翌月末日まで**（両端を含む、`today <= date <= endDate`）の範囲にあるシフトの変化を検知します。当月 1 日から昨日までの過去シフトもカレンダーへの作成・更新自体は行いますが、過去日（`date < today`）や翌月末日より後（`date > endDate`）の追加・変更・消滅は差分に含めません。
- 同日中の変更と別日への移動: 同一シフトとしての照合は `id` と勤務日（`date`）の両方が一致する場合のみ行います。同じ `id` かつ同じ勤務日（対象期間内）のシフト内容が変わった場合だけ `updated` として記録します。同じ `id` でも勤務日が別の日へ移動した場合（例: `4/1` → `4/2`）は `updated` には含めず、旧日の消滅と新日の登録を独立に判定します。
  - 対象期間内同士の移動: 旧日を `deleted`、新日を `added` として記録します（カレンダーも旧予定を削除し、新予定を新規作成します）。
  - 期間外（過去日または翌月末日より後）から対象期間内への移動: 新日の `added` のみを記録します（期間外の旧予定は削除せず残し、新予定を新規作成します）。
  - 対象期間内から期間外（当月の過去日や翌月末日より後）への移動: 旧日の `deleted` のみを記録します（旧予定を削除し、新日が当月の過去日であれば新予定を新規作成します）。
  - 期間外同士（過去日同士など）の移動: 差分なしとします（旧予定は削除せず残し、新日が当月の過去日であれば新予定を新規作成します）。
- 変更を判定する項目: `updated` では同日中の変更に対して次の 4 項目を比較し、変化した項目名がこの順で `changedFields` に入ります（`"date"` は含めません）。
  - `"startTime"`: 開始時刻（`{ hour, minute }`、勤務日基準で 24 時以上も保持）
  - `"endTime"`: 終了時刻（`{ hour, minute }`、勤務日基準で 24 時以上も保持）
  - `"position"`: ポジション名（`string | null`）
  - `"restTimes"`: 休憩時間の配列（件数や時刻の変化だけでなく、入力順の並び替えも変更として検知）
- 表示設定のみの変更は除外: タイトル・色・通知設定・`managedLabel` などのカレンダー設定だけを変更した場合、予定の表示は更新されますがシフト内容自体は変わらないため `updated` には記録されません。
- 別 ID での再作成と重複予定の扱い: 同じ日に別 `shiftId` で再作成されたシフトは、`updated` ではなく旧シフトの `deleted` と新シフトの `added` として記録されます。同じ `(shiftId, shiftDate)` の重複予定があった場合は、`getEvents` の返却順で先頭 1 件（代表予定）の内容を前回値として比較し、重複整理で削除した余分な予定は `deleted` に含めません（シフト消滅時に同じ `(shiftId, shiftDate)` の重複予定を複数削除した場合も、`deleted` は代表予定の 1 件のみです）。同じ `shiftId` でも `shiftDate` が異なる予定は独立した別キーとして扱うため、互いに代表選択へ影響しません。

### 戻り値の形式

`main()` は取得した当月 1 日〜翌月末日の全確定シフト（`days`）と、今日〜翌月末日の変更差分（`changes`）を返します。`syncGoogleCalendar(days, settings, now)` は `changes`（`ShiftChanges`）を返し、差分算出ロジックは `src/shiftChanges.ts` の純粋関数 `detectShiftChanges(previous, current, today, endDate)` として分離しています。

戻り値はすべて `Date` オブジェクト・関数・`undefined` を含まないプレーンなオブジェクトのため、そのまま JSON へシリアライズして後続処理へ渡せます。

```ts
// main() の戻り値: { days: DailySchedule[]; changes: ShiftChanges }
type Time = { hour: number; minute: number }
type RestTime = { startTime: Time; endTime: Time }

type WorkSchedule = {
  id: number
  position: string | null
  startTime: Time
  endTime: Time
  restTimes: RestTime[]
}

type DailySchedule = {
  date: string // "YYYY-MM-DD"
  schedules: WorkSchedule[]
}

type ShiftSnapshot = WorkSchedule & {
  date: string // "YYYY-MM-DD"
}

type ChangedField = "startTime" | "endTime" | "position" | "restTimes"

type ShiftChanges = {
  added: ShiftSnapshot[]
  updated: {
    before: ShiftSnapshot
    after: ShiftSnapshot
    changedFields: ChangedField[]
  }[]
  deleted: ShiftSnapshot[]
}
```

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
