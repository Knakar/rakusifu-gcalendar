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

const SIGN_IN_URL =
  "https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser"
const AUTH_URL =
  "https://dummy-org.enterprise.rakushifu.com/authenticated_users?role=staff&enterprise_code=dummy-org"
const SCHEDULES_BASE_URL =
  "https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me"
const ACCEPT_HEADER = "application/json, text/plain, */*"
const REFERER_HEADER = "https://accounts.rakushifu.com/"
const EMPTY_SCHEDULES_JSON = JSON.stringify({ user_submit_terms: [] })

type HeadersMap = Record<string, string | string[] | undefined>

type FetchOptions = {
  method?: string
  contentType?: string
  payload?: string | Record<string, unknown>
  headers?: Record<string, string>
  muteHttpExceptions?: boolean
  followRedirects?: boolean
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
    settingsJson?: string
    onCall?: (
      callIndex: number,
      url: string,
      fetchOptions?: FetchOptions,
    ) => void
  },
) {
  const settingsJson = options?.settingsJson ?? SETTINGS_JSON
  const createHtmlOutputFromFile = vi.fn((_filename: string) => ({
    getContent: () => settingsJson,
  }))
  let callIndex = 0
  const fetch = vi.fn((url: string, fetchOptions?: FetchOptions) => {
    const currentIndex = callIndex
    callIndex += 1
    options?.onCall?.(currentIndex, url, fetchOptions)
    const response = responses[currentIndex]
    if (response === undefined) {
      throw new Error(`Unexpected UrlFetchApp.fetch call #${callIndex}`)
    }
    return response
  })

  vi.stubGlobal("HtmlService", { createHtmlOutputFromFile })
  vi.stubGlobal("UrlFetchApp", { fetch })

  return { createHtmlOutputFromFile, fetch }
}

function parseCookiePairs(cookieHeader: string | undefined): string[] {
  if (cookieHeader === undefined || cookieHeader === "") {
    return []
  }
  return cookieHeader.split("; ")
}

