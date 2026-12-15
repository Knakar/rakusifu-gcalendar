# シフト固有 ID とポジション名の取得

## 1. 目的と範囲

企業セッション確立後に企業マスタを一度取得する。確定シフトごとにシフト自身の ID とポジション名を返し、後続のカレンダー同期で利用できるようにする。設定の読み込み、認証、取得期間、日別のグループ化、勤務・休憩時刻の変換は維持する。config.html の読み込み、カレンダー操作、実接続、clasp push は対象外。

## 2. 公開インターフェース

パスはリポジトリのルート基準。型は type import を使う。以下のうち export のない型は構造の説明用で、テストから直接 import しない。

### src/index.ts

```ts
type Time = { hour: number; minute: number }
type RestTime = { startTime: Time; endTime: Time }
export type WorkSchedule = {
  id: number
  position: string | null
  startTime: Time
  endTime: Time
  restTimes: RestTime[]
}
export type DailySchedule = { date: string; schedules: WorkSchedule[] }
export function main(): DailySchedule[]
```

### src/parseSchedules.ts

```ts
type ApiRestTime = {
  start_hour: number
  start_minute: number
  end_hour: number
  end_minute: number
}
type ApiSchedule = ApiRestTime & {
  id: number
  date: string
  attending_genre_id?: number | null | undefined
  belonging_genre_id?: number | null | undefined
  rest_times: ApiRestTime[] | null
  off?: boolean
  deleted_at?: string | null | undefined
}
export type ApiResponse = {
  user_submit_terms: { schedules: ApiSchedule[] }[]
}
export function parseSchedules(data: ApiResponse, genres: ReadonlyMap<number, string>): DailySchedule[]
```

第2引数は必須。既存の変換テストにも各シフトの id とマップを渡す。対応がない場合は空の Map を使う。

### src/rakushifu.ts と GAS

- src/rakushifu.ts は `export function getSchedules(): DailySchedule[]` を公開する。main() はその結果を返す。
- dist/main.js のグローバル関数は `App(): DailySchedule[]`。VM ではこの関数を呼ぶ。

## 3. 外部との境界

`HtmlService.createHtmlOutputFromFile("settings").getContent()` は `{ rakushifu: { employeeCode: string, password: string, enterpriseCode: string } }` の JSON 文字列を返す。テストには架空の値だけを使う。CalendarApp は呼ばない。

`UrlFetchApp.fetch(url, options)` を下表の順で同期的に呼ぶ。E は設定の enterpriseCode、H は `https://<E>.enterprise.rakushifu.com`。全リクエストで options に `muteHttpExceptions: true`、`followRedirects: false` を指定する。method は小文字。各ヘッダーには次の値を使う。

- 全件の User-Agent は `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3`
- Accept は `application/json, text/plain, */*`
- Referer は `https://accounts.rakushifu.com/`
- Cookie は保存済みのうち、送信先のドメインとパスに合う名前と値を `; ` で連結する。該当なしなら省略する。

|段階|method と URL|共通分以外の headers|成功応答|
|---|---|---|---|
|1 ログイン|post `https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser`|Accept, Referer|200 または 201、Set-Cookie|
|2 企業認証|get `H/authenticated_users?role=staff&enterprise_code=<encodeURIComponent(E)>`|Referer|302、Location と Set-Cookie|
|3 企業マスタ|get `H/typed/v1/ajax/common/root/company`|Accept|200、本文は `{ genres: { id: number, name: string }[] }` の JSON|
|4 確定シフト|get `H/ajax/staff/v2/schedules/confirmed/me?start_date=<開始日>&end_date=<終了日>`|Accept|200、本文は ApiResponse の JSON|

段階1の options はさらに `contentType: "application/json"` と、設定の3値を順に employee_code、password、enterprise_code のキーにした JSON 文字列の payload を持つ。段階4の日付は Date.now() を日本時間で見た当月初日と翌月末日（YYYY-MM-DD）。

