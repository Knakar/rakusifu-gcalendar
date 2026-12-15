# 確定シフトの Google カレンダー同期

## 1. 目的と範囲

GAS の日次トリガーから App() を実行し、統合設定で確定シフトを取得して対象カレンダーに反映する。空の src/googleCalnedar.ts を削除し、同期処理は src/googleCalendar.ts に置く。設定読み込みを通信から分離する。既存の認証、取得期間（東京の当月初日から翌月末まで）、変換、main の戻り値を維持する。日次実行の設定は利用者が行い、同日の再実行も許す。

実サービスへの接続、デプロイ、実物の dist/settings.html の読み書き、ヘルプ店舗名とメモの表示は対象外。テストは架空の値とフェイクだけを使う。

## 2. 公開インターフェース

以下はモジュールごとの型と関数の定義。テストは各パスから名前付きで import する。型は import type を使う。

### src/index.ts

```ts
type Time = { hour: number; minute: number }
type RestTime = { startTime: Time; endTime: Time }
export type WorkSchedule = RestTime & {
  id: number
  position: string | null
  restTimes: RestTime[]
}
export type DailySchedule = { date: string; schedules: WorkSchedule[] }
export declare function main(): DailySchedule[]
```

Time と RestTime は非公開。date は YYYY-MM-DD。ビルド後はグローバル関数 App() をエントリポイントとする。その戻り値には依存しない。

### src/settings.ts

```ts
export type RakushifuSettings = {
  employeeCode: string
  password: string
  enterpriseCode: string
}
export type Reminder = { method: "popup" | "email"; minutes: number }
export type CalendarSettings = {
  calendarId: string
  title: string
  includePositionInTitle: boolean
  color: string | null
  positionColors: Record<string, string>
  reminders: Reminder[] | null
  showManagedLabel: boolean
  managedLabel: string
}
export type Settings = { rakushifu: RakushifuSettings; calendar: CalendarSettings }
export declare function loadSettings(): Settings
```

入力は rakushifu が必須、calendar とその各項目は省略可。戻り値は既定値を補完済みで、色の文字列はすべて正規化した十進 ID。CalendarApp へのアクセスは同期まで不要。

### src/rakushifu.ts と src/googleCalendar.ts

```ts
// src/rakushifu.ts
export declare function getSchedules(settings?: RakushifuSettings, now?: Date): DailySchedule[]
// src/googleCalendar.ts
export declare function syncGoogleCalendar(days: DailySchedule[], settings: CalendarSettings, now: Date): void
```

型は上記モジュールを参照。引数なしの getSchedules() は loadSettings().rakushifu と現在時刻を使う。main は同一の now と読み込んだ設定の各部分を両関数に渡す。now は絶対時刻。テストでは Date.now() を固定できる。

### src/parseSchedules.ts（既存）

```ts
type ApiRestTime = {
  start_hour: number; start_minute: number
  end_hour: number; end_minute: number
}
type ApiSchedule = ApiRestTime & {
  id: number; date: string
  attending_genre_id?: number | null | undefined
  belonging_genre_id?: number | null | undefined
  rest_times: ApiRestTime[] | null
  off?: boolean
  deleted_at?: string | null | undefined
}
export type ApiResponse = { user_submit_terms: { schedules: ApiSchedule[] }[] }
export declare function parseSchedules(data: ApiResponse, genres: ReadonlyMap<number, string>): DailySchedule[]
```

## 3. 外部との境界

