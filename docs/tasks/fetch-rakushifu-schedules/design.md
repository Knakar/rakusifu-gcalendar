# らくしふ確定シフト取得の設計

## 1. 目的と範囲

従業員コードでサインインし、企業セッションを確立してから、東京時間の当月と翌月の確定シフトを取得する。通信と、日別の勤務への変換を分離し、GAS V8 で動くようにする。既存の設定形式と出力型は維持する。カレンダー登録、実通信、clasp push、package.json の依存削除は対象外。

## 2. 公開インターフェース

パスはプロジェクト直下からの相対パス。すべて同期関数で、型は type import を使う。

| モジュール | 名前付きエクスポート |
|---|---|
| `src/index.ts` | `main(): DailySchedule[]`、既存型 `DailySchedule`、`WorkSchedule` |
| `src/rakushifu.ts` | `getSchedules(): DailySchedule[]` |
| `src/parseSchedules.ts`（新規） | `parseSchedules(data: ApiResponse): DailySchedule[]`、型 `ApiResponse` |

型の構造を以下に示す。Time、RestTime、ApiRestTime、ApiSchedule は内部型。

~~~ts
type Time = { hour: number; minute: number }
type RestTime = { startTime: Time; endTime: Time }
type WorkSchedule = { startTime: Time; endTime: Time; restTimes: RestTime[] }
type DailySchedule = { date: string; schedules: WorkSchedule[] }

type ApiRestTime = {
  start_hour: number; start_minute: number
  end_hour: number; end_minute: number
}
type ApiSchedule = ApiRestTime & {
  date: string
  rest_times: ApiRestTime[] | null
  off?: boolean
  deleted_at?: string | null | undefined
}
type ApiResponse = { user_submit_terms: { schedules: ApiSchedule[] }[] }
~~~

ビルド後の呼び出し口は `dist/main.js` のグローバル関数 `App(): DailySchedule[]`。

## 3. 外部との境界

- `HtmlService.createHtmlOutputFromFile("settings").getContent()` は `{ rakushifu: { employeeCode: string, password: string, enterpriseCode: string } }` という構造の JSON 文字列を返す。テストでは架空の値を使う。
- `UrlFetchApp.fetch(url, options)` は同期で応答を返す。応答の代役は `getResponseCode(): number`、`getAllHeaders(): Record<string, string | string[] | undefined>`、`getContentText(): string` を備える。Location は文字列、Set-Cookie は文字列または文字列配列。ヘッダー名は大文字小文字を区別しない。下表の③成功時の本文は ApiResponse の JSON 文字列。
- 現在時刻は標準の Date を使う。テストでは時計を固定する。npm test は TZ=Asia/Tokyo で動く。CalendarApp、Utilities など他の GAS サービスは使わない。

全リクエストの options に `muteHttpExceptions: true`、`followRedirects: false` を指定し、headers に空でない User-Agent を入れる。以下の Accept は `application/json, text/plain, */*`、Referer は `https://accounts.rakushifu.com/`。E は設定の enterpriseCode、H は `<E>.enterprise.rakushifu.com`。

| 手順 | method と URL | headers の追加項目と送信内容 |
|---|---|---|
| ① サインイン | `post` `https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser` | Accept、Referer。options.contentType は `application/json`。payload は設定の employeeCode、password、enterpriseCode を順に employee_code、password、enterprise_code に対応させた JSON 文字列 |
| ② 企業セッション | `get` `https://<H>/authenticated_users?role=staff&enterprise_code=<encodeURIComponent(E)>` | Cookie、Referer。payload なし |
| ③ 確定シフト | `get` `https://<H>/ajax/staff/v2/schedules/confirmed/me?start_date=<当月初日>&end_date=<翌月末日>` | Cookie、Accept。payload なし。両日とも YYYY-MM-DD |

## 4. 振る舞い表

通信の期待値は上表の URL、オプション、ヘッダーを含む。失敗時の例外はすべて Error で、表の引用部分を message とする。

