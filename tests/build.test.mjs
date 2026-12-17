import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import vm from "node:vm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const root = resolve(import.meta.dirname, "..")
const srcDir = resolve(root, "src")
const outFile = resolve(root, "dist/main.js")
const settingsOutFile = resolve(root, "dist/settings.html")
const settingsExampleFile = resolve(root, "settings.example.html")

const EVENT_COLOR = {
  PALE_BLUE: "1",
  PALE_GREEN: "2",
  MAUVE: "3",
  PALE_RED: "4",
  YELLOW: "5",
  ORANGE: "6",
  CYAN: "7",
  GRAY: "8",
  BLUE: "9",
  GREEN: "10",
  RED: "11",
}

describe("dist/main.js bundle", () => {
  let existed = false
  let settingsExisted = false
  let previous
  let builtCode = ""

  beforeAll(() => {
    existed = existsSync(outFile)
    settingsExisted = existsSync(settingsOutFile)
    previous = existed ? readFileSync(outFile) : undefined
    const result = spawnSync(process.execPath, ["esbuild.js"], {
      cwd: root,
      encoding: "utf8",
    })
    expect(result.status, result.stderr).toBe(0)
    builtCode = readFileSync(outFile, "utf8")
  })

  afterAll(() => {
    if (existed && previous !== undefined) {
      writeFileSync(outFile, previous)
    } else {
      rmSync(outFile, { force: true })
    }
    if (!settingsExisted) {
      rmSync(settingsOutFile, { force: true })
    }
  })

  it("G01: src/ とビルド済み dist/main.js に URL、URLSearchParams、module、require の実行時依存がない", () => {
    const entries = readdirSync(srcDir, { recursive: true })
    const tsFiles = entries.filter(
      (entry) => typeof entry === "string" && entry.endsWith(".ts"),
    )
    expect(tsFiles.length).toBeGreaterThan(0)

    const forbiddenRuntimePattern =
      /\bnew\s+URL\s*\(|\bURL\s*\.\s*(?:parse|canParse)\s*\(|\bnew\s+URLSearchParams\s*\(|\bURLSearchParams\s*\(|\bmodule\s*(?:\.\s*exports\b|\[)|\brequire\s*\(/

    for (const file of tsFiles) {
      const content = readFileSync(resolve(srcDir, file), "utf8")
      expect(content, file).not.toMatch(
        /from\s+["']tough-cookie["']|require\s*\(\s*["']tough-cookie["']\s*\)/,
      )
      expect(content, file).not.toMatch(forbiddenRuntimePattern)
    }

    expect(builtCode).not.toMatch(
      /node_modules\/tough-cookie|from\s+["']tough-cookie["']|require\s*\(\s*["']tough-cookie["']\s*\)/,
    )
    expect(builtCode).not.toMatch(forbiddenRuntimePattern)
  })

  it("Q01: 旧誤記ファイルがなく、src/ と dist/main.js は URL、URLSearchParams、module、require に依存しない", () => {
    expect(existsSync(resolve(srcDir, "googleCalnedar.ts"))).toBe(false)
    expect(existsSync(resolve(srcDir, "googleCalendar.ts"))).toBe(true)

    const entries = readdirSync(srcDir, { recursive: true })
    const tsFiles = entries.filter(
      (entry) => typeof entry === "string" && entry.endsWith(".ts"),
    )
    expect(tsFiles.length).toBeGreaterThan(0)

    const forbiddenRuntimePattern =
      /\bnew\s+URL\s*\(|\bURL\s*\.\s*(?:parse|canParse)\s*\(|\bnew\s+URLSearchParams\s*\(|\bURLSearchParams\s*\(|\bmodule\s*(?:\.\s*exports\b|\[)|\brequire\s*\(/

    for (const file of tsFiles) {
      const content = readFileSync(resolve(srcDir, file), "utf8")
      expect(content, file).not.toMatch(forbiddenRuntimePattern)
    }
    expect(builtCode).not.toMatch(forbiddenRuntimePattern)
  })

  it("dist/main.js が GAS V8 (ES2019) で解析・実行できない構文や API（クラスフィールド・?.・??・Object.hasOwn）を含まない", () => {
    expect(builtCode).not.toMatch(/\bclass\b[^{]*\{\s*[A-Za-z_$#][\w$]*\s*=/)
    expect(builtCode).not.toMatch(/\?\./)
    expect(builtCode).not.toMatch(/\?\?/)
    expect(builtCode).not.toMatch(/\bObject\.hasOwn\b/)
  })

  it("Q02: 標準組み込みと4サービスだけの VM で dist/main.js を評価し App() がコメント付き設定の読み込み・4通信・タグ付き予定作成・ロック解放を行う", () => {
    const tokyoNow = new Date(Date.now() + 9 * 60 * 60 * 1000)
    const year = tokyoNow.getUTCFullYear()
    const month = String(tokyoNow.getUTCMonth() + 1).padStart(2, "0")
    const shiftDate1 = `${year}-${month}-01`
    const shiftDate2 = `${year}-${month}-02`

    const calls = []
    const createdEvents = []
    const lockCalls = []
    let releaseCount = 0

    const settingsWithComments = [
      "// 統合設定ファイル（架空値）",
      "{",
      '  "rakushifu": {',
      '    "employeeCode": "dummy-e",',
      '    "password": "dummy-p",',
      '    "enterpriseCode": "dummy-org"',
      "  },",
      "  /* カレンダー設定 */",
      '  "calendar": {',
      '    "title": "シフト",',
      '    "color": "BLUE",',
      '    "reminders": [{ "method": "popup", "minutes": 30 }]',
      "  }",
      "} // 末尾コメント",
    ].join("\n")

    const responses = [
      {
        getResponseCode: () => 201,
        getAllHeaders: () => ({
          "Set-Cookie": "shared=token%3D1; Domain=.rakushifu.com; Path=/",
        }),
        getContentText: () => "",
      },
      {
        getResponseCode: () => 302,
        getAllHeaders: () => ({
          Location: "/staff",
          "Set-Cookie": "_Rakushifu_session=fake; Path=/",
        }),
        getContentText: () => "",
      },
      {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () =>
          JSON.stringify({
            genres: [
              { id: 20, name: "キッチン" },
              { id: 10, name: "ホール" },
            ],
          }),
      },
      {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () =>
          JSON.stringify({
            user_submit_terms: [
              {
                schedules: [
                  {
                    id: 9001,
                    date: shiftDate1,
                    attending_genre_id: 10,
                    belonging_genre_id: 20,
                    start_hour: 9,
                    start_minute: 30,
                    end_hour: 18,
                    end_minute: 0,
                    rest_times: [
                      {
                        start_hour: 12,
                        start_minute: 0,
                        end_hour: 12,
                        end_minute: 45,
                      },
                    ],
                  },
                  {
                    id: 9002,
                    date: shiftDate2,
                    attending_genre_id: 999,
                    belonging_genre_id: 20,
                    start_hour: 10,
                    start_minute: 0,
                    end_hour: 14,
                    end_minute: 0,
                    rest_times: [],
                  },
                ],
              },
            ],
          }),
      },
    ]

    const fakeCalendar = {
      getEvents: () => [...createdEvents],
      createEvent: (title, start, end, options) => {
        const tags = new Map()
        const reminderOps = []
        const event = {
          title,
          start,
          end,
          description: options?.description ?? "",
          color: null,
          tags,
          reminderOps,
          getTag: (key) => tags.get(key) ?? null,
          setTag: (key, value) => {
            tags.set(key, value)
            return event
          },
          setTime: (s, e) => {
            event.start = s
            event.end = e
            return event
          },
          setTitle: (t) => {
            event.title = t
            return event
          },
          setDescription: (d) => {
            event.description = d
            return event
          },
          setColor: (c) => {
            event.color = c
            return event
          },
          removeAllReminders: () => {
            reminderOps.push("removeAll")
            return event
          },
          resetRemindersToDefault: () => {
            reminderOps.push("resetToDefault")
            return event
          },
          addPopupReminder: (m) => {
            reminderOps.push(`popup:${m}`)
            return event
          },
          addEmailReminder: (m) => {
            reminderOps.push(`email:${m}`)
            return event
          },
          deleteEvent: () => {},
        }
        createdEvents.push(event)
        return event
      },
    }

    const context = vm.createContext({
      LockService: {
        getScriptLock: () => ({
          tryLock: (timeoutMs) => {
            lockCalls.push(timeoutMs)
            return true
          },
          releaseLock: () => {
            releaseCount += 1
          },
        }),
      },
      HtmlService: {
        createHtmlOutputFromFile: (filename) => {
          expect(filename).toBe("settings")
          return {
            getContent: () => settingsWithComments,
          }
        },
      },
      UrlFetchApp: {
        fetch: (url, options) => {
          const index = calls.length
          calls.push({ url, options })
          const response = responses[index]
          if (response === undefined) {
            throw new Error(`Unexpected UrlFetchApp.fetch call #${index + 1}`)
          }
          return response
        },
      },
      CalendarApp: {
        getDefaultCalendar: () => fakeCalendar,
        getCalendarById: () => null,
        EventColor: EVENT_COLOR,
      },
    })

    expect(vm.runInContext("typeof URL", context)).toBe("undefined")
    expect(vm.runInContext("typeof URLSearchParams", context)).toBe("undefined")
    expect(vm.runInContext("typeof module", context)).toBe("undefined")
    expect(vm.runInContext("typeof require", context)).toBe("undefined")

    vm.runInContext(builtCode, context)

    expect(typeof context.App).toBe("function")
    vm.runInContext("App()", context)

    expect(lockCalls).toEqual([1000])
    expect(releaseCount).toBe(1)

    expect(calls).toHaveLength(4)
    expect(calls[0].url).toBe(
      "https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser",
    )
    expect(calls[1].url).toBe(
      "https://dummy-org.enterprise.rakushifu.com/authenticated_users?role=staff&enterprise_code=dummy-org",
    )
    expect(calls[2].url).toBe(
      "https://dummy-org.enterprise.rakushifu.com/typed/v1/ajax/common/root/company",
    )
    expect(calls[3].url).toMatch(
      /^https:\/\/dummy-org\.enterprise\.rakushifu\.com\/ajax\/staff\/v2\/schedules\/confirmed\/me\?start_date=\d{4}-\d{2}-\d{2}&end_date=\d{4}-\d{2}-\d{2}$/,
    )
    expect(calls[1].options?.headers?.Cookie?.split("; ").sort()).toEqual([
      "shared=token%3D1",
    ])
    expect(calls[2].options?.headers?.Cookie?.split("; ").sort()).toEqual([
      "_Rakushifu_session=fake",
      "shared=token%3D1",
    ])
    expect(calls[3].options?.headers?.Cookie?.split("; ").sort()).toEqual([
      "_Rakushifu_session=fake",
      "shared=token%3D1",
    ])

    expect(createdEvents).toHaveLength(2)

    expect(createdEvents[0].title).toContain("シフト")
    expect(createdEvents[0].title).toContain("ホール")
    expect(createdEvents[0].color).toBe(EVENT_COLOR.BLUE)
    expect(createdEvents[0].reminderOps).toEqual(["removeAll", "popup:30"])
    expect(createdEvents[0].tags.get("managedBy")).toBe("rakusifu-gcalendar")
    expect(createdEvents[0].tags.get("shiftId")).toBe("9001")
    expect(createdEvents[0].tags.get("shiftDate")).toBe(shiftDate1)
    expect(createdEvents[0].tags.get("fingerprint")).toBeTruthy()

    expect(createdEvents[1].title).toBe("シフト")
    expect(createdEvents[1].color).toBe(EVENT_COLOR.BLUE)
    expect(createdEvents[1].reminderOps).toEqual(["removeAll", "popup:30"])
    expect(createdEvents[1].tags.get("managedBy")).toBe("rakusifu-gcalendar")
    expect(createdEvents[1].tags.get("shiftId")).toBe("9002")
    expect(createdEvents[1].tags.get("shiftDate")).toBe(shiftDate2)
    expect(createdEvents[1].tags.get("fingerprint")).toBeTruthy()
  })

  it("D31: 標準組み込みと4サービスだけの VM で App() が完走し5タグを保存し再実行しても重複しない", () => {
    const tokyoNow = new Date(Date.now() + 9 * 60 * 60 * 1000)
    const fmtTokyoDate = (d) =>
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
    const shiftDate1 = fmtTokyoDate(tokyoNow)
    const shiftDate2 = fmtTokyoDate(
      new Date(tokyoNow.getTime() + 24 * 60 * 60 * 1000),
    )

    const settingsJson = JSON.stringify({
      rakushifu: {
        employeeCode: "dummy-e",
        password: "dummy-p",
        enterpriseCode: "dummy-org",
      },
      calendar: {
        title: "シフト",
        color: "BLUE",
        reminders: [{ method: "popup", minutes: 15 }],
      },
    })

    const makeResponses = () => [
      {
        getResponseCode: () => 201,
        getAllHeaders: () => ({
          "Set-Cookie": "shared=token%3D1; Domain=.rakushifu.com; Path=/",
        }),
        getContentText: () => "",
      },
      {
        getResponseCode: () => 302,
        getAllHeaders: () => ({
          Location: "/staff",
          "Set-Cookie": "_Rakushifu_session=fake; Path=/",
        }),
        getContentText: () => "",
      },
      {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () =>
          JSON.stringify({
            genres: [{ id: 10, name: "ホール" }],
          }),
      },
      {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () =>
          JSON.stringify({
            user_submit_terms: [
              {
                schedules: [
                  {
                    id: 9101,
                    date: shiftDate1,
                    attending_genre_id: 10,
                    start_hour: 9,
                    start_minute: 0,
                    end_hour: 17,
                    end_minute: 0,
                    rest_times: [
                      {
                        start_hour: 12,
                        start_minute: 0,
                        end_hour: 12,
                        end_minute: 30,
                      },
                    ],
                  },
                  {
                    id: 9102,
                    date: shiftDate2,
                    attending_genre_id: null,
                    start_hour: 22,
                    start_minute: 0,
                    end_hour: 26,
                    end_minute: 0,
                    rest_times: [],
                  },
                ],
              },
            ],
          }),
      },
    ]

    const responses = [...makeResponses(), ...makeResponses()]
    const calls = []
    const createdEvents = []
    let createEventCalls = 0
    const lockCalls = []
    let releaseCount = 0

    const fakeCalendar = {
      getEvents: (start, end) =>
        createdEvents.filter(
          (event) =>
            !event.deleted &&
            event.end.getTime() > start.getTime() &&
            event.start.getTime() < end.getTime(),
        ),
      createEvent: (title, start, end, options) => {
        createEventCalls += 1
        const tags = new Map()
        const event = {
          title,
          start,
          end,
          description: options?.description ?? "",
          color: null,
          deleted: false,
          tags,
          getTag: (key) => tags.get(key) ?? null,
          setTag: (key, value) => {
            tags.set(key, value)
            return event
          },
          setTime: (s, e) => {
            event.start = s
            event.end = e
            return event
          },
          setTitle: (t) => {
            event.title = t
            return event
          },
          setDescription: (d) => {
            event.description = d
            return event
          },
          setColor: (c) => {
            event.color = c
            return event
          },
          removeAllReminders: () => event,
          resetRemindersToDefault: () => event,
          addPopupReminder: () => event,
          addEmailReminder: () => event,
          deleteEvent: () => {
            event.deleted = true
          },
        }
        createdEvents.push(event)
        return event
      },
    }

    const context = vm.createContext({
      LockService: {
        getScriptLock: () => ({
          tryLock: (timeoutMs) => {
            lockCalls.push(timeoutMs)
            return true
          },
          releaseLock: () => {
            releaseCount += 1
          },
        }),
      },
      HtmlService: {
        createHtmlOutputFromFile: (filename) => {
          expect(filename).toBe("settings")
          return { getContent: () => settingsJson }
        },
      },
      UrlFetchApp: {
        fetch: (url, options) => {
          const index = calls.length
          calls.push({ url, options })
          const response = responses[index]
          if (response === undefined) {
            throw new Error(`Unexpected UrlFetchApp.fetch call #${index + 1}`)
          }
          return response
        },
      },
      CalendarApp: {
        getDefaultCalendar: () => fakeCalendar,
        getCalendarById: () => null,
        EventColor: EVENT_COLOR,
      },
    })

    expect(vm.runInContext("typeof URL", context)).toBe("undefined")
    expect(vm.runInContext("typeof URLSearchParams", context)).toBe("undefined")
    expect(vm.runInContext("typeof module", context)).toBe("undefined")
    expect(vm.runInContext("typeof require", context)).toBe("undefined")

    vm.runInContext(builtCode, context)
    expect(typeof context.App).toBe("function")

    vm.runInContext("App()", context)

    expect(lockCalls).toEqual([1000])
    expect(releaseCount).toBe(1)
    expect(calls).toHaveLength(4)
    expect(createEventCalls).toBe(2)
    expect(createdEvents).toHaveLength(2)

    expect(createdEvents[0].tags.get("managedBy")).toBe("rakusifu-gcalendar")
    expect(createdEvents[0].tags.get("shiftId")).toBe("9101")
    expect(createdEvents[0].tags.get("shiftDate")).toBe(shiftDate1)
    expect(createdEvents[0].tags.get("fingerprint")).toBeTruthy()
    expect(JSON.parse(createdEvents[0].tags.get("shiftSnapshot"))).toEqual({
      id: 9101,
      date: shiftDate1,
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    })

    expect(createdEvents[1].tags.get("managedBy")).toBe("rakusifu-gcalendar")
    expect(createdEvents[1].tags.get("shiftId")).toBe("9102")
    expect(createdEvents[1].tags.get("shiftDate")).toBe(shiftDate2)
    expect(createdEvents[1].tags.get("fingerprint")).toBeTruthy()
    expect(JSON.parse(createdEvents[1].tags.get("shiftSnapshot"))).toEqual({
      id: 9102,
      date: shiftDate2,
      position: null,
      startTime: { hour: 22, minute: 0 },
      endTime: { hour: 26, minute: 0 },
      restTimes: [],
    })

    vm.runInContext("App()", context)

    expect(lockCalls).toEqual([1000, 1000])
    expect(releaseCount).toBe(2)
    expect(calls).toHaveLength(8)
    expect(createEventCalls).toBe(2)
    expect(createdEvents.filter((e) => !e.deleted)).toHaveLength(2)
  })

  it("Q02: GAS V8 互換の dist/main.js で同日更新と別日移動（旧日削除・新日作成）が完走する", () => {
    const tokyoNow = new Date(Date.now() + 9 * 60 * 60 * 1000)
    const fmtTokyoDate = (d) =>
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
    const shiftDate1 = fmtTokyoDate(tokyoNow)
    const shiftDate2 = fmtTokyoDate(
      new Date(tokyoNow.getTime() + 24 * 60 * 60 * 1000),
    )

    const settingsJson = JSON.stringify({
      rakushifu: {
        employeeCode: "dummy-e",
        password: "dummy-p",
        enterpriseCode: "dummy-org",
      },
    })

    const makeRunResponses = (schedules) => [
      {
        getResponseCode: () => 201,
        getAllHeaders: () => ({
          "Set-Cookie": "shared=token%3D1; Domain=.rakushifu.com; Path=/",
        }),
        getContentText: () => "",
      },
      {
        getResponseCode: () => 302,
        getAllHeaders: () => ({
          Location: "/staff",
          "Set-Cookie": "_Rakushifu_session=fake; Path=/",
        }),
        getContentText: () => "",
      },
      {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () => JSON.stringify({ genres: [{ id: 10, name: "ホール" }] }),
      },
      {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () =>
          JSON.stringify({ user_submit_terms: [{ schedules }] }),
      },
    ]

    const responses = [
      ...makeRunResponses([
        {
          id: 9201,
          date: shiftDate1,
          attending_genre_id: 10,
          start_hour: 9,
          start_minute: 0,
          end_hour: 17,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 9202,
          date: shiftDate1,
          attending_genre_id: 10,
          start_hour: 10,
          start_minute: 0,
          end_hour: 14,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      ...makeRunResponses([
        {
          id: 9201,
          date: shiftDate2,
          attending_genre_id: 10,
          start_hour: 9,
          start_minute: 0,
          end_hour: 17,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 9202,
          date: shiftDate1,
          attending_genre_id: 10,
          start_hour: 10,
          start_minute: 0,
          end_hour: 15,
          end_minute: 0,
          rest_times: [],
        },
      ]),
    ]

    let fetchIndex = 0
    const createdEvents = []
    let releaseCount = 0

    const fakeCalendar = {
      getEvents: (start, end) =>
        createdEvents.filter(
          (event) =>
            !event.deleted &&
            event.end.getTime() > start.getTime() &&
            event.start.getTime() < end.getTime(),
        ),
      createEvent: (title, start, end, options) => {
        const tags = new Map()
        const event = {
          title,
          start,
          end,
          description: options?.description ?? "",
          deleted: false,
          setTimeCalls: 0,
          tags,
          getTag: (key) => tags.get(key) ?? null,
          setTag: (key, value) => {
            tags.set(key, value)
            return event
          },
          setTime: (s, e) => {
            event.setTimeCalls += 1
            event.start = s
            event.end = e
            return event
          },
          setTitle: (t) => {
            event.title = t
            return event
          },
          setDescription: (d) => {
            event.description = d
            return event
          },
          setColor: () => event,
          removeAllReminders: () => event,
          resetRemindersToDefault: () => event,
          addPopupReminder: () => event,
          addEmailReminder: () => event,
          deleteEvent: () => {
            event.deleted = true
          },
        }
        createdEvents.push(event)
        return event
      },
    }

    const context = vm.createContext({
      LockService: {
        getScriptLock: () => ({
          tryLock: () => true,
          releaseLock: () => {
            releaseCount += 1
          },
        }),
      },
      HtmlService: {
        createHtmlOutputFromFile: () => ({ getContent: () => settingsJson }),
      },
      UrlFetchApp: {
        fetch: () => {
          const response = responses[fetchIndex]
          fetchIndex += 1
          if (response === undefined) {
            throw new Error(`Unexpected UrlFetchApp.fetch call #${fetchIndex}`)
          }
          return response
        },
      },
      CalendarApp: {
        getDefaultCalendar: () => fakeCalendar,
        getCalendarById: () => null,
        EventColor: EVENT_COLOR,
      },
    })

    vm.runInContext(builtCode, context)
    vm.runInContext("App()", context)
    vm.runInContext("App()", context)

    expect(releaseCount).toBe(2)
    expect(createdEvents).toHaveLength(3)
    expect(createdEvents[0].deleted).toBe(true)
    expect(createdEvents[0].setTimeCalls).toBe(0)
    expect(createdEvents[1].deleted).toBe(false)
    expect(createdEvents[1].setTimeCalls).toBe(1)
    expect(createdEvents[2].deleted).toBe(false)
    expect(createdEvents[2].tags.get("shiftId")).toBe("9201")
    expect(createdEvents[2].tags.get("shiftDate")).toBe(shiftDate2)
  })

  it("dist/settings.html が未作成のとき settings.example.html から生成し、既存ファイルは上書きしない", () => {
    const workDir = mkdtempSync(join(tmpdir(), "rakusifu-build-"))
    try {
      symlinkSync(srcDir, join(workDir, "src"))
      symlinkSync(settingsExampleFile, join(workDir, "settings.example.html"))

      const first = spawnSync(process.execPath, [resolve(root, "esbuild.js")], {
        cwd: workDir,
        encoding: "utf8",
      })
      expect(first.status, first.stderr).toBe(0)

      const generatedSettings = join(workDir, "dist/settings.html")
      expect(existsSync(generatedSettings)).toBe(true)
      expect(readFileSync(generatedSettings, "utf8")).toBe(
        readFileSync(settingsExampleFile, "utf8"),
      )

      const customContent = '{"rakushifu":{"employeeCode":"dummy"}}'
      mkdirSync(join(workDir, "dist"), { recursive: true })
      writeFileSync(generatedSettings, customContent)

      const second = spawnSync(process.execPath, [resolve(root, "esbuild.js")], {
        cwd: workDir,
        encoding: "utf8",
      })
      expect(second.status, second.stderr).toBe(0)
      expect(readFileSync(generatedSettings, "utf8")).toBe(customContent)
    } finally {
      rmSync(workDir, { recursive: true, force: true })
    }
  })
})
