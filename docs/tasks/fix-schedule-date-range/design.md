# 確定シフトの取得期間をローカル日付で指定する

## 1. 目的と範囲

`src/rakushifu.ts` の `getSchedules()` が送る `start_date` を実行環境の当月1日、`end_date` を翌月末日にする。両方とも時刻を含まない `YYYY-MM-DD` 形式とする。現状はローカルの午前0時を UTC に変換するため、東京では両端が前日になる。

変更はこの2値の計算に限る。設定、認証、URL、クエリ、リクエスト形式、Cookie 処理、応答の変換、エラー処理は維持する。Google カレンダーへの登録、`esbuild.js`、ハーネスは対象外。

## 2. 公開インターフェース

`tests/` 直下では、関数は `../src/rakushifu` から、型は `../src/index` から名前付きで読み込む。型には `import type` を使う。公開項目の追加や変更はない。

| モジュール | 既存の宣言 |
|---|---|
| `src/rakushifu.ts` | `export function getSchedules(): DailySchedule[]` |
| `src/index.ts` | `export type DailySchedule = { date: string, schedules: WorkSchedule[] }` |
| `src/index.ts` | `export type WorkSchedule = { startTime: Time, endTime: Time, restTimes: RestTime[] }` |

非公開の `Time` は `{ hour: number, minute: number }`、`RestTime` は `{ startTime: Time, endTime: Time }`。関数は同期的に配列を返すか、例外を送出する。

## 3. 外部との境界

`npm test` は `TZ=Asia/Tokyo` で Vitest を実行する。日時を振る舞い表の日本時間に固定し、以下の GAS グローバルを偽物に置き換える。各テスト後に時計とグローバルを復元する。実通信や CalendarApp の呼び出しは不要。

1. `HtmlService.createHtmlOutputFromFile("settings").getContent()` は例として JSON 文字列 `{"rakushifu":{"employeeCode":"dummy-e","password":"dummy-p","enterpriseCode":"dummy-org"}}` を返すものとする。
2. `UrlFetchApp.fetch(url, options)` を以下の順に呼ぶ。表は上記の架空設定に対応する。両方とも `options.headers` を持ち、日付は第2回の `options.payload` で検証する。

| 順序 | url | options.method | options.payload |
|---|---|---|---|
| 1 | `https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser` | `"post"` | `{ employee_code: "dummy-e", password: "dummy-p", enterprise_code: "dummy-org" }` |
| 2 | `https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me` | `"get"` | `{ start_date: string, end_date: string }` |

両方の headers に `User-Agent` が入る。値は `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3`。`getSchedules()` ごとに新しいセッションを作り、2回の通信で共有する。各 URL に適用できる Cookie があれば `Cookie` も付く。

両応答とも非200時を含めて `getAllHeaders()` が先に呼ばれる。戻り値は `Record<string, string | string[] | undefined>` で、テストでは `{}` でよい。`getResponseCode()` は数値を返す。第2回が200のときだけ `getContentText()` で次の構造の JSON 文字列を読む。以下は応答の説明用で、インポートは不要。

- ルートは `{ user_submit_terms: { schedules: ApiSchedule[] }[] }`。
- `ApiSchedule` は `{ date: string, start_hour: number, start_minute: number, end_hour: number, end_minute: number, rest_times: ApiRestTime[] | null }`。
- `ApiRestTime` は `ApiSchedule` と同じ開始・終了の数値4項目だけを持つ。

## 4. 振る舞い表

日付の各行では両応答を200にし、取得の本文には `{"user_submit_terms":[]}` を使える。期待値は文字列の完全一致で確認する。

| ID | 実行日時（日本時間）と条件 | start_date | end_date |
|---|---|---|---|
| D1 | 2026-05-15 12:00 通常月、翌月は30日まで | `2026-05-01` | `2026-06-30` |
| D2 | 2026-12-31 23:59 翌月が翌年 | `2026-12-01` | `2027-01-31` |
| D3 | 2026-01-01 00:00 UTC では前年、平年の2月 | `2026-01-01` | `2026-02-28` |
| D4 | 2028-01-31 12:00 うるう年の2月 | `2028-01-01` | `2028-02-29` |

| ID | 条件 | 期待結果 |
|---|---|---|
| R1 | 設定を読み込み、サインインが200 | 第3節の設定値でサインインし、続いて確定シフトを取得する。各1回、計2回 |
| R2 | サインインが非200（例 401） | `Error("サインイン失敗")` を送出し、2回目を呼ばない |
| R3 | サインインが200、取得が非200（例 500） | `Error("スケジュール取得失敗")` を送出し、本文を解析しない |
| R4 | 取得が200で期間が空、または全期間の schedules が空 | `[]` を返す |
| R5 | 取得が200で、第1期間に日付B・A、第2期間に再びBが登場（Aが早い日付） | date は元の文字列のまま、初出順にB、Aの2要素を返す。Bの schedules は入力順に2件、Aは1件 |
| R6 | 勤務が9時05分から17時30分 | `startTime` は `{ hour: 9, minute: 5 }`、`endTime` は `{ hour: 17, minute: 30 }` |
| R7 | rest_times に複数の休憩がある | 各休憩の start_hour、start_minute を startTime の hour、minute に、end_hour、end_minute を endTime の hour、minute に移し、入力順で restTimes に格納する |
| R8 | rest_times が null または空配列 | その勤務を残し、restTimes を `[]` にする |
| V1 | 実装後にハーネスが `npm run check` を実行 | 型検査、テスト、ビルドがすべて成功する |

## 5. 実装方針

サインイン成功後に現在日時を一度だけ取得し、ローカルの年と月を両端で共有する。月は0始まりで、当月の1日と2か月後の0日を Date で作れば、年越しと2月末も処理できる。両端ともローカルの年月日を取り出し、月に1を加え、月と日を2桁にゼロ埋めする。UTC 変換や固定の時差補正は使わない。

## 6. 未決事項

なし。
