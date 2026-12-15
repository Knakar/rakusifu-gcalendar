# らくしふ確定シフト取得の本実装（実通信仕様対応・GAS V8 互換）

## 目的

実ブラウザ（`agent-browser`）の通信調査で確認したらくしふの認証・確定シフト取得フローに合わせて `getSchedules()` と `main()` を実装し、Google Apps Script V8 環境で実際に確定シフトを取得できるようにする。あわせて、通信処理とレスポンス変換処理を別モジュールに分離し、GAS V8 に存在しない `URL` グローバルへ依存する `tough-cookie` を使わずに Cookie を管理する。

## 受け入れ条件

- ステップ1（サインイン）
  - `HtmlService.createHtmlOutputFromFile("settings").getContent()` から `rakushifu` 設定（`employeeCode`、`password`、`enterpriseCode`）を読み込むこと。
  - `POST https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser` へ `contentType: "application/json"`、JSON 文字列ボディ（`employee_code`、`password`、`enterprise_code`）、ヘッダー `Accept: "application/json, text/plain, */*"`・`Referer: "https://accounts.rakushifu.com/"`・`User-Agent`、オプション `muteHttpExceptions: true`・`followRedirects: false` で送信すること。
  - 応答コードが `201` または `200` なら成功とし、それ以外は `Error("サインイン失敗")` を送出して以降の通信を行わないこと。
  - 応答の `Set-Cookie`（配列・単一文字列およびヘッダー名の大文字小文字違いに対応）から Cookie を保存し、`Domain`（例: `.rakushifu.com`）と `Path`（例: `/`）属性を保持して後続の `<enterpriseCode>.enterprise.rakushifu.com` 向けリクエストに `Cookie` ヘッダーとして送信すること。また Cookie の値はデコード等で改変せずそのまま保持すること。
- ステップ2（企業セッション確立）
  - サインイン成功後、`GET https://<enterpriseCode>.enterprise.rakushifu.com/authenticated_users?role=staff&enterprise_code=<URLエンコード済みenterpriseCode>` を、`Cookie` ヘッダー（ステップ1で得た `.rakushifu.com` の Cookie を含む）・`Referer: "https://accounts.rakushifu.com/"`・`User-Agent`、`muteHttpExceptions: true`、`followRedirects: false` で送信すること。
  - 応答コードが `302` かつ `Location` ヘッダーが存在し空でなく、サインイン画面（`/users/sign_in` や `/sign-in`）を指していない場合（例: `/staff`）を成功とし、応答の `Set-Cookie`（`_Rakushifu_session` 等）をセッションへ保存すること。応答コードが `302` 以外の場合、または `Location` が欠落・空の場合やサインイン画面を指す場合は `Error("サインイン失敗")` を送出し、ステップ3の通信を行わないこと。
- ステップ3（確定シフト取得）
  - ステップ2成功後に実行環境のローカル日付（`Asia/Tokyo` 基準の `YYYY-MM-DD`）で当月1日（`start_date`）と翌月末日（`end_date`）を算出し、`GET https://<enterpriseCode>.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` へ送信すること（`payload` ではなく URL クエリパラメータで渡すこと）。年越し・平年2月・うるう年2月を含めて正しく計算し、1桁月日はゼロ埋めすること。
  - ヘッダーに `Cookie`（`.rakushifu.com` と企業ホストの Cookie の両方を含む）・`Accept: "application/json, text/plain, */*"`・`User-Agent` を付け、`muteHttpExceptions: true`・`followRedirects: false` で送信すること。
  - 応答コードが `200` でない場合（`302` や `500` を含む）は、本文を解析せず `Error("スケジュール取得失敗")` を送出すること。
- レスポンス変換とモジュール分離
  - 通信（取得）モジュールとレスポンス変換（パース）モジュールを別ファイルに分けること。
  - `user_submit_terms[*].schedules[*]` を `DailySchedule[]` へ変換し、複数日程の初出順・同日複数シフトの入力順・複数休憩や空／`null` の `rest_times`・24時を超える時刻（例: `end_hour: 25`）を正しく保持すること。
  - `off === true` または `deleted_at` が `null`・`undefined` 以外の要素は除外し、有効な勤務が残らない日付は出力に含めないこと。
- エントリポイントと GAS V8 互換性
  - `src/index.ts` の `main()` が `getSchedules()` の結果（`DailySchedule[]`）を返すこと。
  - `src/` は `tough-cookie` を使用せず、`URL` や `URLSearchParams` など GAS V8 に存在しない Web/Node グローバルに依存しないこと。
  - `npm run build` の出力 `dist/main.js` が、`URL`・`module`・`require` を持たない GAS 相当のグローバル空間（`HtmlService` と `UrlFetchApp` のみ定義）で `App()` を実行し、`DailySchedule[]` を返せること。
- 品質ゲート
  - `npm run check`（型検査、テスト、ビルド）がすべて通ること。

## 対象外

- Google カレンダーへの登録処理。
- 実際のらくしふへの接続テストや `clasp push`。
- `package.json` からの未使用パッケージ削除（実装後に別コミットで行う）。
