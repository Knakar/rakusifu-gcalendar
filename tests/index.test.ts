import { afterEach, describe, expect, it, vi } from "vitest"
import { main } from "../src/index"
import type { DailySchedule, WorkSchedule } from "../src/index"
import { getSchedules } from "../src/rakushifu"

const SETTINGS_JSON = JSON.stringify({
  rakushifu: {
    employeeCode: "dummy-e",
    password: "dummy-p",
    enterpriseCode: "dummy-org",
  },
})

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
} as const

const EMPTY_COMPANY_JSON = JSON.stringify({ genres: [] })
const EMPTY_SCHEDULES_JSON = JSON.stringify({ user_submit_terms: [] })

type HeadersMap = Record<string, string | string[] | undefined>

function createFakeEvent(init: {
  title: string
  start: Date
  end: Date
  description?: string
  tags?: Record<string, string>
}) {
  const tags = new Map<string, string>(Object.entries(init.tags ?? {}))
  const state = {
    title: init.title,
    start: init.start,
    end: init.end,
    description: init.description ?? "",
    color: null as string | null,
    deleted: false,
  }

  let self: unknown
  const event = {
    state,
    tags,
    getTag: vi.fn((key: string): string | null => tags.get(key) ?? null),
    setTag: vi.fn((key: string, value: string): unknown => {
      tags.set(key, value)
      return self
    }),
    setTime: vi.fn((start: Date, end: Date): unknown => {
      state.start = start
      state.end = end
      return self
    }),
    setTitle: vi.fn((text: string): unknown => {
      state.title = text
      return self
    }),
    setDescription: vi.fn((text: string): unknown => {
      state.description = text
      return self
    }),
    setColor: vi.fn((color: string): unknown => {
      state.color = color
      return self
    }),
    removeAllReminders: vi.fn((): unknown => self),
    resetRemindersToDefault: vi.fn((): unknown => self),
    addPopupReminder: vi.fn((_minutes: number): unknown => self),
    addEmailReminder: vi.fn((_minutes: number): unknown => self),
    deleteEvent: vi.fn((): void => {
      state.deleted = true
    }),
  }
  self = event
  return event
}

type FakeEvent = ReturnType<typeof createFakeEvent>

function createFakeCalendar(
  initialEvents: FakeEvent[] = [],
  options?: {
    onGetEvents?: () => void
    onCreateEvent?: () => void
    createEventThrows?: boolean
  },
) {
  const events: FakeEvent[] = [...initialEvents]
  const getEvents = vi.fn((start: Date, end: Date) => {
    options?.onGetEvents?.()
    return events.filter(
      (event) =>
        !event.state.deleted &&
        event.state.end.getTime() > start.getTime() &&
        event.state.start.getTime() < end.getTime(),
    )
  })
  const createEvent = vi.fn(
    (
      title: string,
      start: Date,
      end: Date,
      createOptions?: { description?: string },
    ) => {
      options?.onCreateEvent?.()
      if (options?.createEventThrows) {
        throw new Error("カレンダー書き込み失敗")
      }
      const event = createFakeEvent({
        title,
        start,
        end,
        description: createOptions?.description ?? "",
      })
      events.push(event)
      return event
    },
  )
  return { events, getEvents, createEvent }
}

function createResponse(
  statusCode: number,
  options?: { headers?: HeadersMap; body?: string },
) {
  const headers = options?.headers ?? {}
  const body = options?.body ?? ""
  return {
    getResponseCode: vi.fn(() => statusCode),
    getAllHeaders: vi.fn((): HeadersMap => headers),
    getContentText: vi.fn(() => body),
  }
}

function setupGasGlobals(
  responses: ReturnType<typeof createResponse>[],
  options?: {
    settingsText?: string
    tryLockResult?: boolean
    calendar?: ReturnType<typeof createFakeCalendar> | null
    calendarsById?: Record<string, ReturnType<typeof createFakeCalendar> | null>
    trace?: string[]
    onFetch?: (callIndex: number, url: string) => void
  },
) {
  const trace = options?.trace
  const settingsText = options?.settingsText ?? SETTINGS_JSON
  const tryLock = vi.fn((_timeoutMs: number) => {
    trace?.push("tryLock")
    return options?.tryLockResult ?? true
  })
  const releaseLock = vi.fn(() => {
    trace?.push("releaseLock")
  })
  const getScriptLock = vi.fn(() => ({ tryLock, releaseLock }))

  const createHtmlOutputFromFile = vi.fn((_filename: string) => {
    trace?.push("loadSettings")
    return {
      getContent: () => settingsText,
    }
  })

  let callIndex = 0
  const fetch = vi.fn((url: string) => {
    const currentIndex = callIndex
    callIndex += 1
    trace?.push(`fetch:${currentIndex}`)
    options?.onFetch?.(currentIndex, url)
    const response = responses[currentIndex]
    if (response === undefined) {
      throw new Error(`Unexpected UrlFetchApp.fetch call #${callIndex}`)
    }
    return response
  })

  const defaultCalendar =
    options && "calendar" in options
      ? options.calendar
      : createFakeCalendar([], {
          onGetEvents: () => trace?.push("calendar:getEvents"),
          onCreateEvent: () => trace?.push("calendar:createEvent"),
        })
  const calendarsById = new Map(Object.entries(options?.calendarsById ?? {}))

  const getDefaultCalendar = vi.fn(() => {
    trace?.push("calendar:getDefaultCalendar")
    return defaultCalendar ?? null
  })
  const getCalendarById = vi.fn((id: string) => {
    trace?.push(`calendar:getCalendarById:${id}`)
    return calendarsById.get(id) ?? null
  })

  vi.stubGlobal("LockService", { getScriptLock })
  vi.stubGlobal("HtmlService", { createHtmlOutputFromFile })
  vi.stubGlobal("UrlFetchApp", { fetch })
  vi.stubGlobal("CalendarApp", {
    getDefaultCalendar,
    getCalendarById,
    EventColor: EVENT_COLOR,
  })

  return {
    tryLock,
    releaseLock,
    getScriptLock,
    createHtmlOutputFromFile,
    fetch,
    defaultCalendar,
    getDefaultCalendar,
    getCalendarById,
  }
}