- LockService.getScriptLock() は tryLock(1000) が boolean、releaseLock() が void のオブジェクトを返す。
- HtmlService.createHtmlOutputFromFile("settings").getContent() は設定テキストを返す。
- UrlFetchApp.fetch(url, options) は getResponseCode(): number、getAllHeaders(): Record<string, string | string[] | undefined>、getContentText(): string を持つ応答を返す。全件 HTTPS、muteHttpExceptions は true、followRedirects は false。headers には既存の User-Agent、該当する Cookie が入る。下表の Accept は application/json, text/plain, */*、Referer は https://accounts.rakushifu.com/ 。E は enterpriseCode、H は E.enterprise.rakushifu.com。本文は JSON 文字列。

|順|method と宛先（https:// 以下）|追加指定|成功応答例|
|---|---|---|---|
|1|post api.accounts.rakushifu.com/sign_in_with_employee_code/browser|Accept、Referer、contentType は application/json、payload は employee_code、password、enterprise_code に設定値を入れた JSON|201 または 200、ヘッダーは空でも可|
|2|get H/authenticated_users?role=staff&enterprise_code=E（クエリ値は encodeURIComponent）|Referer|302、Location は /home、Set-Cookie は sid=fake; Path=/|
|3|get H/typed/v1/ajax/common/root/company|Accept|200、本文は {"genres":[{"id":1,"name":"受付"}]}|
|4|get H/ajax/staff/v2/schedules/confirmed/me?start_date=S&end_date=D|Accept|200、本文は上記 ApiResponse。空なら {"user_submit_terms":[]}|

S は東京の当月初日、T は東京の今日、D は東京の翌月末日、すべて YYYY-MM-DD。例として now が 2026-12-31T15:00:00Z なら S=T=2027-01-01、D=2027-02-28。

- CalendarApp.getDefaultCalendar() または CalendarApp.getCalendarById(id) はカレンダーか null を返す。カレンダーの getEvents(start: Date, end: Date) は S の東京 00:00 以上、D の翌日の東京 00:00 未満の期間と重なる予定の配列を返す。createEvent(title: string, start: Date, end: Date, { description: string }) は新しい予定を返す。
- 予定は getTag(key: string) で文字列を返す。欠落は空文字または null として扱う。setTime(start: Date, end: Date)、setTitle(text)、setDescription(text)、setColor(CalendarApp.EventColor の値)、removeAllReminders()、resetRemindersToDefault()、addPopupReminder(minutes)、addEmailReminder(minutes)、setTag(key: string, value: string) は予定自身を返す。deleteEvent() は戻り値不要。フェイクはタグと変更履歴を保持し、再実行時に作成済み予定を返す。
- CalendarApp.EventColor は下表の名前をキーとする。フェイクの値は対応する ID 文字列でよい。HEX 変換の基準は Calendar API のイベント背景色。ネットワーク取得は行わない。

|ID|名前|RGB|
|---|---|---|
|1|PALE_BLUE|A4BDFC|
|2|PALE_GREEN|7AE7BF|
|3|MAUVE|DBADFF|
|4|PALE_RED|FF887C|
|5|YELLOW|FBD75B|
|6|ORANGE|FFB878|
|7|CYAN|46D6DB|
|8|GRAY|E1E1E1|
|9|BLUE|5484ED|
|10|GREEN|51B749|
|11|RED|DC2127|

## 4. 振る舞い表

例外は呼び出し元に伝える。文言には依存しない。設定エラーは通信開始前に検出する。

|ID|条件|期待結果|
|---|---|---|
|S01|コメントなし、calendar 省略または空|認証3項目を保持。calendarId は primary、title は「シフト」、includePositionInTitle と showManagedLabel は true、color と reminders は null、positionColors は空オブジェクト、managedLabel は「らくしふから自動登録 (rakusifu-gcalendar)」|
|S02|文字列外の //、複数行の /* ... */、末尾の行コメント|改行または EOF までの行コメント、閉じ記号までのブロックコメントを空白扱いにして JSON 解析|
|S03|文字列中の URL、コメント記号、エスケープされた引用符や連続バックスラッシュ|JSON 本来の文字列を保持し、閉じ引用符の後だけコメント認識を再開|
|S04|閉じていないブロックコメント、壊れた JSON、認証項目欠落、セクションや設定項目の型違い|例外。コメントで分断した数値も連結しない|
|S05|一部だけ設定、明示した false、空配列|指定値を保持し、省略項目のみ補完|
|C01|色名の大小文字混在、文字列 "1" ～ "11"|表の ID に解決。同期時は対応する EventColor を setColor に渡す|
|C02|大小混在の6桁 HEX、先頭 # の有無|RGB 各成分の差の二乗和が最小の色。同距離は小さい ID。例 #dc2128 は RED|
|C03|未知の色名、"0"、"12"、数値、桁不足や非16進文字、未使用の上書き色も含む不正値|例外|
|C04|非 null の position が positionColors の自前のキーと完全一致|上書き色を優先。基本色が null でも適用|
|C05|不一致または position が null|基本色を使用。解決結果が null なら作成・更新とも setColor なし。更新時は既存色を維持|
|R01|reminders が null または省略|新規は通知操作なし。変更更新では resetRemindersToDefault() で既定に戻す|
|R02|reminders が []|通知操作は removeAllReminders() だけ|
|R03|有効な通知配列|全削除を1回行い、配列順に popup は addPopupReminder、email は addEmailReminder。0 分もそのまま渡す|
|R04|未知の method、負数、小数、文字列の minutes、項目欠落、配列要素が null|例外|
|E01|東京の 2026-12-31、22:05 ～ 25:30|開始 2026-12-31T13:05Z、終了 2026-12-31T16:30Z。24:00 も翌日 00:00 とする。shiftDate は元の日付|
|E02|includePositionInTitle が true で position が非 null|タイトルに設定 title とポジションの両方を含める|
|E03|false または position が null|タイトルは title のみ|
|E04|ポジションあり、休憩が複数|タイトル設定に関係なく説明にポジションと全休憩を入力順に表示。例 09:05-09:15、24:00-24:30|
|E05|ポジションなし、休憩なし|説明にポジションや null を表示せず、休憩なしと分かる表示|
|E06|showManagedLabel が true または false|true のみ説明末尾に指定または既定の managedLabel。区切りや改行の詳細は固定しない|
|E07|すべての作成・変更更新、ラベル非表示も含む|setTag で managedBy に rakusifu-gcalendar、shiftId に十進文字列、shiftDate に元の YYYY-MM-DD、fingerprint に空でない安定した文字列を設定|
|D01|managedBy が欠落または別値|他のタグや時間が一致しても変更・削除なし。対応する管理予定がなければ重複を許して作成|
|D02|取得した各シフトに同じ shiftId の管理予定なし|過去分も含め1件ずつ createEvent。色、通知、タグを反映。同日・同時間でも別 ID は別予定|
|D03|管理予定の shiftId と fingerprint が一致|作成、変更、削除すべてなし。同じ入力で再実行しても同じ結果|
|D04|同じ shiftId で fingerprint が異なるか欠落|既存予定に setTime、setTitle、setDescription、色・通知操作と4タグ再設定。再作成しない|
|D05|日付、開始・終了、表示内容、実効色、通知のいずれかだけ変化|fingerprint が変わり D04。日付移動でも同じ ID は削除しない。色や通知の null への変更を含む|
|D06|同じ shiftId の管理予定の先頭1件で、shiftId が空でなく今回の全 ID に含まれず T ≤ shiftDate ≤ D|両端を含め deleteEvent()。正常取得が空でも実施。最後のシフト日で範囲を短縮しない|
|D07|shiftDate が T より前、D より後、欠落|削除しない。前月末の深夜勤務が S に重なってもタグの日付で保護|
|D08|calendarId が省略または primary|デフォルトを使用。それ以外は指定 ID で検索。対象が null なら例外、代替先への書き込みなし|
|D09|managedBy が一致しても shiftId が欠落または空文字|照合対象から除外し、削除範囲内でも更新・削除しない。時間が一致しても D02 の新規作成を妨げない|
|D10|同じ shiftId の管理予定が複数あり、今回もその ID を取得|getEvents の返却順で最初の管理予定だけを D03・D04 で判定。後続の fingerprint が一致しても先頭を優先し、後続は更新・削除しない|
|D11|同じ shiftId の管理予定が複数あり、今回その ID を取得しなかった|先頭だけを D06・D07 で判定。後続は削除範囲内でも残す|
|M01|ロック取得成功|設定を1回読み、取得、同期の順に実行。取得配列を返し、finally で releaseLock を1回実行|
|M02|tryLock が false|例外。設定読み込み、通信、カレンダー操作、未取得ロックの解放なし|
|M03|ロック取得後に設定、通信、同期のいずれかが例外|必ず解放。取得完了前の失敗では CalendarApp を一切呼ばず、空配列扱いで削除しない|
|M04|通信の各段階で成功ステータス以外、認証 Location が空・欠落・ログイン画面、本文解析失敗|取得失敗として M03。ログイン画面は /users/sign_in と /sign-in|
|M05|正常な複数日・複数件の応答|off が true または deleted_at が非 null の行を除外。attending_genre_id 優先、null・省略なら belonging_genre_id。未知は position が null。rest_times が null なら空配列。日別にまとめて同期|
|M06|東京の月替わり、年替わり、うるう年|同一時点から S、T、D を決定。取得クエリと getEvents の範囲が一致し、削除下限だけ T|
|Q01|ソースとビルド成果物|旧誤記ファイルなし。src/ と dist/main.js は URL、URLSearchParams、module、require に依存しない|
|Q02|tests/build.test.mjs で dist/main.js を標準組み込みと上記4サービスだけの VM で評価|App() がコメント付き設定を読み、4通信を完了し、応答内のシフトをタグ付きで作成して解放。日付は実行時の取得範囲内にする|
|Q03|README.md と品質確認|架空値によるコメント付き統合設定例、差分同期・削除範囲、App の時間主導型トリガーを毎日1回に設定する手順を記載。npm run check で型検査、テスト、ビルドが成功|

## 5. 実装方針

設定は文字列内外とエスケープを追って走査し、コメント処理後に JSON.parse する。東京の暦日は基準時刻に9時間加えて UTC で取得し、予定は Date.UTC の「時」の引数に hour − 9 を渡して日付の繰り上がりを任せる。

getEvents の返却順に管理予定を走査し、欠落・空文字の shiftId を除いて各 ID の先頭1件だけを索引に登録する。更新判定と全シフト反映後の削除判定には同じ索引を使う。破損データの自動整理は行わない。

fingerprint は元の日付、開始・終了の絶対時刻、完成したタイトル・説明、実効色 ID、順序付き通知を固定順に JSON 化する。認証情報や実行時刻を含めない。テストでは初回のタグを再利用し、内部表現に依存しない。

## 6. 未決事項

なし
