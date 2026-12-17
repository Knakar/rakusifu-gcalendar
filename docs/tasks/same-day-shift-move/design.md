# 同日中のシフト変更と別日への移動

## 1. 目的と範囲

変更検知とカレンダー同期の両方で、シフトを ID と勤務日の組で識別する。同日中の変更だけを更新とし、別日への移動は旧日の消滅と新日の登録として独立に処理する。勤務日は東京時間で、深夜勤務でも開始時刻の暦日に置き換えない。

取得・表示・設定・ロック・エラー処理は維持する。メールや Webhook の送信、給与予測、過去日の差分検知と削除、実サービス接続、clasp push、dist/settings.html の読み書きは対象外。

## 2. 公開インターフェース

リポジトリ直下からのパスを示す。型の変更は ChangedField のみ。

~~~ts
// src/index.ts （Time と RestTime は構造説明用の非公開型）
type Time = { hour: number; minute: number }
type RestTime = { startTime: Time; endTime: Time }
export type WorkSchedule = RestTime & {
  id: number
  position: string | null
  restTimes: RestTime[]
}
export type DailySchedule = { date: string; schedules: WorkSchedule[] }
export function main(): { days: DailySchedule[]; changes: ShiftChanges }

// src/shiftChanges.ts
export type ShiftSnapshot = WorkSchedule & { date: string }
export type ChangedField = "startTime" | "endTime" | "position" | "restTimes"
export type ShiftChanges = {
  added: ShiftSnapshot[]
  updated: { before: ShiftSnapshot; after: ShiftSnapshot; changedFields: ChangedField[] }[]
  deleted: ShiftSnapshot[]
}
export function detectShiftChanges(
  previous: ShiftSnapshot[], current: ShiftSnapshot[], today: string, endDate: string
): ShiftChanges

// src/settings.ts
export const managedBy = "rakusifu-gcalendar"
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

// src/googleCalendar.ts
export function syncGoogleCalendar(
  days: DailySchedule[], settings: CalendarSettings, now: Date
): ShiftChanges
~~~

## 3. 外部との境界

detectShiftChanges は外部呼び出しなし。syncGoogleCalendar は CalendarApp のみを使う。日付文字列は YYYY-MM-DD。東京時間の当月初日を startDate、実行日を today、翌月末日を endDate とする。

### カレンダーのフェイク

- calendarId が "primary" なら CalendarApp.getDefaultCalendar()、それ以外なら CalendarApp.getCalendarById(calendarId)。戻り値はカレンダーまたは null。
- calendar.getEvents(start: Date, end: Date) は予定の配列を返す。引数は startDate の 0 時と endDate の 48 時。例えば now が 2026-03-31T15:00:00Z なら東京の 4 月 1 日で、検索は 4 月 1 日 0 時から 6 月 2 日 0 時まで。
- calendar.createEvent(title: string, start: Date, end: Date, { description: string }) は新しい予定を返す。開始・終了は勤務日 0 時から各時分を加算した Date。
- 予定は getTag(key: string) で文字列を返す（欠落時は空文字で可）。setTag(key: string, value: string) で設定した値は次の読み取りに反映する。setTime(start, end)、setTitle(title)、setDescription(description)、setColor(color)、removeAllReminders()、addPopupReminder(minutes)、addEmailReminder(minutes)、resetRemindersToDefault()、deleteEvent() の呼び出しを予定ごとに記録する。書き込みの戻り値は使わない。
- 旧 4 タグは managedBy（上記定数）、shiftId（数値の文字列表現）、shiftDate（勤務日）、fingerprint。5 個目の shiftSnapshot は ShiftSnapshot の JSON 文字列。fingerprint は配列 [勤務日, 開始のエポックミリ秒, 終了のエポックミリ秒, タイトル, 説明, 色IDまたはnull, 通知の各 [method, minutes] の配列またはnull] を JSON.stringify した文字列。
- タイトルは設定の title。includePositionInTitle が真で position が非 null なら末尾に半角空白と丸括弧で囲んだポジションを付ける。説明は、position が非 null なら先頭に「ポジション: 値」、次に「休憩: 12:00-12:30, 15:00-15:10」形式または「休憩なし」、showManagedLabel が真なら最後に managedLabel を並べ、改行で連結する。
- 色は positionColors の該当値を優先し、なければ color。null なら設定しない。文字列の 1〜11 は順に CalendarApp.EventColor の PALE_BLUE, PALE_GREEN, MAUVE, PALE_RED, YELLOW, ORANGE, CYAN, GRAY, BLUE, GREEN, RED。通知配列は全解除後に各方式の分数を設定し、空配列は解除のみ。null は更新時だけ既定に戻す。