function createEmptySuccessResponses() {
  return [
    createResponse(201, {
      headers: {
        "Set-Cookie": "shared=abc; Domain=.rakushifu.com; Path=/",
      },
    }),
    createResponse(302, {
      headers: {
        Location: "/home",
        "Set-Cookie": "sid=fake; Path=/",
      },
    }),
    createResponse(200, { body: EMPTY_COMPANY_JSON }),
    createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
  ]
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("main", () => {
  it("F05: main は複数ジャンルの企業マスタを反映した getSchedules と同じ DailySchedule[] を返す", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
    const companyBody = JSON.stringify({
      genres: [
        { id: 30, name: "キッチン" },
        { id: 10, name: "ホール" },
      ],
    })
    const schedulesBody = JSON.stringify({
      user_submit_terms: [
        {
          schedules: [
            {
              id: 7001,
              date: "2026-04-20",
              attending_genre_id: 10,
              belonging_genre_id: 30,
              start_hour: 10,
              start_minute: 0,
              end_hour: 19,
              end_minute: 0,
              rest_times: [
                {
                  start_hour: 13,
                  start_minute: 0,
                  end_hour: 14,
                  end_minute: 0,
                },
              ],
            },
            {
              id: 7002,
              date: "2026-04-21",
              attending_genre_id: null,
              belonging_genre_id: 30,
              start_hour: 11,
              start_minute: 0,
              end_hour: 15,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    })
    const createSuccessResponses = () => [
      createResponse(201, {
        headers: {
          "Set-Cookie": "shared=abc; Domain=.rakushifu.com; Path=/",
        },
      }),
      createResponse(302, {
        headers: {
          Location: "/staff",
          "Set-Cookie": "_Rakushifu_session=fake; Path=/",
        },
      }),
      createResponse(200, { body: companyBody }),
      createResponse(200, { body: schedulesBody }),
    ]

    const expectedWork: WorkSchedule = {
      id: 7001,
      position: "ホール",
      startTime: { hour: 10, minute: 0 },
      endTime: { hour: 19, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 13, minute: 0 },
          endTime: { hour: 14, minute: 0 },
        },
      ],
    }
    const expected: DailySchedule[] = [
      { date: "2026-04-20", schedules: [expectedWork] },
      {
        date: "2026-04-21",
        schedules: [
          {
            id: 7002,
            position: "キッチン",
            startTime: { hour: 11, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    setupGasGlobals(createSuccessResponses())
    const fromGetSchedules = getSchedules()

    setupGasGlobals(createSuccessResponses())
    const fromMain = main()

    expect(fromMain.days).toEqual(expected)
    expect(fromMain.days).toEqual(fromGetSchedules)
    expect(fromMain.changes.updated).toEqual([])
    expect(fromMain.changes.deleted).toEqual([])
    expect(
      fromMain.changes.added.slice().sort((a, b) => a.id - b.id),
    ).toEqual([
      { date: "2026-04-20", ...expectedWork },
      {
        date: "2026-04-21",
        id: 7002,
        position: "キッチン",
        startTime: { hour: 11, minute: 0 },
        endTime: { hour: 15, minute: 0 },
        restTimes: [],
      },
    ])
  })

  it("main は取得時の例外を呼び出し元へ伝える", () => {
    setupGasGlobals([createResponse(401)])

    expect(() => main()).toThrow(new Error("サインイン失敗"))
  })

  it("M01: ロック取得成功のとき設定を1回読み、取得、同期の順に実行し取得配列を返して finally で releaseLock を1回実行する", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
    const trace: string[] = []
    const companyBody = JSON.stringify({
      genres: [{ id: 1, name: "受付" }],
    })
    const schedulesBody = JSON.stringify({
      user_submit_terms: [
        {
          schedules: [
            {
              id: 101,
              date: "2026-04-15",
              attending_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 13,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    })

    const { tryLock, releaseLock, createHtmlOutputFromFile, defaultCalendar } =
      setupGasGlobals(
        [
          createResponse(201, {
            headers: {
              "Set-Cookie": "shared=abc; Domain=.rakushifu.com; Path=/",
            },
          }),
          createResponse(302, {
            headers: {
              Location: "/home",
              "Set-Cookie": "sid=fake; Path=/",
            },
          }),
          createResponse(200, { body: companyBody }),
          createResponse(200, { body: schedulesBody }),
        ],
        { trace },
      )

    const result = main()

    expect(tryLock).toHaveBeenCalledTimes(1)
    expect(tryLock).toHaveBeenCalledWith(1000)
    expect(createHtmlOutputFromFile).toHaveBeenCalledTimes(1)
    expect(releaseLock).toHaveBeenCalledTimes(1)
    expect(defaultCalendar?.events).toHaveLength(1)
    expect(result).toEqual({
      days: [
        {
          date: "2026-04-15",
          schedules: [
            {
              id: 101,
              position: "受付",
              startTime: { hour: 9, minute: 0 },
              endTime: { hour: 13, minute: 0 },
              restTimes: [],
            },
          ],
        },
      ],
      changes: {
        added: [
          {
            date: "2026-04-15",
            id: 101,
            position: "受付",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 13, minute: 0 },
            restTimes: [],
          },
        ],
        updated: [],
        deleted: [],
      },
    })
    expect(trace).toEqual([
      "tryLock",
      "loadSettings",
      "fetch:0",
      "fetch:1",
      "fetch:2",
      "fetch:3",
      "calendar:getDefaultCalendar",
      "calendar:getEvents",
      "calendar:createEvent",
      "releaseLock",
    ])
  })

  it("M02: tryLock が false のとき例外を送出し、設定読み込み・通信・カレンダー操作・未取得ロック解放を行わない", () => {
    const {
      tryLock,
      releaseLock,
      createHtmlOutputFromFile,
      fetch,
      getDefaultCalendar,
      getCalendarById,
    } = setupGasGlobals(createEmptySuccessResponses(), {
      tryLockResult: false,
    })

    expect(() => main()).toThrow()

    expect(tryLock).toHaveBeenCalledTimes(1)
    expect(tryLock).toHaveBeenCalledWith(1000)
    expect(createHtmlOutputFromFile).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(getDefaultCalendar).not.toHaveBeenCalled()
    expect(getCalendarById).not.toHaveBeenCalled()
    expect(releaseLock).not.toHaveBeenCalled()
  })

  it("M03: ロック取得後に設定・通信・同期のいずれかが例外なら必ず解放し、取得完了前の失敗では CalendarApp を呼ばず削除もしない", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))

    const existingForSettingsErr = createFakeEvent({
      title: "シフト",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "301",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })
    const settingsErrEnv = setupGasGlobals(createEmptySuccessResponses(), {
      settingsText: JSON.stringify({
        rakushifu: {
          employeeCode: "e",
          password: "p",
          enterpriseCode: "o",
        },
        calendar: { color: "INVALID_COLOR" },
      }),
      calendar: createFakeCalendar([existingForSettingsErr]),
    })
    expect(() => main()).toThrow()
    expect(settingsErrEnv.releaseLock).toHaveBeenCalledTimes(1)
    expect(settingsErrEnv.fetch).not.toHaveBeenCalled()
    expect(settingsErrEnv.getDefaultCalendar).not.toHaveBeenCalled()
    expect(settingsErrEnv.getCalendarById).not.toHaveBeenCalled()
    expect(existingForSettingsErr.deleteEvent).not.toHaveBeenCalled()

    const existingForFetchErr = createFakeEvent({
      title: "シフト",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "302",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })
    const fetchErrEnv = setupGasGlobals(
      [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(500),
      ],
      { calendar: createFakeCalendar([existingForFetchErr]) },
    )
    expect(() => main()).toThrow()
    expect(fetchErrEnv.releaseLock).toHaveBeenCalledTimes(1)
    expect(fetchErrEnv.getDefaultCalendar).not.toHaveBeenCalled()
    expect(fetchErrEnv.getCalendarById).not.toHaveBeenCalled()
    expect(existingForFetchErr.deleteEvent).not.toHaveBeenCalled()

    const syncErrEnv = setupGasGlobals(
      [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, {
          body: JSON.stringify({
            user_submit_terms: [
              {
                schedules: [
                  {
                    id: 303,
                    date: "2026-04-20",
                    start_hour: 9,
                    start_minute: 0,
                    end_hour: 17,
                    end_minute: 0,
                    rest_times: [],
                  },
                ],
              },
            ],
          }),
        }),
      ],
      {
        calendar: createFakeCalendar([], { createEventThrows: true }),
      },
    )
    expect(() => main()).toThrow()
    expect(syncErrEnv.releaseLock).toHaveBeenCalledTimes(1)
  })

  it.each<{
    label: string
    responses: () => ReturnType<typeof createResponse>[]
  }>([
    {
      label: "段階1が 401",
      responses: () => [createResponse(401)],
    },
    {
      label: "段階2が 200",
      responses: () => [
        createResponse(201),
        createResponse(200, { headers: { Location: "/home" } }),
      ],
    },
    {
      label: "段階2の Location 欠落",
      responses: () => [createResponse(201), createResponse(302)],
    },
    {
      label: "段階2の Location が空文字",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "   " } }),
      ],
    },
    {
      label: "段階2の Location が /users/sign_in",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/users/sign_in" } }),
      ],
    },
    {
      label: "段階2の Location が /sign-in",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/sign-in" } }),
      ],
    },
    {
      label: "段階3が 500",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(500),
      ],
    },
    {
      label: "段階3の本文 JSON 解析失敗",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: "{invalid-json" }),
      ],
    },
    {
      label: "段階4が 500",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(500),
      ],
    },
    {
      label: "段階4の本文 JSON 解析失敗",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, { body: "not-json" }),
      ],
    },
  ])(
    "M04: $label のとき取得失敗として例外・ロック解放・CalendarApp 未呼出しになる",
    ({ responses }) => {
      const { releaseLock, getDefaultCalendar, getCalendarById } =
        setupGasGlobals(responses())

      expect(() => main()).toThrow()
      expect(releaseLock).toHaveBeenCalledTimes(1)
      expect(getDefaultCalendar).not.toHaveBeenCalled()
      expect(getCalendarById).not.toHaveBeenCalled()
    },
  )

  it("M05: 正常な複数日・複数件の応答をフィルタ・ポジション解決・休憩変換し日別にまとめて同期する", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))

    const companyBody = JSON.stringify({
      genres: [
        { id: 1, name: "受付" },
        { id: 2, name: "厨房" },
      ],
    })
    const schedulesBody = JSON.stringify({
      user_submit_terms: [
        {
          schedules: [
            {
              id: 501,
              date: "2026-04-20",
              attending_genre_id: 1,
              belonging_genre_id: 2,
              start_hour: 9,
              start_minute: 0,
              end_hour: 13,
              end_minute: 0,
              rest_times: null,
            },
            {
              id: 502,
              date: "2026-04-20",
              attending_genre_id: null,
              belonging_genre_id: 2,
              start_hour: 14,
              start_minute: 0,
              end_hour: 18,
              end_minute: 0,
              rest_times: [
                {
                  start_hour: 16,
                  start_minute: 0,
                  end_hour: 16,
                  end_minute: 15,
                },
              ],
            },
            {
              id: 503,
              date: "2026-04-21",
              belonging_genre_id: 2,
              start_hour: 10,
              start_minute: 0,
              end_hour: 15,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 504,
              date: "2026-04-21",
              attending_genre_id: 999,
              belonging_genre_id: 2,
              start_hour: 16,
              start_minute: 0,
              end_hour: 20,
              end_minute: 0,
              rest_times: null,
            },
            {
              id: 505,
              date: "2026-04-22",
              attending_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              off: true,
            },
            {
              id: 506,
              date: "2026-04-22",
              attending_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              deleted_at: "2026-04-05T00:00:00+09:00",
            },
          ],
        },
      ],
    })

    const { defaultCalendar } = setupGasGlobals([
      createResponse(201),
      createResponse(302, { headers: { Location: "/home" } }),
      createResponse(200, { body: companyBody }),
      createResponse(200, { body: schedulesBody }),
    ])

    const result = main()

    expect(result.days).toEqual([
      {
        date: "2026-04-20",
        schedules: [
          {
            id: 501,
            position: "受付",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 13, minute: 0 },
            restTimes: [],
          },
          {
            id: 502,
            position: "厨房",
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [
              {
                startTime: { hour: 16, minute: 0 },
                endTime: { hour: 16, minute: 15 },
              },
            ],
          },
        ],
      },
      {
        date: "2026-04-21",
        schedules: [
          {
            id: 503,
            position: "厨房",
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
          {
            id: 504,
            position: null,
            startTime: { hour: 16, minute: 0 },
            endTime: { hour: 20, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
    expect(
      result.changes.added.map((s) => s.id).sort((a, b) => a - b),
    ).toEqual([501, 502, 503, 504])
    expect(result.changes.updated).toEqual([])
    expect(result.changes.deleted).toEqual([])

    expect(defaultCalendar?.events.map((e) => e.tags.get("shiftId"))).toEqual([
      "501",
      "502",
      "503",
      "504",
    ])
  })

  it.each([
    {
      label: "東京の月替わり (2026-03-31T15:00:00Z -> S=T=2026-04-01, D=2026-05-31)",
      nowIso: "2026-03-31T15:00:00Z",
      startDate: "2026-04-01",
      endDate: "2026-05-31",
      eventsStartUtc: "2026-03-31T15:00:00Z",
      eventsEndUtc: "2026-06-01T15:00:00Z",
      protectedDate: "2026-03-31",
      protectedTimeStart: "2026-03-31T22:00:00+09:00",
      protectedTimeEnd: "2026-04-01T02:00:00+09:00",
      deletedStartDate: "2026-04-01",
      deletedEndDate: "2026-05-31",
    },
    {
      label: "東京の年替わり直後 (2026-12-31T15:00:00Z -> S=T=2027-01-01, D=2027-02-28)",
      nowIso: "2026-12-31T15:00:00Z",
      startDate: "2027-01-01",
      endDate: "2027-02-28",
      eventsStartUtc: "2026-12-31T15:00:00Z",
      eventsEndUtc: "2027-03-01T15:00:00Z",
      protectedDate: "2026-12-31",
      protectedTimeStart: "2026-12-31T22:00:00+09:00",
      protectedTimeEnd: "2027-01-01T02:00:00+09:00",
      deletedStartDate: "2027-01-01",
      deletedEndDate: "2027-02-28",
    },
    {
      label: "東京の年替わり直前 (2026-12-31T14:59:59Z -> S=2026-12-01, T=2026-12-31, D=2027-01-31)",
      nowIso: "2026-12-31T14:59:59Z",
      startDate: "2026-12-01",
      endDate: "2027-01-31",
      eventsStartUtc: "2026-11-30T15:00:00Z",
      eventsEndUtc: "2027-02-01T15:00:00Z",
      protectedDate: "2026-12-30",
      protectedTimeStart: "2026-12-30T09:00:00+09:00",
      protectedTimeEnd: "2026-12-30T17:00:00+09:00",
      deletedStartDate: "2026-12-31",
      deletedEndDate: "2027-01-31",
    },
    {
      label: "東京のうるう年 (2024-01-15T12:00:00+09:00 -> S=2024-01-01, T=2024-01-15, D=2024-02-29)",
      nowIso: "2024-01-15T12:00:00+09:00",
      startDate: "2024-01-01",
      endDate: "2024-02-29",
      eventsStartUtc: "2023-12-31T15:00:00Z",
      eventsEndUtc: "2024-03-01T15:00:00Z",
      protectedDate: "2024-01-14",
      protectedTimeStart: "2024-01-14T09:00:00+09:00",
      protectedTimeEnd: "2024-01-14T17:00:00+09:00",
      deletedStartDate: "2024-01-15",
      deletedEndDate: "2024-02-29",
    },
  ])(
    "M06: $label で取得クエリと getEvents 範囲が一致し削除下限だけ T を用いる",
    ({
      nowIso,
      startDate,
      endDate,
      eventsStartUtc,
      eventsEndUtc,
      protectedDate,
      protectedTimeStart,
      protectedTimeEnd,
      deletedStartDate,
      deletedEndDate,
    }) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(nowIso))

      const protectedEvent = createFakeEvent({
        title: "保護対象",
        start: new Date(protectedTimeStart),
        end: new Date(protectedTimeEnd),
        tags: {
          managedBy: "rakusifu-gcalendar",
          shiftId: "601",
          shiftDate: protectedDate,
          fingerprint: "fp",
        },
      })
      const deletedAtT = createFakeEvent({
        title: "T当日",
        start: new Date(`${deletedStartDate}T09:00:00+09:00`),
        end: new Date(`${deletedStartDate}T17:00:00+09:00`),
        tags: {
          managedBy: "rakusifu-gcalendar",
          shiftId: "602",
          shiftDate: deletedStartDate,
          fingerprint: "fp",
        },
      })
      const deletedAtD = createFakeEvent({
        title: "D当日",
        start: new Date(`${deletedEndDate}T09:00:00+09:00`),
        end: new Date(`${deletedEndDate}T17:00:00+09:00`),
        tags: {
          managedBy: "rakusifu-gcalendar",
          shiftId: "603",
          shiftDate: deletedEndDate,
          fingerprint: "fp",
        },
      })

      const calendar = createFakeCalendar([
        protectedEvent,
        deletedAtT,
        deletedAtD,
      ])
      const { fetch } = setupGasGlobals(createEmptySuccessResponses(), {
        calendar,
      })

      main()

      expect(fetch.mock.calls[3]?.[0]).toBe(
        `https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me?start_date=${startDate}&end_date=${endDate}`,
      )
      const getEventsCall = calendar.getEvents.mock.calls[0]
      expect(getEventsCall?.[0]?.getTime()).toBe(Date.parse(eventsStartUtc))
      expect(getEventsCall?.[1]?.getTime()).toBe(Date.parse(eventsEndUtc))
      expect(protectedEvent.deleteEvent).not.toHaveBeenCalled()
      expect(deletedAtT.deleteEvent).toHaveBeenCalledTimes(1)
      expect(deletedAtD.deleteEvent).toHaveBeenCalledTimes(1)
    },
  )

  it("M06: 通信中に東京の月替わりをまたいでも main は同一の now を取得と同期の両方に渡す", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-03-31T14:59:59Z"))

    const march31Event = createFakeEvent({
      title: "3月31日分",
      start: new Date("2026-03-31T09:00:00+09:00"),
      end: new Date("2026-03-31T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "610",
        shiftDate: "2026-03-31",
        fingerprint: "fp",
      },
    })
    const calendar = createFakeCalendar([march31Event])
    const { fetch } = setupGasGlobals(createEmptySuccessResponses(), {
      calendar,
      onFetch: (callIndex) => {
        if (callIndex === 0) {
          vi.setSystemTime(new Date("2026-03-31T15:00:00Z"))
        }
      },
    })

    main()

    expect(fetch.mock.calls[3]?.[0]).toBe(
      "https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me?start_date=2026-03-01&end_date=2026-04-30",
    )
    const getEventsCall = calendar.getEvents.mock.calls[0]
    expect(getEventsCall?.[0]?.getTime()).toBe(
      Date.parse("2026-02-28T15:00:00Z"),
    )
    expect(getEventsCall?.[1]?.getTime()).toBe(
      Date.parse("2026-05-01T15:00:00Z"),
    )
    expect(march31Event.deleteEvent).toHaveBeenCalledTimes(1)
  })
})