応答の偽物は `getResponseCode(): number`、段階1・2では `getAllHeaders(): Record<string, string | string[] | undefined>`、段階3・4では `getContentText(): string` を提供する。応答ヘッダー名は大文字小文字を区別しない。Set-Cookie は単一文字列または配列。例えば段階1で Set-Cookie に `a=one; Domain=.rakushifu.com; Path=/`、段階2で Location に `/home`、Set-Cookie に `s=two; Path=/` を返すと、段階2の Cookie は `a=one`、段階3・4は `a=one; s=two` になる。

## 4. 振る舞い表

|ID|条件|期待結果|
|---|---|---|
|F01|段階1が200または201、段階2が有効な302|同じセッションで表の段階3を1回呼び、成功後に段階4を呼ぶ。複数シフトでも取得回数は同じ|
|F02|段階1が200・201以外、または段階2が302以外|該当段階で Error("サインイン失敗")。後続の通信なし|
|F03|302の Location が文字列でない、空白除去後に空、またはパスが /users/sign_in か /sign-in|絶対URLやクエリ付きでも Error("サインイン失敗")。企業マスタ以降は呼ばない|
|F04|企業マスタが200以外（201、302、500など）|getContentText を呼ばず Error("企業情報取得失敗")。確定シフトは取得しない|
|F05|企業マスタが200で genres に複数の要素|配列順に関係なく数値 id に対応する name が各シフトに反映される。getSchedules() と main() で同じ結果|
|F06|企業マスタが200で genres が空|確定シフトを取得し、各 position は null|
|F07|確定シフトが200以外|本文を読まず Error("スケジュール取得失敗")|
|F08|日本時間で12月、UTCではまだ11月の時点|開始日は12月1日、終了日は翌年1月31日|
|P01|同日に同じジャンルの別シフトがある|各要素に入力シフト自身の数値 id をそのまま保持し、両方返す|
|P02|両方のジャンル ID に異なる名前がある|attending_genre_id の名前を返す。数値 0 も有効|
|P03|attending_genre_id が null、明示的な undefined、または省略|belonging_genre_id に対応する名前を返す。こちらも 0 は有効|
|P04|両 ID が null、undefined または省略|シフトを残し position は null|
|P05|選択した ID が未登録|position は null。attending が未登録でも登録済みの belonging に切り替えない|
|P06|選択した ID の名前が空文字|position は null。別の ID で再検索しない|
|P07|名前が空白のみ、または前後に空白を含む|空文字以外は加工せずそのまま返す|
|P08|off が true、または deleted_at が null・undefined 以外（空文字を含む）|対象シフトを除外。除外分しかない日付は返さない|
|P09|off が false または省略、かつ deleted_at が null、undefined または省略|対象シフトを残す|
|P10|複数の term をまたいで有効な日付が B、A、B の順|日別配列は B、A の順。B の2件は入力順。除外された行は初出順に影響しない|
|P11|user_submit_terms が空、各 schedules が空、または全件除外|空配列を返す|
|P12|勤務や休憩の時刻に24時台や25時台がある|start_hour、start_minute を startTime の hour、minute に、end 側も同様に転記。日付も時刻も繰り上げない|
|P13|rest_times に複数の休憩|各区間を勤務と同じ規則で変換し入力順で restTimes に格納|
|P14|rest_times が空配列または null|restTimes は空配列|
|G01|src/ とビルド済み dist/main.js を確認|URL、URLSearchParams、module、require への実行時依存がない|
|G02|上記4グローバルを用意せず、GAS の偽物を置いた VM で dist/main.js を評価し App() を呼ぶ|マスタで名前が引ける行と引けない行の両方について id と position を含む DailySchedule[] を返す|
|G03|統合環境で npm run check を実行|型検査、テスト、ビルドが順に成功する|

## 5. 実装方針

段階2の Cookie 保存直後に既存の GasSession.fetch で企業マスタを取得する。ステータス確認後に genres から数値キーの Map を一度作り、parseSchedules に渡す。変換時は nullish 合体で先に ID を決めてから名前を引く。既存の日別 Map と時刻変換をそのまま使う。

## 6. 未決事項

受け入れ条件の範囲でユーザー判断が必要な事項はない。
