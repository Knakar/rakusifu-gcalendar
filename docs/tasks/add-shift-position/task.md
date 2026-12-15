# シフト固有 ID とポジション名の取得対応

## 目的

後続の Google カレンダー同期でシフト単位の差分更新・削除およびポジション名（例: RS、フロア、キッチン）の表示を行えるようにするため、らくしふの企業マスタ API からジャンル（ポジション）一覧を取得し、`WorkSchedule` にシフト固有の `id` とポジション名 `position` を含めて返すようにする。

## 受け入れ条件

- 企業マスタ（ポジション一覧）の取得
  - ステップ2（企業セッション確立）の成功後、同一のセッション Cookie を使って `GET https://<enterpriseCode>.enterprise.rakushifu.com/typed/v1/ajax/common/root/company` を `Accept: "application/json, text/plain, */*"`・`User-Agent`、`muteHttpExceptions: true`、`followRedirects: false` で呼び出し、`genres: { id: number, name: string }[]` から `genreId -> name` の対応を取得すること。
  - 応答コードが `200` でない場合は本文を解析せず `Error("企業情報取得失敗")` を送出すること。
- シフト ID とポジション名の変換（`src/parseSchedules.ts`）
  - `WorkSchedule` に `id: number` と `position: string | null` を追加すること。
  - 各シフトの `id` を `WorkSchedule.id` に設定すること。
  - ポジション ID は `attending_genre_id` を優先し、それが `null` または `undefined` のときは `belonging_genre_id` を参照すること。取得した `genres` マップに該当 ID があり名前が空文字でなければその名前を `position` に設定し、該当しない・ID がない・名前が空文字のときは `position` を `null` にすること。
  - 既存の変換仕様（`off: true` / `deleted_at` ありの除外、初出順・入力順の維持、24時超え時刻、複数・空・`null` の休憩時間）を維持すること。
- GAS V8 互換性と品質ゲート
  - `src/` および `dist/main.js` が引き続き `URL`・`URLSearchParams`・`module`・`require` に依存せず、GAS 相当の VM で `App()` が `id` と `position` を含む `DailySchedule[]` を返せること。
  - `npm run check`（型検査、テスト、ビルド）がすべて通ること。

## 対象外

- `config.html` の読み込み処理。
- Google カレンダーへの登録・更新・削除処理。
- 実際のらくしふへの接続テストや `clasp push`。