function createShiftResponses(
  genres: { id: number; name: string }[],
  schedules: Record<string, unknown>[],
) {
  return [
    createResponse(201, {
      headers: { "Set-Cookie": "shared=abc; Domain=.rakushifu.com; Path=/" },
    }),
    createResponse(302, {
      headers: { Location: "/home", "Set-Cookie": "sid=fake; Path=/" },
    }),
    createResponse(200, { body: JSON.stringify({ genres }) }),
    createResponse(200, {
      body: JSON.stringify({ user_submit_terms: [{ schedules }] }),
    }),
  ]
}

function assertJsonSafe(value: unknown) {
  expect(value).not.toBeUndefined()
  expect(typeof value).not.toBe("function")
  expect(value instanceof Date).toBe(false)
  if (Array.isArray(value)) {
    for (const item of value) {
      assertJsonSafe(item)
    }
  } else if (value !== null && typeof value === "object") {
    for (const entry of Object.values(value)) {
      assertJsonSafe(entry)
    }
  }
}

describe("main 変更検知", () => {
  it("D11: 確定一覧が空応答のとき範囲内の既存予定を削除し changes.deleted に削除前の全項目を返す", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
    const calendar = createFakeCalendar()

    setupGasGlobals(
      createShiftResponses(
        [{ id: 1, name: "ホール" }],
        [
          {
            id: 1101,
            date: "2026-04-20",
            attending_genre_id: 1,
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
        ],
      ),
      { calendar },
    )
    main()

    setupGasGlobals(createEmptySuccessResponses(), { calendar })
    const result = main()

    expect(result.days).toEqual([])
    expect(calendar.events[0]?.deleteEvent).toHaveBeenCalledTimes(1)
    expect(result.changes).toEqual({
      added: [],
      updated: [],
      deleted: [
        {
          id: 1101,
          date: "2026-04-20",
          position: "ホール",
          startTime: { hour: 9, minute: 0 },
          endTime: { hour: 17, minute: 0 },
          restTimes: [
            {
              startTime: { hour: 12, minute: 0 },
              endTime: { hour: 12, minute: 30 },
            },
          ],
        },
      ],
    })
  })

  it("D12: off が true の勤務は days から除外し既存予定を削除して changes.deleted に1件返す", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
    const calendar = createFakeCalendar()

    setupGasGlobals(
      createShiftResponses(
        [{ id: 1, name: "ホール" }],
        [
          {
            id: 1201,
            date: "2026-04-20",
            attending_genre_id: 1,
            start_hour: 10,
            start_minute: 0,
            end_hour: 18,
            end_minute: 0,
            rest_times: [],
            off: false,
          },
        ],
      ),
      { calendar },
    )
    main()

    setupGasGlobals(
      createShiftResponses(
        [{ id: 1, name: "ホール" }],
        [
          {
            id: 1201,
            date: "2026-04-20",
            attending_genre_id: 1,
            start_hour: 10,
            start_minute: 0,
            end_hour: 18,
            end_minute: 0,
            rest_times: [],
            off: true,
          },
        ],
      ),
      { calendar },
    )
    const result = main()

    expect(result.days).toEqual([])
    expect(calendar.events[0]?.deleteEvent).toHaveBeenCalledTimes(1)
    expect(result.changes).toEqual({
      added: [],
      updated: [],
      deleted: [
        {
          id: 1201,
          date: "2026-04-20",
          position: "ホール",
          startTime: { hour: 10, minute: 0 },
          endTime: { hour: 18, minute: 0 },
          restTimes: [],
        },
      ],
    })
  })

  it("D13: deleted_at が非 null（空文字含む）は除外して削除・deleted 報告し、null かつ off が false なら残す", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
    const calendar = createFakeCalendar()
    const genres = [{ id: 1, name: "ホール" }]

    setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 1301,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 13,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 1302,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 14,
          start_minute: 0,
          end_hour: 18,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 1303,
          date: "2026-04-21",
          attending_genre_id: 1,
          start_hour: 10,
          start_minute: 0,
          end_hour: 15,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      { calendar },
    )
    main()

    setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 1301,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 13,
          end_minute: 0,
          rest_times: [],
          deleted_at: "2026-04-15T10:00:00+09:00",
        },
        {
          id: 1302,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 14,
          start_minute: 0,
          end_hour: 18,
          end_minute: 0,
          rest_times: [],
          deleted_at: "",
        },
        {
          id: 1303,
          date: "2026-04-21",
          attending_genre_id: 1,
          start_hour: 10,
          start_minute: 0,
          end_hour: 15,
          end_minute: 0,
          rest_times: [],
          deleted_at: null,
          off: false,
        },
      ]),
      { calendar },
    )
    const result = main()

    expect(result.days).toEqual([
      {
        date: "2026-04-21",
        schedules: [
          {
            id: 1303,
            position: "ホール",
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
    expect(calendar.events[0]?.deleteEvent).toHaveBeenCalledTimes(1)
    expect(calendar.events[1]?.deleteEvent).toHaveBeenCalledTimes(1)
    expect(calendar.events[2]?.deleteEvent).not.toHaveBeenCalled()
    expect(result.changes.added).toEqual([])
    expect(result.changes.updated).toEqual([])
    expect(
      result.changes.deleted.slice().sort((a, b) => a.id - b.id),
    ).toEqual([
      {
        id: 1301,
        date: "2026-04-20",
        position: "ホール",
        startTime: { hour: 9, minute: 0 },
        endTime: { hour: 13, minute: 0 },
        restTimes: [],
      },
      {
        id: 1302,
        date: "2026-04-20",
        position: "ホール",
        startTime: { hour: 14, minute: 0 },
        endTime: { hour: 18, minute: 0 },
        restTimes: [],
      },
    ])
  })

  it.each([
    {
      label: "月末直前 (2026-03-31T14:59:59Z)",
      nowIso: "2026-03-31T14:59:59Z",
      advanceToIso: "2026-03-31T15:00:00Z",
      startDate: "2026-03-01",
      today: "2026-03-31",
      endDate: "2026-04-30",
      eventsStartUtc: "2026-02-28T15:00:00Z",
      eventsEndUtc: "2026-05-01T15:00:00Z",
    },
    {
      label: "月替わり直後 (2026-03-31T15:00:00Z)",
      nowIso: "2026-03-31T15:00:00Z",
      advanceToIso: "2026-03-31T15:00:05Z",
      startDate: "2026-04-01",
      today: "2026-04-01",
      endDate: "2026-05-31",
      eventsStartUtc: "2026-03-31T15:00:00Z",
      eventsEndUtc: "2026-06-01T15:00:00Z",
    },
    {
      label: "年越し直前 (2026-12-31T14:59:59Z)",
      nowIso: "2026-12-31T14:59:59Z",
      advanceToIso: "2026-12-31T15:00:00Z",
      startDate: "2026-12-01",
      today: "2026-12-31",
      endDate: "2027-01-31",
      eventsStartUtc: "2026-11-30T15:00:00Z",
      eventsEndUtc: "2027-02-01T15:00:00Z",
    },
    {
      label: "年越し直後 (2026-12-31T15:00:00Z)",
      nowIso: "2026-12-31T15:00:00Z",
      advanceToIso: "2026-12-31T15:00:05Z",
      startDate: "2027-01-01",
      today: "2027-01-01",
      endDate: "2027-02-28",
      eventsStartUtc: "2026-12-31T15:00:00Z",
      eventsEndUtc: "2027-03-01T15:00:00Z",
    },
  ])(
    "D18: $label で通信中に時刻が進んでも同じ now から当月初日・今日・翌月末日を算出する",
    ({
      nowIso,
      advanceToIso,
      startDate,
      today,
      endDate,
      eventsStartUtc,
      eventsEndUtc,
    }) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(nowIso))

      const calendar = createFakeCalendar()
      const { fetch } = setupGasGlobals(
        createShiftResponses(
          [],
          [
            {
              id: 1801,
              date: today,
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 1802,
              date: endDate,
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
          ],
        ),
        {
          calendar,
          onFetch: (callIndex) => {
            if (callIndex === 0) {
              vi.setSystemTime(new Date(advanceToIso))
            }
          },
        },
      )

      const result = main()

      expect(fetch.mock.calls[3]?.[0]).toBe(
        `https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me?start_date=${startDate}&end_date=${endDate}`,
      )
      const getEventsCall = calendar.getEvents.mock.calls[0]
      expect(getEventsCall?.[0]?.getTime()).toBe(Date.parse(eventsStartUtc))
      expect(getEventsCall?.[1]?.getTime()).toBe(Date.parse(eventsEndUtc))
      expect(
        result.changes.added.map((s) => s.id).sort((a, b) => a - b),
      ).toEqual([1801, 1802])
    },
  )

  it("D27: main 成功は全確定分を days に同期差分を changes に返し JSON 往復で値と型を保持する", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
    const calendar = createFakeCalendar()
    const genres = [
      { id: 1, name: "ホール" },
      { id: 2, name: "キッチン" },
    ]

    setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 2701,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 17,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 2702,
          date: "2026-04-21",
          attending_genre_id: 2,
          start_hour: 10,
          start_minute: 0,
          end_hour: 15,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      { calendar },
    )
    main()

    setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 2700,
          date: "2026-04-05",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 13,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 2701,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 18,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 2703,
          date: "2026-04-25",
          attending_genre_id: null,
          start_hour: 11,
          start_minute: 0,
          end_hour: 16,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      { calendar },
    )

    const result = main()

    expect(result.days.map((d) => d.date)).toEqual([
      "2026-04-05",
      "2026-04-20",
      "2026-04-25",
    ])
    expect(result.changes.added.map((s) => s.id)).toEqual([2703])
    expect(result.changes.updated).toEqual([
      {
        before: {
          id: 2701,
          date: "2026-04-20",
          position: "ホール",
          startTime: { hour: 9, minute: 0 },
          endTime: { hour: 17, minute: 0 },
          restTimes: [],
        },
        after: {
          id: 2701,
          date: "2026-04-20",
          position: "ホール",
          startTime: { hour: 9, minute: 0 },
          endTime: { hour: 18, minute: 0 },
          restTimes: [],
        },
        changedFields: ["endTime"],
      },
    ])
    expect(result.changes.deleted.map((s) => s.id)).toEqual([2702])
    assertJsonSafe(result)
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result)
  })

  it("D28: tryLock が false のとき例外を送出し設定取得・通信・カレンダー操作・ロック解放を行わない", () => {
    const {
      tryLock,
      releaseLock,
      createHtmlOutputFromFile,
      fetch,
      getDefaultCalendar,
      getCalendarById,
    } = setupGasGlobals(createEmptySuccessResponses(), {
      tryLockResult: false,
    })

    expect(() => main()).toThrow()
    expect(tryLock).toHaveBeenCalledWith(1000)
    expect(createHtmlOutputFromFile).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(getDefaultCalendar).not.toHaveBeenCalled()
    expect(getCalendarById).not.toHaveBeenCalled()
    expect(releaseLock).not.toHaveBeenCalled()
  })

  it.each<{
    label: string
    settingsText?: string
    responses: () => ReturnType<typeof createResponse>[]
  }>([
    {
      label: "設定不正",
      settingsText: "{broken-settings-json",
      responses: () => createEmptySuccessResponses(),
    },
    {
      label: "認証失敗（段階1が 401）",
      responses: () => [createResponse(401)],
    },
    {
      label: "認証失敗（段階2がサインイン画面へリダイレクト）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/users/sign_in" } }),
      ],
    },
    {
      label: "企業取得失敗（500）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(500),
      ],
    },
    {
      label: "勤務取得失敗（500）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(500),
      ],
    },
    {
      label: "JSON 解析失敗（企業応答）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: "{invalid" }),
      ],
    },
    {
      label: "JSON 解析失敗（勤務応答）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, { body: "not-json" }),
      ],
    },
  ])(
    "D29: $label のとき例外を伝播しロック解放し CalendarApp に触れず既存予定も削除しない",
    ({ settingsText, responses }) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
      const existing = createFakeEvent({
        title: "シフト",
        start: new Date("2026-04-20T09:00:00+09:00"),
        end: new Date("2026-04-20T17:00:00+09:00"),
        tags: {
          managedBy: "rakusifu-gcalendar",
          shiftId: "2901",
          shiftDate: "2026-04-20",
          fingerprint: "fp",
        },
      })
      const env = setupGasGlobals(
        responses(),
        settingsText !== undefined
          ? { settingsText, calendar: createFakeCalendar([existing]) }
          : { calendar: createFakeCalendar([existing]) },
      )

      expect(() => main()).toThrow()
      expect(env.releaseLock).toHaveBeenCalledTimes(1)
      expect(env.getDefaultCalendar).not.toHaveBeenCalled()
      expect(env.getCalendarById).not.toHaveBeenCalled()
      expect(existing.deleteEvent).not.toHaveBeenCalled()
    },
  )

  it("D30: 指定カレンダーなしまたは同期 API が例外のとき main は例外を伝播しロック解放して成功結果を返さない", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))

    const missingCalEnv = setupGasGlobals(createEmptySuccessResponses(), {
      settingsText: JSON.stringify({
        rakushifu: {
          employeeCode: "dummy-e",
          password: "dummy-p",
          enterpriseCode: "dummy-org",
        },
        calendar: { calendarId: "missing@example.com" },
      }),
      calendarsById: { "missing@example.com": null },
    })
    let returnedOnMissing = false
    expect(() => {
      main()
      returnedOnMissing = true
    }).toThrow()
    expect(returnedOnMissing).toBe(false)
    expect(missingCalEnv.releaseLock).toHaveBeenCalledTimes(1)

    const apiErrEnv = setupGasGlobals(
      createShiftResponses(
        [],
        [
          {
            id: 3001,
            date: "2026-04-20",
            start_hour: 9,
            start_minute: 0,
            end_hour: 17,
            end_minute: 0,
            rest_times: [],
          },
        ],
      ),
      {
        calendar: createFakeCalendar([], { createEventThrows: true }),
      },
    )
    let returnedOnApiErr = false
    expect(() => {
      main()
      returnedOnApiErr = true
    }).toThrow()
    expect(returnedOnApiErr).toBe(false)
    expect(apiErrEnv.releaseLock).toHaveBeenCalledTimes(1)
  })
})