### main の回帰確認用

LockService.getScriptLock() は tryLock(1000) が真偽値を返し releaseLock() できるオブジェクトを返す。Date.now() を固定する。HtmlService.createHtmlOutputFromFile("settings").getContent() は rakushifu（employeeCode、password、enterpriseCode はすべて架空の文字列）と calendar（上記設定）を持つ JSON 文字列を返す。

UrlFetchApp.fetch(url, options) は次の順。HTTPS で初回は api.accounts.rakushifu.com、以降は「企業コード.enterprise.rakushifu.com」。options は method が小文字、muteHttpExceptions が true、followRedirects が false、headers 付き。応答は getResponseCode() で数値、最初の 2 回は getAllHeaders() でヘッダー辞書、後半は getContentText() で JSON 文字列を返す。

|呼び出し|成功応答例|
|---|---|
|POST /sign_in_with_employee_code/browser、application/json の payload に employee_code, password, enterprise_code|200 または 201、空の辞書|
|GET /authenticated_users?role=staff&enterprise_code=企業コード（URL エンコード）|302、{Location: "/home"}|
|GET /typed/v1/ajax/common/root/company|200、{"genres":[]}|
|GET /ajax/staff/v2/schedules/confirmed/me?start_date=当月初日&end_date=翌月末日|200、{"user_submit_terms":[{"schedules":[]}]}|

勤務を含める場合は schedules に数値の id、文字列の date、数値の start_hour、start_minute、end_hour、end_minute、rest_times（同じ時分 4 項目の配列または null）を持つオブジェクトを入れる。ジャンル省略時は position が null。off が true または deleted_at が非 null の勤務は除外する。

## 4. 振る舞い表

以下の「期間内」は today ≤ 勤務日 ≤ endDate。差分なしは 3 配列すべて空。記載のない差分配列も空とする。追加は今回値、削除は前回値を丸ごと返す。移動例は同一 ID で旧日だけに予定があり、今回値は新日だけにある場合。予定操作は同期関数で検証し、差分は両関数で検証する。