| ID | 条件 | 期待結果 |
|---|---|---|
| A01 | getSchedules を開始 | settings を読み、設定値を使って①を送る。前回の Cookie を持ち越さない |
| A02 | ①が 201 または 200 | ①の Cookie を保存し②へ進む |
| A03 | ①がそれ以外（204、302、401、500 等） | 「サインイン失敗」。通信は①のみ |
| C01 | ①または②の Set-Cookie が単一文字列または配列。キーが sEt-CoOkIe の場合も含む | 各 Cookie を取り込み、送信時は `a=1; b=2` のように名前と値の組を連結する。属性は送らず、順序は問わない |
| C02 | ①で `shared=x%2By%3D==; Domain=.rakushifu.com; Path=/` | ②と③の Cookie に `shared=x%2By%3D==` がそのまま入る |
| C03 | ①で Domain なしの Cookie または企業ホストに一致しない Domain | ②にも③にもその Cookie を送らない |
| C04 | ①の共有 Cookie に Path=/ajax を指定 | ②には送らず③には送る。Path=/ajax2 ならどちらにも送らない |
| A04 | ②が 302 で Location が存在し、空でなく、/staff などサインイン画面以外を指す | 転送先を取得せず②の Cookie を保存し③へ進む。②で受けた `_Rakushifu_session=fake; Path=/` と①の共有 Cookie が③に共存する |
| A05 | ②が 302 以外（200、301、403、500 等） | 「サインイン失敗」。③を送らない |
| A06 | ②が 302 で Location のパスが /users/sign_in または /sign-in（絶対 URL、クエリ付きも含む） | 「サインイン失敗」。③を送らない |
| A07 | ②が 302 で Location ヘッダーが欠落 | 「サインイン失敗」。③を送らない |
| A08 | ②が 302 で Location が空文字列 | 「サインイン失敗」。③を送らない |
| D01 | ②成功時点が 2026-03-31T14:59:59Z | ③の期間は 2026-03-01 ～ 2026-04-30 |
| D02 | ②成功時点が 2026-03-31T15:00:00Z（東京の4月1日） | 2026-04-01 ～ 2026-05-31。①の時点が前月でも同じ |
| D03 | 東京の 2026 年12月 | 2026-12-01 ～ 2027-01-31 |
| D04 | 東京の 2025 年1月 | 2025-01-01 ～ 2025-02-28 |
| D05 | 東京の 2024 年1月 | 2024-01-01 ～ 2024-02-29 |
| F01 | ③が 200 | 本文を JSON として読み、parseSchedules の結果を返す。通信は計3回 |
| F02 | ③が 200 以外（201、302、500 等） | getContentText を呼ばず「スケジュール取得失敗」 |
| P01 | 勤務と休憩に start_hour、start_minute、end_hour、end_minute がある | それぞれ startTime と endTime の hour、minute に数値を写す。25時05分は hour=25、minute=5 のまま、勤務日も変えない |
| P02 | 複数の term に有効な勤務が日付 B、A、B の順で現れる | 日付の初出順に B、A の2件を返す。B の schedules は term をまたいで入力順を保ち、開始時刻で並べ替えない |
| P03 | rest_times が複数件 | 全件を入力順で restTimes に入れる |
| P04 | rest_times が空配列または null | restTimes は空配列 |
| P05 | off が true | その勤務を除く。同日にある off が false または省略された未削除の勤務は残す |
| P06 | deleted_at が null、undefined、または省略 | off が true でなければ残す |
| P07 | deleted_at が日時文字列または空文字列 | その勤務を除く |
| P08 | ある日が休み・削除済みのみ | その日の日別要素を作らない |
| P09 | user_submit_terms が空、全 schedules が空、または全勤務が除外対象 | 空配列を返す |
| G01 | main を呼ぶ | getSchedules の戻り値をそのまま返す。取得時の例外も呼び出し元へ伝わる |
| G02 | src とビルド成果物を確認 | tough-cookie、URL、URLSearchParams など GAS V8 にない機能に依存しない |
| G03 | `tests/build.test.mjs` 内で `node esbuild.js` を実行し、生成直後の `dist/main.js` を GAS 相当の VM で評価して `App()` を呼ぶ | `main()` を通じて①〜③が順に各1回実行され、③の勤務を変換した `DailySchedule[]` が返る |
| G04 | プロジェクト全体で npm run check を実行 | 型検査、テスト、ビルドが順に成功する |

## 5. 実装方針

- 取得ごとに Cookie を管理する。Cookie の名前と値は最初の等号で分け、値はデコードしない。Domain 省略時は発行ホスト限定、指定時は先頭のドットを除いたドメインとの一致またはそのサブドメインを対象とする。Path は区切りを考慮して照合する。通信先のホストとパスは既知なので URL オブジェクトは不要。
- ②成功後に一度だけ現在時刻を読み、東京の年月から当月1日と翌々月の0日を求める。月日を2桁にそろえる。
- 変換は GAS に依存しない。term と勤務を入力順に走査し、有効な勤務を日付ごとの Map に集める。
- G03 は既存のビルドテストで、ビルド成功後に新しい VM を作る。標準 JS 組み込みに加えて第3節の `HtmlService` と `UrlFetchApp` の代役だけを渡し、`URL`、`URLSearchParams`、`module`、`require` は提供しない。①は 201 と共有 Cookie、②は 302 と `Location: /staff` と企業 Cookie、③は 200 と有効な勤務1件を含む JSON を返す。通信順と回数を確認し、VM の戻り値は JSON を介してテスト側の値に変換してから日付・勤務時刻・休憩を含む期待値と比較する。

## 6. 未決事項

なし。