describe("main 同日変更と別日移動の回帰確認", () => {
  it("E03: main でロック取得失敗のとき「同期ロックを取得できません」で例外を送出し設定取得・通信・同期・解放を行わない", () => {
    const {
      tryLock,
      releaseLock,
      createHtmlOutputFromFile,
      fetch,
      getDefaultCalendar,
      getCalendarById,
    } = setupGasGlobals(createEmptySuccessResponses(), {
      tryLockResult: false,
    })

    expect(() => main()).toThrow("同期ロックを取得できません")
    expect(tryLock).toHaveBeenCalledTimes(1)
    expect(tryLock).toHaveBeenCalledWith(1000)
    expect(createHtmlOutputFromFile).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(getDefaultCalendar).not.toHaveBeenCalled()
    expect(getCalendarById).not.toHaveBeenCalled()
    expect(releaseLock).not.toHaveBeenCalled()
  })

  it.each<{
    label: string
    settingsText?: string
    responses: () => ReturnType<typeof createResponse>[]
  }>([
    {
      label: "設定読込失敗",
      settingsText: "{broken-json",
      responses: () => createEmptySuccessResponses(),
    },
    {
      label: "認証失敗（サインイン401）",
      responses: () => [createResponse(401)],
    },
    {
      label: "認証失敗（サインイン画面リダイレクト）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/users/sign_in" } }),
      ],
    },
    {
      label: "勤務取得失敗（500）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(500),
      ],
    },
    {
      label: "解析失敗（勤務応答が不正 JSON）",
      responses: () => [
        createResponse(201),
        createResponse(302, { headers: { Location: "/home" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, { body: "{invalid-schedules" }),
      ],
    },
  ])(
    "E04: ロック取得後に $label のとき同期せず例外を伝播し既存予定を削除せずロック解放する",
    ({ settingsText, responses }) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
      const existing = createFakeEvent({
        title: "シフト",
        start: new Date("2026-04-20T09:00:00+09:00"),
        end: new Date("2026-04-20T17:00:00+09:00"),
        tags: {
          managedBy: "rakusifu-gcalendar",
          shiftId: "40401",
          shiftDate: "2026-04-20",
          fingerprint: "fp",
        },
      })
      const env = setupGasGlobals(
        responses(),
        settingsText !== undefined
          ? { settingsText, calendar: createFakeCalendar([existing]) }
          : { calendar: createFakeCalendar([existing]) },
      )

      expect(() => main()).toThrow()
      expect(env.releaseLock).toHaveBeenCalledTimes(1)
      expect(env.getDefaultCalendar).not.toHaveBeenCalled()
      expect(env.getCalendarById).not.toHaveBeenCalled()
      expect(existing.deleteEvent).not.toHaveBeenCalled()
    },
  )

  it("E05: ロック取得後の同期成功時は days と changes（同日更新と別日移動を含む）を返し、同期中の例外時は例外を伝播し、いずれもロック解放する", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-15T12:00:00+09:00"))
    const calendar = createFakeCalendar()
    const genres = [{ id: 1, name: "ホール" }]

    const firstEnv = setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 40501,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 17,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 40502,
          date: "2026-04-21",
          attending_genre_id: 1,
          start_hour: 10,
          start_minute: 0,
          end_hour: 18,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      { calendar },
    )
    main()
    expect(firstEnv.releaseLock).toHaveBeenCalledTimes(1)

    const movedOldEvent = calendar.events[1]
    expect(movedOldEvent).toBeDefined()
    movedOldEvent?.setTime.mockClear()

    const secondEnv = setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 40501,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 18,
          end_minute: 0,
          rest_times: [],
        },
        {
          id: 40502,
          date: "2026-04-25",
          attending_genre_id: 1,
          start_hour: 10,
          start_minute: 0,
          end_hour: 18,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      { calendar },
    )
    const result = main()

    expect(secondEnv.releaseLock).toHaveBeenCalledTimes(1)
    expect(movedOldEvent?.setTime).not.toHaveBeenCalled()
    expect(movedOldEvent?.deleteEvent).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      days: [
        {
          date: "2026-04-20",
          schedules: [
            {
              id: 40501,
              position: "ホール",
              startTime: { hour: 9, minute: 0 },
              endTime: { hour: 18, minute: 0 },
              restTimes: [],
            },
          ],
        },
        {
          date: "2026-04-25",
          schedules: [
            {
              id: 40502,
              position: "ホール",
              startTime: { hour: 10, minute: 0 },
              endTime: { hour: 18, minute: 0 },
              restTimes: [],
            },
          ],
        },
      ],
      changes: {
        added: [
          {
            id: 40502,
            date: "2026-04-25",
            position: "ホール",
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [],
          },
        ],
        updated: [
          {
            before: {
              id: 40501,
              date: "2026-04-20",
              position: "ホール",
              startTime: { hour: 9, minute: 0 },
              endTime: { hour: 17, minute: 0 },
              restTimes: [],
            },
            after: {
              id: 40501,
              date: "2026-04-20",
              position: "ホール",
              startTime: { hour: 9, minute: 0 },
              endTime: { hour: 18, minute: 0 },
              restTimes: [],
            },
            changedFields: ["endTime"],
          },
        ],
        deleted: [
          {
            id: 40502,
            date: "2026-04-21",
            position: "ホール",
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [],
          },
        ],
      },
    })

    // 同期中の例外でもロック解放
    const syncErrEnv = setupGasGlobals(
      createShiftResponses(genres, [
        {
          id: 40503,
          date: "2026-04-20",
          attending_genre_id: 1,
          start_hour: 9,
          start_minute: 0,
          end_hour: 17,
          end_minute: 0,
          rest_times: [],
        },
      ]),
      { calendar: createFakeCalendar([], { createEventThrows: true }) },
    )
    expect(() => main()).toThrow("カレンダー書き込み失敗")
    expect(syncErrEnv.releaseLock).toHaveBeenCalledTimes(1)

    const missingCalEnv = setupGasGlobals(createEmptySuccessResponses(), {
      calendar: null,
    })
    expect(() => main()).toThrow("対象のカレンダーが見つかりません")
    expect(missingCalEnv.releaseLock).toHaveBeenCalledTimes(1)
  })
})
