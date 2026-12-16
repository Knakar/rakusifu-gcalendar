# 確定シフトの変更検知

## 1. 目的と範囲

前回同期した勤務内容と今回の確定一覧を ID で照合し、同期後に追加・変更・削除を後続処理へ返す。予定の表示設定と勤務内容は別々に比較する。東京時間の当月初日（startDate）から翌月末日（endDate）まで取得し、当月の過去分も従来どおり作成・更新する。対象期間は今日（today）から endDate までで、両端を含む。追加は今回、削除は前回、変更は前回または今回の勤務日が対象期間内なら報告する。予定の削除は対象期間内に限る。基準日は勤務日で、実際に予定が始まる暦日と異なることがある。

認証、設定形式、重複時間帯の許容、ロック、App の起動方法は維持する。通知送信、給与計算、追加ストレージ・権限、実サービス接続、デプロイ、dist/settings.html の読み書きは対象外。

## 2. 公開インターフェース

以下は各ファイルから名前付きで import する型と関数のシグネチャ。Time と RestTime は型の説明用で非公開。別ファイルで定義した型は定義元から参照する。

~~~ts
// src/index.ts
type Time = { hour: number; minute: number }
type RestTime = { startTime: Time; endTime: Time }
export type WorkSchedule = RestTime & {
  id: number; position: string | null; restTimes: RestTime[]
}
export type DailySchedule = { date: string; schedules: WorkSchedule[] }
export function main(): { days: DailySchedule[]; changes: ShiftChanges }

// src/shiftChanges.ts（新規）
export type ShiftSnapshot = WorkSchedule & { date: string }
export type ChangedField = "date" | "startTime" | "endTime" | "position" | "restTimes"
export type ShiftChanges = {
  added: ShiftSnapshot[]
  updated: { before: ShiftSnapshot; after: ShiftSnapshot; changedFields: ChangedField[] }[]
  deleted: ShiftSnapshot[]
}
export function detectShiftChanges(previous: ShiftSnapshot[], current: ShiftSnapshot[],
  today: string, endDate: string): ShiftChanges

// src/googleCalendar.ts
export function syncGoogleCalendar(days: DailySchedule[], settings: CalendarSettings,
  now: Date): ShiftChanges

// src/settings.ts
export type Reminder = { method: "popup" | "email"; minutes: number }
export type CalendarSettings = {
  calendarId: string; title: string; includePositionInTitle: boolean
  color: string | null; positionColors: Record<string, string>
  reminders: Reminder[] | null; showManagedLabel: boolean; managedLabel: string
}
export const managedBy = "rakusifu-gcalendar"

// src/tokyoDate.ts（既存）
export function getTokyoRange(now: Date): { today: string; startDate: string; endDate: string }
export function tokyoDateTime(date: string, hour?: number, minute?: number): Date
~~~

純粋関数の入力は各側で ID ごとに一件。current は days の各勤務に親の date を付けたもの。日付は YYYY-MM-DD、時刻は勤務日起点で 24 以上の hour も保持する。各差分配列は ID で検証し、列挙順は問わない。changedFields は上の型の記載順とする。

## 3. 外部との境界

すべて偽物を使う。main は LockService.getScriptLock() の tryLock(1000) が true なら Date.now() から共通の基準時を作り、設定、取得、同期の順に実行する。取得したロックは finally で releaseLock() する。

HtmlService.createHtmlOutputFromFile("settings").getContent() は JSON 文字列を返す。rakushifu に employeeCode、password、enterpriseCode のダミー文字列を指定する。calendar は CalendarSettings の部分指定。省略時は primary、タイトル「シフト」、ポジション付記あり、色 null、個別色なし、通知 null、ラベル「らくしふから自動登録 (rakusifu-gcalendar)」の表示あり。

UrlFetchApp.fetch(url, options) は HTTPS で次の順。全件 muteHttpExceptions が true、followRedirects が false。headers に User-Agent と適用可能な保存済み Cookie を渡す。最初の二件は Referer が https://accounts.rakushifu.com/、二件目以外は Accept が application/json。応答は getResponseCode() が数値、getAllHeaders() がヘッダー名から文字列または文字列配列への辞書（Set-Cookie 省略可）、getContentText() が JSON 文字列。E は enterpriseCode、クエリでは URL エンコードする。

