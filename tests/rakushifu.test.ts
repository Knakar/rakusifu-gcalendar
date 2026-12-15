import { afterEach, describe, expect, it, vi } from "vitest"
import type { DailySchedule } from "../src/index"
import { getSchedules } from "../src/rakushifu"

const SETTINGS_JSON = JSON.stringify({
  rakushifu: {
    employeeCode: "dummy-e",
    password: "dummy-p",
    enterpriseCode: "dummy-org",
  },
})

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3"

type FetchOptions = {
  method?: string
  payload?: Record<string, unknown>
  headers?: Record<string, string>
}

function createResponse(statusCode: number, body = "") {
  return {
    getAllHeaders: vi.fn(
      (): Record<string, string | string[] | undefined> => ({}),
    ),
    getResponseCode: vi.fn(() => statusCode),
    getContentText: vi.fn(() => body),
  }
}

function setupGasGlobals(responses: ReturnType<typeof createResponse>[]) {
  const createHtmlOutputFromFile = vi.fn((_filename: string) => ({
    getContent: () => SETTINGS_JSON,
  }))
  let callIndex = 0
  const fetch = vi.fn((_url: string, _options?: FetchOptions) => {
    const response = responses[callIndex]
    callIndex += 1
    if (response === undefined) {
      throw new Error(`Unexpected UrlFetchApp.fetch call #${callIndex}`)
    }
    return response
  })

  vi.stubGlobal("HtmlService", { createHtmlOutputFromFile })
  vi.stubGlobal("UrlFetchApp", { fetch })

  return { createHtmlOutputFromFile, fetch }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("getSchedules", () => {
  it.each([
    {
      id: "D1",
      label: "通常月、翌月は30日まで",
      now: "2026-05-15T12:00:00+09:00",
      startDate: "2026-05-01",
      endDate: "2026-06-30",
    },
    {
      id: "D2",
      label: "翌月が翌年",
      now: "2026-12-31T23:59:00+09:00",
      startDate: "2026-12-01",
      endDate: "2027-01-31",
    },
    {
      id: "D3",
      label: "UTC では前年、平年の2月",
      now: "2026-01-01T00:00:00+09:00",
      startDate: "2026-01-01",
      endDate: "2026-02-28",
    },
    {
      id: "D4",
      label: "うるう年の2月",
      now: "2028-01-31T12:00:00+09:00",
      startDate: "2028-01-01",
      endDate: "2028-02-29",
    },
  ])("$id: $label ($now)", ({ now, startDate, endDate }) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(now))
    const { fetch } = setupGasGlobals([
      createResponse(200),
      createResponse(200, JSON.stringify({ user_submit_terms: [] })),
    ])

    getSchedules()

    expect(fetch).toHaveBeenCalledTimes(2)
    const secondCall = fetch.mock.calls[1]
    expect(secondCall?.[1]?.payload).toEqual({
      start_date: startDate,
      end_date: endDate,
    })
  })

  it("R1: 設定を読み込み、サインイン後に確定シフトを取得する", () => {
    const { createHtmlOutputFromFile, fetch } = setupGasGlobals([
      createResponse(200),
      createResponse(200, JSON.stringify({ user_submit_terms: [] })),
    ])

    getSchedules()

    expect(createHtmlOutputFromFile).toHaveBeenCalledTimes(1)
    expect(createHtmlOutputFromFile).toHaveBeenCalledWith("settings")
    expect(fetch).toHaveBeenCalledTimes(2)

    const signInCall = fetch.mock.calls[0]
    expect(signInCall?.[0]).toBe(
      "https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser",
    )
    expect(signInCall?.[1]?.method).toBe("post")
    expect(signInCall?.[1]?.payload).toEqual({
      employee_code: "dummy-e",
      password: "dummy-p",
      enterprise_code: "dummy-org",
    })
    expect(signInCall?.[1]?.headers?.["User-Agent"]).toBe(USER_AGENT)

    const scheduleCall = fetch.mock.calls[1]
    expect(scheduleCall?.[0]).toBe(
      "https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me",
    )
    expect(scheduleCall?.[1]?.method).toBe("get")
    expect(scheduleCall?.[1]?.payload).toEqual({
      start_date: expect.any(String),
      end_date: expect.any(String),
    })
    expect(scheduleCall?.[1]?.headers?.["User-Agent"]).toBe(USER_AGENT)
  })

  it("R2: サインインが非200ならエラーを送出し2回目を呼ばない", () => {
    const { fetch } = setupGasGlobals([createResponse(401)])

    expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("R3: サインインが200で取得が非200ならエラーを送出し本文を解析しない", () => {
    const scheduleResponse = createResponse(500, "{invalid json")
    const { fetch } = setupGasGlobals([createResponse(200), scheduleResponse])

    expect(() => getSchedules()).toThrow(new Error("スケジュール取得失敗"))
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(scheduleResponse.getContentText).not.toHaveBeenCalled()
  })

  it("R4: 取得が200で期間が空なら空配列を返す", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(200, JSON.stringify({ user_submit_terms: [] })),
    ])

    const result: DailySchedule[] = getSchedules()
    expect(result).toEqual([])
  })

  it("R4: 取得が200で全期間の schedules が空なら空配列を返す", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(
        200,
        JSON.stringify({
          user_submit_terms: [{ schedules: [] }, { schedules: [] }],
        }),
      ),
    ])

    const result: DailySchedule[] = getSchedules()
    expect(result).toEqual([])
  })

  it("R5: 複数期間にまたがる日付を初出順かつ入力順でまとめる", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(
        200,
        JSON.stringify({
          user_submit_terms: [
            {
              schedules: [
                {
                  date: "2026-05-10",
                  start_hour: 9,
                  start_minute: 0,
                  end_hour: 12,
                  end_minute: 0,
                  rest_times: [],
                },
                {
                  date: "2026-05-03",
                  start_hour: 10,
                  start_minute: 0,
                  end_hour: 15,
                  end_minute: 0,
                  rest_times: [],
                },
              ],
            },
            {
              schedules: [
                {
                  date: "2026-05-10",
                  start_hour: 13,
                  start_minute: 0,
                  end_hour: 17,
                  end_minute: 0,
                  rest_times: [],
                },
              ],
            },
          ],
        }),
      ),
    ])

    const expected: DailySchedule[] = [
      {
        date: "2026-05-10",
        schedules: [
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 12, minute: 0 },
            restTimes: [],
          },
          {
            startTime: { hour: 13, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
      {
        date: "2026-05-03",
        schedules: [
          {
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(getSchedules()).toEqual(expected)
  })

  it("R6: 勤務の開始・終了時刻を startTime と endTime に変換する", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(
        200,
        JSON.stringify({
          user_submit_terms: [
            {
              schedules: [
                {
                  date: "2026-05-15",
                  start_hour: 9,
                  start_minute: 5,
                  end_hour: 17,
                  end_minute: 30,
                  rest_times: [],
                },
              ],
            },
          ],
        }),
      ),
    ])

    const expected: DailySchedule[] = [
      {
        date: "2026-05-15",
        schedules: [
          {
            startTime: { hour: 9, minute: 5 },
            endTime: { hour: 17, minute: 30 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(getSchedules()).toEqual(expected)
  })

  it("R7: rest_times の複数休憩を入力順で restTimes に変換する", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(
        200,
        JSON.stringify({
          user_submit_terms: [
            {
              schedules: [
                {
                  date: "2026-05-15",
                  start_hour: 9,
                  start_minute: 0,
                  end_hour: 18,
                  end_minute: 0,
                  rest_times: [
                    {
                      start_hour: 12,
                      start_minute: 0,
                      end_hour: 12,
                      end_minute: 45,
                    },
                    {
                      start_hour: 15,
                      start_minute: 15,
                      end_hour: 15,
                      end_minute: 30,
                    },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    ])

    const expected: DailySchedule[] = [
      {
        date: "2026-05-15",
        schedules: [
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [
              {
                startTime: { hour: 12, minute: 0 },
                endTime: { hour: 12, minute: 45 },
              },
              {
                startTime: { hour: 15, minute: 15 },
                endTime: { hour: 15, minute: 30 },
              },
            ],
          },
        ],
      },
    ]

    expect(getSchedules()).toEqual(expected)
  })

  it("R8: rest_times が null でも勤務を残し restTimes を空配列にする", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(
        200,
        JSON.stringify({
          user_submit_terms: [
            {
              schedules: [
                {
                  date: "2026-05-15",
                  start_hour: 9,
                  start_minute: 0,
                  end_hour: 17,
                  end_minute: 0,
                  rest_times: null,
                },
              ],
            },
          ],
        }),
      ),
    ])

    const expected: DailySchedule[] = [
      {
        date: "2026-05-15",
        schedules: [
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(getSchedules()).toEqual(expected)
  })

  it("R8: rest_times が空配列でも勤務を残し restTimes を空配列にする", () => {
    setupGasGlobals([
      createResponse(200),
      createResponse(
        200,
        JSON.stringify({
          user_submit_terms: [
            {
              schedules: [
                {
                  date: "2026-05-15",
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
      ),
    ])

    const expected: DailySchedule[] = [
      {
        date: "2026-05-15",
        schedules: [
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(getSchedules()).toEqual(expected)
  })
})
