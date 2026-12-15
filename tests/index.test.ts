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

    expect(fromMain).toEqual(expected)
    expect(fromMain).toEqual(fromGetSchedules)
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
    expect(result).toEqual([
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
    ])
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

    expect(result).toEqual([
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
      eventsEndUtc: "2026-05-31T15:00:00Z",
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
      eventsEndUtc: "2027-02-28T15:00:00Z",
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
      eventsEndUtc: "2027-01-31T15:00:00Z",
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
      eventsEndUtc: "2024-02-29T15:00:00Z",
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
      Date.parse("2026-04-30T15:00:00Z"),
    )
    expect(march31Event.deleteEvent).toHaveBeenCalledTimes(1)
  })
})