|順|method と URL|成功応答|
|---|---|---|
|1|post https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser 、contentType は application/json、payload は employee_code、password、enterprise_code の JSON 文字列|200 または 201、ヘッダーは空でも可|
|2|get https://E.enterprise.rakushifu.com/authenticated_users?role=staff&enterprise_code=E|302、Location に /home 等のログイン画面以外のパス|
|3|同じ企業ホストへ get /typed/v1/ajax/common/root/company|200、{ genres: [{ id: 数値, name: 文字列 }] }|
|4|同じ企業ホストへ get /ajax/staff/v2/schedules/confirmed/me?start_date=当月初日&end_date=翌月末日|200、{ user_submit_terms: [{ schedules: 勤務配列 }] }|

勤務は数値 id、文字列 date、数値 start_hour、start_minute、end_hour、end_minute、rest_times（同じ時刻四項目の配列または null）。任意で attending_genre_id、belonging_genre_id（数値または null）、off（真偽値）、deleted_at（文字列または null）。前者のジャンル ID を優先し、未指定・null なら後者を使う。名前がなければ position は null。休憩 null は空配列。

CalendarApp.getDefaultCalendar()（primary）または getCalendarById(calendarId) はカレンダーまたは null を返す。getEvents(開始 Date, 終了 Date) は東京の startDate 0 時からendDate の 48 時（翌々日 0 時）までを検索し、半開区間と重なる予定配列を返す。勤務開始は勤務日の 48 時未満を想定する。偽物も実時刻で絞り込む。createEvent(title, start, end, { description }) は保存した予定を返す。start、end は勤務日から東京時間で計算した Date。

予定の getTag(key) は文字列、欠落時は空または null。setTag(key, value) は文字列を保存する。キーは managedBy、shiftId（数値の文字列表現）、shiftDate、fingerprint、shiftSnapshot（ShiftSnapshot の JSON）。setTime(start, end)、setTitle(title)、setDescription(description)、setColor(color)、removeAllReminders()、addPopupReminder(minutes)、addEmailReminder(minutes)、resetRemindersToDefault() は予定に反映し、deleteEvent() は予定を除く。変更メソッドの戻り値に依存しない。

タイトルは設定値に、付記有効かつ position が非 null なら「 (ポジション名)」を付ける。説明は非 null 時の「ポジション: 名前」、必須の「休憩: 12:00-12:30, 15:00-15:10」または「休憩なし」、表示有効時の managedLabel を改行で連結する。色は positionColors の該当値を優先し、次に color を使う。null なら setColor を呼ばない。正規化済み ID 文字列 1〜11 の順に CalendarApp.EventColor の PALE_BLUE、PALE_GREEN、MAUVE、PALE_RED、YELLOW、ORANGE、CYAN、GRAY、BLUE、GREEN、RED を渡す。通知配列は全解除後に各 method の分数を設定し、空なら解除のみ。null は更新時に既定へ戻し、新規なら既定のまま。

旧バージョンを含む fingerprint は [date, start.getTime(), end.getTime(), title, description, color, 通知] の JSON 文字列。通知は [method, minutes] の配列または null。旧予定の偽物は shiftSnapshot を省き、この形式と残り三タグを設定する。

## 4. 振る舞い表

