import { afterEach, describe, expect, it, vi } from "vitest"
import { main } from "../src/index"
import type { DailySchedule, WorkSchedule } from "../src/index"

const SETTINGS_JSON = JSON.stringify({
  rakushifu: {
    employeeCode: "dummy-e",
    password: "dummy-p",
    enterpriseCode: "dummy-org",
  },
})

type HeadersMap = Record<string, string | string[] | undefined>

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

function setupGasGlobals(responses: ReturnType<typeof createResponse>[]) {
  const createHtmlOutputFromFile = vi.fn((_filename: string) => ({
    getContent: () => SETTINGS_JSON,
  }))
  let callIndex = 0
  const fetch = vi.fn(() => {
    const response = responses[callIndex]
    callIndex += 1
    if (response === undefined) {
      throw new Error(`Unexpected UrlFetchApp.fetch call #${callIndex}`)
    }
    return response
  })

  vi.stubGlobal("HtmlService", { createHtmlOutputFromFile })
  vi.stubGlobal("UrlFetchApp", { fetch })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("main", () => {
  it("G01: main は getSchedules の戻り値をそのまま返す", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
    setupGasGlobals([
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
      createResponse(200, {
        body: JSON.stringify({
          user_submit_terms: [
            {
              schedules: [
                {
                  date: "2026-04-20",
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
              ],
            },
          ],
        }),
      }),
    ])

    const expectedWork: WorkSchedule = {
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
    ]

    expect(main()).toEqual(expected)
  })

  it("G01: main は取得時の例外を呼び出し元へ伝える", () => {
    setupGasGlobals([createResponse(401)])

    expect(() => main()).toThrow(new Error("サインイン失敗"))
  })
})