|ID|条件|期待結果|
|---|---|---|
|D01|前回も今回も空|差分なし。予定操作なし|
|D02|期間内に今回だけの組|added 1 件。新規作成して 5 タグを保存|
|D03|期間内に前回だけの組|deleted 1 件。旧予定を削除|
|D04|同じ組で各値が等しく、表示も同じ。タグも最新|別オブジェクトでも差分なし。書き込みなし|
|D05|期間内の同じ組で開始・終了の時または分、position（null との変化を含む）、休憩が変化|updated 1 件に before と after。changedFields は型宣言順に変化した項目だけ各 1 回。既存予定を更新し作成・削除しない|
|D06|休憩の増減、順序、各開始・終了時分だけが変化|changedFields は restTimes のみ|
|D07|同日で ID が変わる|旧を deleted、新を added。旧予定削除と新規作成|
|D08|同じ組の内容変更が昨日以前または endDate より後|差分なし。当月の過去勤務は既存予定を更新する|
|M01|today から endDate へ移動（例 4/1 → 5/31）、または逆方向|deleted と added 各 1 件。時刻等も変わっていても updated は空。旧予定に setTime せず削除し、新日で createEvent|
|M02|過去から期間内へ移動|added のみ。旧予定を残し新規作成|
|M03|期間内から当月の過去へ移動|deleted のみ。旧予定を削除し過去の新日にも新規作成|
|M04|当月の過去日同士で移動|差分なし。旧予定を残し新規作成|
|M05|endDate 翌日から期間内へ移動|added のみ。検索に入った期間外の旧予定は保護|
|M06|期間内から endDate 翌日へ移動|deleted のみ。通常の取得結果には新日が含まれず旧予定を削除|
|M07|前後とも期間外、または期間外だけの追加・消滅|差分なし。期間外の予定は削除しない|
|C01|同一 ID の複数勤務日が前回・今回にあり順序が逆|日ごとに照合。変化した日のみ更新。別日の予定は重複扱いしない|
|C02|旧日と新日の予定が既にあり、今回に新日だけ残る（両日とも期間内）|旧日だけ削除し deleted 1 件。新日は既存予定と比較し必要なら更新。再作成なし|
|C03|期間内の同じ組に複数予定があり今回も残る|getEvents 順の先頭を比較・更新に使い、後続は全削除。整理分の deleted は空。後続だけが今回値と一致しても代表は先頭|
|C04|期間内の同じ組の複数予定が今回すべて消滅|全件削除。deleted は先頭の 1 件だけ|
|C05|過去または endDate 後に同じ組の重複あり|重複も削除しない。期間内の同一 ID の代表選択に影響しない|
|C06|managedBy が欠落または不一致|比較・変更・削除しない。同じ組の確定勤務は別途作成|
|C07|shiftId が空、非有限数、数値化後に文字列が変わる値（例 01）、または shiftDate が欠落、形式不正、実在しない日|管理対象から除外。削除も再利用もしない|
|C08|旧 4 タグのみ|fingerprint の勤務日・時刻・説明から 24 時以降や複数休憩も復元し通常どおり比較。残す代表には表示不変でも shiftSnapshot を補完|
|C09|代表の shiftSnapshot が壊れた JSON または ID・日付不一致、あるいは旧タグから復元不能|前回値なし。期間内で今回値があれば added とし同じ組の予定に正しいタグを保存。消滅時は有効な識別タグで削除し deleted は空|
|C10|タイトル、ラベル、色、通知など設定だけが変わり fingerprint が変化|既存予定の日時・タイトル・説明・設定・タグを反映。差分なし|
|C11|fingerprint が同じで保存済みの勤務内容だけ古い|勤務内容の差分を返し shiftSnapshot だけ補正|
|C12|endDate の 24:30〜27:00 勤務を再同期|48 時までの検索で既存予定を取得。勤務日タグで照合し重複作成なし。消滅すれば削除対象|
|E01|カレンダー取得結果が null|「対象のカレンダーが見つかりません」で例外|
|E02|検索、タグ読み取り、作成、更新でサービス例外|例外を伝播。後続の削除処理に進まない。書き込み済み操作の巻き戻しはしない|
|E03|main でロック取得失敗|「同期ロックを取得できません」で例外。設定取得・通信・同期・解放なし|
|E04|ロック取得後に設定読込、認証、勤務取得または解析に失敗|同期せず例外を伝播。空の勤務として削除しない。ロック解放|
|E05|ロック取得後に同期成功または同期中の例外|成功時は days と changes を返し、失敗時は例外を伝播。いずれもロック解放|
|Q01|README.md の更新|同日のみ更新、ChangedField の 4 項目、別日の削除・追加と予定操作、期間境界、組単位の照合・代表・重複整理を明記|
|Q02|実装後の品質確認|GAS V8 互換を維持し、ハーネスの npm run check で型検査・テスト・ビルドがすべて成功|

## 5. 実装方針

ID と勤務日の組を同じ規則で文字列化し、前回値の照合、予定のグループ化、代表の参照、今回残す組の判定に使う。別日の移動を推測する処理は不要。書き込み前に各組の先頭から前回値を復元し、作成・更新が完了してから削除する。既存のタグ形式と保存先を維持する。

## 6. 未決事項

なし。