|ID|条件|期待結果|
|---|---|---|
|D01|前回も今回も空|added、updated、deleted はすべて空配列|
|D02|範囲内の新 ID|予定を作り五タグを保存。added に今回の全項目を一件|
|D03|同じ ID で勤務日だけ移動（範囲内）|既存予定の日時とタグを更新。updated に旧値と新値、changedFields は date のみ|
|D04|開始の分だけ変化|同じ予定を更新し startTime のみ記録|
|D05|終了の時だけ変化|同じ予定を更新し endTime のみ記録|
|D06|position 変更、null との遷移を含む|付記無効でも position を記録し説明・該当色を再計算|
|D07|休憩の追加、消滅、二件目の開始・終了の変更|説明を更新し restTimes を一度だけ記録|
|D08|複数項目が同時に変化|一件の updated に完全な before と after、変化した全項目のみ。追加・削除なし|
|D09|値が同じ別オブジェクトで再同期|差分なし。移行済みで表示も同じなら書き込みなし|
|D10|タイトル、付記、色、個別色、通知、ラベルだけを変えて表示設定が変化|従来の表示・通知と fingerprint を更新し、全差分は空|
|D11|旧 ID が成功応答にない。空一覧も含む|対象予定を削除し deleted に削除前の全項目を一件|
|D12|off が true|days から除外し D11 と同じ|
|D13|deleted_at が非 null（空文字を含む）|days から除外し D11 と同じ。null かつ off が false なら残す|
|D14|同日同時刻で ID が交代|旧予定を削除、新予定を作成。deleted と added が各一件、updated は空|
|D15|today または endDate 当日|追加・更新・削除すべて対象。当日の終了済み勤務も含む|
|D16|当月の昨日以前で追加・消滅、または変更前後とも過去|追加・更新は同期するが差分なし。消滅しても削除しない|
|D17|今回同じ ID がなく、前月末からの持ち越し、または endDate 翌日分が検索に混入|shiftDate で保護し削除・差分なし|
|D18|東京の月替わり直前と直後（UTC 14時59分と15時）、年越しも含む|同じ now から東京の当月初日・今日・翌月末日を算出|
|D19|endDate の 22:00〜26:00 または 24:30〜27:00|翌日分も検索でき、再同期で増えず、消滅時に削除。差分の勤務日と拡張時刻は維持|
|D20|同一 ID の範囲内予定が複数で時間変更|一件を更新し余分を削除。updated は一件、整理分の deleted なし|
|D21|重複 ID が消滅し過去にも同 ID がある|範囲内の全件を削除、deleted は一件。過去分は検索順にかかわらず残す|
|D22|managedBy が異なるか欠落し ID や時間が一致|一切変更せず比較から除外。必要な管理予定を別途作成|
|D23|異なる確定 ID の時間が重なる|各予定を独立して同期|
|D24|旧四タグのみで勤務は不変|fingerprint 一致時も snapshot を補完。表示設定のみの変更でも差分なし|
|D25|旧四タグのみで変更または消滅|旧説明と日時から休憩・ポジション・24 時以降も復元し before または deleted に保持。残す予定は移行|
|D26|純粋関数を GAS なしで呼ぶ|入力を変更せず同じ値から同じ差分を返す|
|D27|main 成功|全確定分を日別の days に、同期結果を changes に返す。両方とも JSON 往復で値と型を保持し Date・関数・undefined を含まない|
|D28|tryLock が false|例外。設定取得・通信・カレンダー操作・解放なし|
|D29|設定不正、認証失敗、企業・勤務取得失敗、JSON 解析失敗|例外を伝播しロック解放。CalendarApp に触れず、空一覧として扱わない|
|D30|指定カレンダーなし、または同期 API が例外|例外を伝播し main はロック解放。成功結果を返さない|
|D31|tests/build.test.mjs で dist/main.js を GAS 相当の VM で評価|標準組み込み以外は上記四サービスのみで App() が完走し予定とタグを保存。再実行も重複なし|
|D32|統合確認|README.md に期間・差分形式・移行・深夜勤務・重複処理を反映し、npm run check の型検査・テスト・ビルドが成功|
|D33|同一 ID が過去から対象期間内へ移動|既存予定を移動し updated 一件。before は過去、after は期間内。changedFields に date を含み、追加・削除なし|
|D34|同一 ID が対象期間内から過去へ移動|既存予定を移動し updated 一件。before は期間内、after は過去。changedFields に date を含み、追加・削除なし|
|D35|同一 ID で履歴が異なり、過去、期間内 A、期間内 B の順に返る|変更時の before と消滅時の deleted はいずれも A の内容。今回が A と同じなら差分なし。余分な B は削除し過去分は残す|
|D36|同一 ID の履歴がすべて期間外で、今回が期間内|返却順の先頭を before として D33 と同様に変更を一件報告。他の期間外予定は削除しない|
|D37|異なる休憩二区間の順序だけが逆転|説明とタグを更新。updated 一件の changedFields は restTimes のみ。before と after はそれぞれの入力順を保持|
|D38|endDate の 47:59 開始と翌々日 0 時開始の予定|検索終端は endDate の 48 時ちょうど。前者は検索に含み、後者は含まない|

## 5. 実装方針

書き込み前に管理予定を ID ごとに全件まとめ、getEvents の返却順で shiftDate が対象期間内の先頭一件を代表とし、該当なしなら全体の先頭一件を使う。代表から前回値を確保し、期間で絞る前に今回と ID で照合する。削除可否は各予定の shiftDate で個別に判定する。ID や勤務日を確認できない予定は削除しない。重複整理と勤務消滅を区別する。

旧バージョンでは shiftDate の東京 0 時から各ミリ秒値までの経過分を時・分に分解する。説明の先頭にある勤務情報だけを読み、ラベルは比較しない。前回値を確保してから純粋関数で比較し、表示用 fingerprint と独立して扱う。時刻は時・分、休憩は配列長と入力順の各区間の値で比較する。同期成功後に差分を返す。

## 6. 未決事項

なし。