function expectCommonFetchOptions(options: FetchOptions | undefined) {
  expect(options?.muteHttpExceptions).toBe(true)
  expect(options?.followRedirects).toBe(false)
  const userAgent = options?.headers?.["User-Agent"]
  expect(typeof userAgent).toBe("string")
  expect(userAgent?.trim().length).toBeGreaterThan(0)
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("getSchedules", () => {
  it("A01: settings を読み設定値を使って①を送り、前回の Cookie を持ち越さない", () => {
    const { createHtmlOutputFromFile, fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "Set-Cookie": "prev_shared=1; Domain=.rakushifu.com; Path=/",
        },
      }),
      createResponse(302, {
        headers: {
          Location: "/staff",
          "Set-Cookie": "prev_session=2; Path=/",
        },
      }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      createResponse(201, {
        headers: {
          "Set-Cookie": "next_shared=3; Domain=.rakushifu.com; Path=/",
        },
      }),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(createHtmlOutputFromFile).toHaveBeenCalledTimes(1)
    expect(createHtmlOutputFromFile).toHaveBeenCalledWith("settings")

    const firstSignIn = fetch.mock.calls[0]
    expect(firstSignIn?.[0]).toBe(SIGN_IN_URL)
    expect(firstSignIn?.[1]?.method).toBe("post")
    expect(firstSignIn?.[1]?.contentType).toBe("application/json")
    expectCommonFetchOptions(firstSignIn?.[1])
    expect(firstSignIn?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)
    expect(firstSignIn?.[1]?.headers?.["Referer"]).toBe(REFERER_HEADER)
    const payload = firstSignIn?.[1]?.payload
    expect(typeof payload).toBe("string")
    expect(JSON.parse(typeof payload === "string" ? payload : "")).toEqual({
      employee_code: "dummy-e",
      password: "dummy-p",
      enterprise_code: "dummy-org",
    })

    getSchedules()

    expect(createHtmlOutputFromFile).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledTimes(6)

    const secondRunSignIn = fetch.mock.calls[3]
    const secondRunAuth = fetch.mock.calls[4]
    const secondRunSchedules = fetch.mock.calls[5]
    expect(parseCookiePairs(secondRunSignIn?.[1]?.headers?.["Cookie"])).toEqual(
      [],
    )
    expect(parseCookiePairs(secondRunAuth?.[1]?.headers?.["Cookie"])).toEqual([
      "next_shared=3",
    ])
    expect(
      parseCookiePairs(secondRunSchedules?.[1]?.headers?.["Cookie"]),
    ).toEqual(["next_shared=3"])
  })

  it.each([201, 200])(
    "A02: ①が %i のとき①の Cookie を保存し②へ進む",
    (statusCode) => {
      const { fetch } = setupGasGlobals([
        createResponse(statusCode, {
          headers: {
            "Set-Cookie": "shared=ok; Domain=.rakushifu.com; Path=/",
          },
        }),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ])

      getSchedules()

      expect(fetch).toHaveBeenCalledTimes(3)
      const authCall = fetch.mock.calls[1]
      expect(authCall?.[0]).toBe(AUTH_URL)
      expect(authCall?.[1]?.method).toBe("get")
      expect(authCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(authCall?.[1])
      expect(authCall?.[1]?.headers?.["Referer"]).toBe(REFERER_HEADER)
      expect(parseCookiePairs(authCall?.[1]?.headers?.["Cookie"])).toEqual([
        "shared=ok",
      ])
    },
  )

  it("A02: ②の URL で enterprise_code を encodeURIComponent する", () => {
    const encodedSettings = JSON.stringify({
      rakushifu: {
        employeeCode: "dummy-e",
        password: "dummy-p",
        enterpriseCode: "dummy&org",
      },
    })
    const { fetch } = setupGasGlobals(
      [
        createResponse(201, {
          headers: {
            "Set-Cookie": "shared=ok; Domain=.rakushifu.com; Path=/",
          },
        }),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ],
      { settingsJson: encodedSettings },
    )

    getSchedules()

    const authCall = fetch.mock.calls[1]
    expect(authCall?.[0]).toBe(
      "https://dummy&org.enterprise.rakushifu.com/authenticated_users?role=staff&enterprise_code=dummy%26org",
    )
  })

  it.each([204, 302, 401, 500])(
    "A03: ①が %i のとき「サインイン失敗」を送出し通信は①のみ",
    (statusCode) => {
      const { fetch } = setupGasGlobals([createResponse(statusCode)])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(1)
    },
  )

  it("C01: ①の Set-Cookie が配列、②の Set-Cookie が単一文字列のとき属性を除き name=value を連結して送る", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "Set-Cookie": [
            "a=1; Domain=.rakushifu.com; Path=/; HttpOnly",
            "b=2; Domain=.rakushifu.com; Path=/; Secure; SameSite=Lax",
          ],
        },
      }),
      createResponse(302, {
        headers: {
          Location: "/staff",
          "Set-Cookie": "c=3; Path=/; HttpOnly; Secure",
        },
      }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    const authCookies = parseCookiePairs(
      fetch.mock.calls[1]?.[1]?.headers?.["Cookie"],
    )
    expect(authCookies.slice().sort()).toEqual(["a=1", "b=2"])

    const scheduleCookies = parseCookiePairs(
      fetch.mock.calls[2]?.[1]?.headers?.["Cookie"],
    )
    expect(scheduleCookies.slice().sort()).toEqual(["a=1", "b=2", "c=3"])
  })

  it("C01: ①または②のヘッダーキーが sEt-CoOkIe（単一文字列・配列）でも大文字小文字を区別せず取り込む", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "sEt-CoOkIe": "a=1; Domain=.rakushifu.com; Path=/; HttpOnly",
        },
      }),
      createResponse(302, {
        headers: {
          Location: "/staff",
          "sEt-CoOkIe": [
            "b=2; Path=/; Secure",
            "c=3; Path=/; SameSite=Strict",
          ],
        },
      }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    const authCookies = parseCookiePairs(
      fetch.mock.calls[1]?.[1]?.headers?.["Cookie"],
    )
    expect(authCookies.slice().sort()).toEqual(["a=1"])

    const scheduleCookies = parseCookiePairs(
      fetch.mock.calls[2]?.[1]?.headers?.["Cookie"],
    )
    expect(scheduleCookies.slice().sort()).toEqual(["a=1", "b=2", "c=3"])
  })

  it("C02: ①で受けた共有 Cookie の値（%エンコードや複数の等号）をデコード・切り詰めせず②と③へそのまま送る", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "Set-Cookie": "shared=x%2By%3D==; Domain=.rakushifu.com; Path=/",
        },
      }),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(
      parseCookiePairs(fetch.mock.calls[1]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["shared=x%2By%3D=="])
    expect(
      parseCookiePairs(fetch.mock.calls[2]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["shared=x%2By%3D=="])
  })

  it("C03: ①で Domain なしの Cookie または企業ホストに一致しない Domain の Cookie は②にも③にも送らない", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "Set-Cookie": [
            "host_only=1; Path=/",
            "other_sub=2; Domain=other.enterprise.rakushifu.com; Path=/",
            "other_domain=3; Domain=.example.com; Path=/",
            "partial_label=4; Domain=shifu.com; Path=/",
          ],
        },
      }),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(
      parseCookiePairs(fetch.mock.calls[1]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
    expect(
      parseCookiePairs(fetch.mock.calls[2]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
  })

  it("C04: ①の共有 Cookie に Path=/ajax を指定すると②には送らず③には送り、Path=/ajax2 はどちらにも送らない", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "Set-Cookie": [
            "ajax_only=1; Domain=.rakushifu.com; Path=/ajax",
            "ajax2_only=2; Domain=.rakushifu.com; Path=/ajax2",
          ],
        },
      }),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(
      parseCookiePairs(fetch.mock.calls[1]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
    expect(
      parseCookiePairs(fetch.mock.calls[2]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["ajax_only=1"])
  })

  it.each(["Location", "location"])(
    "A04: ②が 302 でサインイン画面以外の %s を返すとき転送先を取得せず②の Cookie と①の共有 Cookie を③に共存させる",
    (locationHeaderKey) => {
      const { fetch } = setupGasGlobals([
        createResponse(201, {
          headers: {
            "Set-Cookie": "shared=abc; Domain=.rakushifu.com; Path=/",
          },
        }),
        createResponse(302, {
          headers: {
            [locationHeaderKey]: "/staff",
            "Set-Cookie": "_Rakushifu_session=fake; Path=/",
          },
        }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ])

      getSchedules()

      expect(fetch).toHaveBeenCalledTimes(3)
      const scheduleCall = fetch.mock.calls[2]
      expect(scheduleCall?.[0]).toMatch(
        /^https:\/\/dummy-org\.enterprise\.rakushifu\.com\/ajax\/staff\/v2\/schedules\/confirmed\/me\?start_date=\d{4}-\d{2}-\d{2}&end_date=\d{4}-\d{2}-\d{2}$/,
      )
      expect(scheduleCall?.[1]?.method).toBe("get")
      expect(scheduleCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(scheduleCall?.[1])
      expect(scheduleCall?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)
      const scheduleCookies = parseCookiePairs(
        scheduleCall?.[1]?.headers?.["Cookie"],
      )
      expect(scheduleCookies.slice().sort()).toEqual([
        "_Rakushifu_session=fake",
        "shared=abc",
      ])
    },
  )

  it.each([200, 301, 403, 500])(
    "A05: ②が %i のとき「サインイン失敗」を送出し③を送らない",
    (statusCode) => {
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(statusCode, { headers: { Location: "/staff" } }),
      ])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    { headerKey: "Location", location: "/users/sign_in" },
    { headerKey: "Location", location: "/sign-in" },
    { headerKey: "Location", location: "/users/sign_in?redirect=/staff" },
    { headerKey: "Location", location: "/sign-in?from=app" },
    {
      headerKey: "Location",
      location: "https://dummy-org.enterprise.rakushifu.com/users/sign_in",
    },
    {
      headerKey: "Location",
      location: "https://accounts.rakushifu.com/sign-in?next=%2Fstaff",
    },
    { headerKey: "location", location: "/users/sign_in" },
  ])(
    "A06: ②が 302 で $headerKey=$location のとき「サインイン失敗」を送出し③を送らない",
    ({ headerKey, location }) => {
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { [headerKey]: location } }),
      ])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )

  it.each<{ label: string; headers: HeadersMap }>([
    { label: "ヘッダーなし", headers: {} },
    { label: "Location が undefined", headers: { Location: undefined } },
  ])(
    "A07: ②が 302 で Location ヘッダーが欠落（$label）のとき「サインイン失敗」を送出し③を送らない",
    ({ headers }) => {
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers }),
      ])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )

  it("A08: ②が 302 で Location が空文字列のとき「サインイン失敗」を送出し③を送らない", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201),
      createResponse(302, { headers: { Location: "" } }),
    ])

    expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    {
      id: "D01",
      label: "②成功時点が 2026-03-31T14:59:59Z（東京の3月31日）",
      now: "2026-03-31T14:59:59Z",
      startDate: "2026-03-01",
      endDate: "2026-04-30",
    },
    {
      id: "D02",
      label: "②成功時点が 2026-03-31T15:00:00Z（東京の4月1日）",
      now: "2026-03-31T15:00:00Z",
      startDate: "2026-04-01",
      endDate: "2026-05-31",
    },
    {
      id: "D03",
      label: "東京の 2026 年12月",
      now: "2026-12-15T12:00:00+09:00",
      startDate: "2026-12-01",
      endDate: "2027-01-31",
    },
    {
      id: "D04",
      label: "東京の 2025 年1月（平年2月）",
      now: "2025-01-15T12:00:00+09:00",
      startDate: "2025-01-01",
      endDate: "2025-02-28",
    },
    {
      id: "D05",
      label: "東京の 2024 年1月（うるう年2月）",
      now: "2024-01-15T12:00:00+09:00",
      startDate: "2024-01-01",
      endDate: "2024-02-29",
    },
  ])(
    "$id: $label のとき③の期間は $startDate ～ $endDate",
    ({ now, startDate, endDate }) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(now))
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ])

      getSchedules()

      expect(fetch).toHaveBeenCalledTimes(3)
      expect(fetch.mock.calls[2]?.[0]).toBe(
        `${SCHEDULES_BASE_URL}?start_date=${startDate}&end_date=${endDate}`,
      )
    },
  )

  it("D02: ①の時点が前月でも②成功時点が 2026-03-31T15:00:00Z なら 2026-04-01 ～ 2026-05-31 を使う", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-03-31T14:59:59Z"))
    const { fetch } = setupGasGlobals(
      [
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ],
      {
        onCall: (callIndex) => {
          if (callIndex === 1) {
            vi.setSystemTime(new Date("2026-03-31T15:00:00Z"))
          }
        },
      },
    )

    getSchedules()

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls[2]?.[0]).toBe(
      `${SCHEDULES_BASE_URL}?start_date=2026-04-01&end_date=2026-05-31`,
    )
  })

  it("F01: ③が 200 のとき本文を JSON として読み parseSchedules の結果を返し通信は計3回", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
    const apiBody = JSON.stringify({
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-15",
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
              date: "2026-04-16",
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              off: true,
            },
          ],
        },
      ],
    })
    const { fetch } = setupGasGlobals([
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
      createResponse(200, { body: apiBody }),
    ])

    const result: DailySchedule[] = getSchedules()

    expect(fetch).toHaveBeenCalledTimes(3)
    const scheduleCall = fetch.mock.calls[2]
    expect(scheduleCall?.[0]).toBe(
      `${SCHEDULES_BASE_URL}?start_date=2026-04-01&end_date=2026-05-31`,
    )
    expect(scheduleCall?.[1]?.method).toBe("get")
    expect(scheduleCall?.[1]?.payload).toBeUndefined()
    expectCommonFetchOptions(scheduleCall?.[1])
    expect(scheduleCall?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)

    expect(result).toEqual([
      {
        date: "2026-04-15",
        schedules: [
          {
            startTime: { hour: 9, minute: 30 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [
              {
                startTime: { hour: 12, minute: 0 },
                endTime: { hour: 12, minute: 45 },
              },
            ],
          },
        ],
      },
    ])
  })

  it.each([201, 302, 500])(
    "F02: ③が %i のとき getContentText を呼ばず「スケジュール取得失敗」を送出する",
    (statusCode) => {
      const scheduleResponse = createResponse(statusCode, {
        body: "{invalid json",
      })
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        scheduleResponse,
      ])

      expect(() => getSchedules()).toThrow(new Error("スケジュール取得失敗"))
      expect(fetch).toHaveBeenCalledTimes(3)
      expect(scheduleResponse.getContentText).not.toHaveBeenCalled()
    },
  )
})
