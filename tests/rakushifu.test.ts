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
const COMPANY_URL =
  "https://dummy-org.enterprise.rakushifu.com/typed/v1/ajax/common/root/company"
const SCHEDULES_BASE_URL =
  "https://dummy-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me"
const USER_AGENT_HEADER =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3"
const ACCEPT_HEADER = "application/json, text/plain, */*"
const REFERER_HEADER = "https://accounts.rakushifu.com/"
const EMPTY_COMPANY_JSON = JSON.stringify({ genres: [] })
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
  expect(options?.headers?.["User-Agent"]).toBe(USER_AGENT_HEADER)
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("getSchedules", () => {
  it("A01: settings を読み設定値を使って段階1を送り、前回の Cookie を持ち越さない", () => {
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
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      createResponse(201, {
        headers: {
          "Set-Cookie": "next_shared=3; Domain=.rakushifu.com; Path=/",
        },
      }),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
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
    expect(fetch).toHaveBeenCalledTimes(8)

    const secondRunSignIn = fetch.mock.calls[4]
    const secondRunAuth = fetch.mock.calls[5]
    const secondRunCompany = fetch.mock.calls[6]
    const secondRunSchedules = fetch.mock.calls[7]
    expect(parseCookiePairs(secondRunSignIn?.[1]?.headers?.["Cookie"])).toEqual(
      [],
    )
    expect(parseCookiePairs(secondRunAuth?.[1]?.headers?.["Cookie"])).toEqual([
      "next_shared=3",
    ])
    expect(
      parseCookiePairs(secondRunCompany?.[1]?.headers?.["Cookie"]),
    ).toEqual(["next_shared=3"])
    expect(
      parseCookiePairs(secondRunSchedules?.[1]?.headers?.["Cookie"]),
    ).toEqual(["next_shared=3"])
  })

  it.each([201, 200])(
    "F01: 段階1が %i、段階2が有効な302のとき同じセッションで企業マスタを1回呼び成功後に確定シフトを呼ぶ（複数シフトでも取得回数は同じ）",
    (statusCode) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
      const companyBody = JSON.stringify({
        genres: [
          { id: 1, name: "ホール" },
          { id: 2, name: "キッチン" },
        ],
      })
      const schedulesBody = JSON.stringify({
        user_submit_terms: [
          {
            schedules: [
              {
                id: 101,
                date: "2026-04-15",
                attending_genre_id: 1,
                belonging_genre_id: 2,
                start_hour: 9,
                start_minute: 0,
                end_hour: 13,
                end_minute: 0,
                rest_times: [],
              },
              {
                id: 102,
                date: "2026-04-15",
                attending_genre_id: 2,
                belonging_genre_id: 1,
                start_hour: 14,
                start_minute: 0,
                end_hour: 18,
                end_minute: 0,
                rest_times: [],
              },
            ],
          },
          {
            schedules: [
              {
                id: 103,
                date: "2026-04-20",
                attending_genre_id: 1,
                start_hour: 10,
                start_minute: 0,
                end_hour: 15,
                end_minute: 0,
                rest_times: [],
              },
            ],
          },
        ],
      })

      const { fetch } = setupGasGlobals([
        createResponse(statusCode, {
          headers: {
            "Set-Cookie": "a=one; Domain=.rakushifu.com; Path=/",
          },
        }),
        createResponse(302, {
          headers: {
            Location: "/home",
            "Set-Cookie": "s=two; Path=/",
          },
        }),
        createResponse(200, { body: companyBody }),
        createResponse(200, { body: schedulesBody }),
      ])

      const result = getSchedules()

      expect(fetch).toHaveBeenCalledTimes(4)

      const authCall = fetch.mock.calls[1]
      expect(authCall?.[0]).toBe(AUTH_URL)
      expect(authCall?.[1]?.method).toBe("get")
      expect(authCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(authCall?.[1])
      expect(authCall?.[1]?.headers?.["Referer"]).toBe(REFERER_HEADER)
      expect(parseCookiePairs(authCall?.[1]?.headers?.["Cookie"])).toEqual([
        "a=one",
      ])

      const companyCall = fetch.mock.calls[2]
      expect(companyCall?.[0]).toBe(COMPANY_URL)
      expect(companyCall?.[1]?.method).toBe("get")
      expect(companyCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(companyCall?.[1])
      expect(companyCall?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)
      expect(
        parseCookiePairs(companyCall?.[1]?.headers?.["Cookie"]).slice().sort(),
      ).toEqual(["a=one", "s=two"])

      const scheduleCall = fetch.mock.calls[3]
      expect(scheduleCall?.[0]).toBe(
        `${SCHEDULES_BASE_URL}?start_date=2026-04-01&end_date=2026-05-31`,
      )
      expect(scheduleCall?.[1]?.method).toBe("get")
      expect(scheduleCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(scheduleCall?.[1])
      expect(scheduleCall?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)
      expect(
        parseCookiePairs(scheduleCall?.[1]?.headers?.["Cookie"]).slice().sort(),
      ).toEqual(["a=one", "s=two"])

      expect(result).toHaveLength(2)
      expect(result[0]?.schedules).toHaveLength(2)
      expect(result[1]?.schedules).toHaveLength(1)
    },
  )

  it("A02: 段階2の URL で enterprise_code を encodeURIComponent する", () => {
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
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ],
      { settingsJson: encodedSettings },
    )

    getSchedules()

    expect(fetch).toHaveBeenCalledTimes(4)
    const authCall = fetch.mock.calls[1]
    expect(authCall?.[0]).toBe(
      "https://dummy&org.enterprise.rakushifu.com/authenticated_users?role=staff&enterprise_code=dummy%26org",
    )
  })

  it.each([204, 302, 401, 500])(
    "F02 (A03): 段階1が %i のとき「サインイン失敗」を送出し後続の通信をしない",
    (statusCode) => {
      const { fetch } = setupGasGlobals([createResponse(statusCode)])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(1)
    },
  )

  it.each([200, 301, 403, 500])(
    "F02 (A05): 段階2が %i のとき「サインイン失敗」を送出し後続の通信をしない",
    (statusCode) => {
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(statusCode, { headers: { Location: "/staff" } }),
      ])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )

  it("C01: 段階1の Set-Cookie が配列、段階2の Set-Cookie が単一文字列のとき属性を除き name=value を連結して段階3・4へ送る", () => {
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
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    const authCookies = parseCookiePairs(
      fetch.mock.calls[1]?.[1]?.headers?.["Cookie"],
    )
    expect(authCookies.slice().sort()).toEqual(["a=1", "b=2"])

    const companyCookies = parseCookiePairs(
      fetch.mock.calls[2]?.[1]?.headers?.["Cookie"],
    )
    expect(companyCookies.slice().sort()).toEqual(["a=1", "b=2", "c=3"])

    const scheduleCookies = parseCookiePairs(
      fetch.mock.calls[3]?.[1]?.headers?.["Cookie"],
    )
    expect(scheduleCookies.slice().sort()).toEqual(["a=1", "b=2", "c=3"])
  })

  it("C01: 段階1または段階2のヘッダーキーが sEt-CoOkIe（単一文字列・配列）でも大文字小文字を区別せず取り込む", () => {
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
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    const authCookies = parseCookiePairs(
      fetch.mock.calls[1]?.[1]?.headers?.["Cookie"],
    )
    expect(authCookies.slice().sort()).toEqual(["a=1"])

    const companyCookies = parseCookiePairs(
      fetch.mock.calls[2]?.[1]?.headers?.["Cookie"],
    )
    expect(companyCookies.slice().sort()).toEqual(["a=1", "b=2", "c=3"])

    const scheduleCookies = parseCookiePairs(
      fetch.mock.calls[3]?.[1]?.headers?.["Cookie"],
    )
    expect(scheduleCookies.slice().sort()).toEqual(["a=1", "b=2", "c=3"])
  })

  it("C02: 段階1で受けた共有 Cookie の値（%エンコードや複数の等号）をデコード・切り詰めせず段階2・3・4へそのまま送る", () => {
    const { fetch } = setupGasGlobals([
      createResponse(201, {
        headers: {
          "Set-Cookie": "shared=x%2By%3D==; Domain=.rakushifu.com; Path=/",
        },
      }),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(
      parseCookiePairs(fetch.mock.calls[1]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["shared=x%2By%3D=="])
    expect(
      parseCookiePairs(fetch.mock.calls[2]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["shared=x%2By%3D=="])
    expect(
      parseCookiePairs(fetch.mock.calls[3]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["shared=x%2By%3D=="])
  })

  it("C03: 段階1で Domain なしの Cookie または企業ホストに一致しない Domain の Cookie は段階2・3・4に送らない", () => {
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
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(
      parseCookiePairs(fetch.mock.calls[1]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
    expect(
      parseCookiePairs(fetch.mock.calls[2]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
    expect(
      parseCookiePairs(fetch.mock.calls[3]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
  })

  it("C04: 段階1の共有 Cookie に Path=/ajax を指定すると段階2・3には送らず段階4には送り、Path=/ajax2 はどれにも送らない", () => {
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
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(
      parseCookiePairs(fetch.mock.calls[1]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
    expect(
      parseCookiePairs(fetch.mock.calls[2]?.[1]?.headers?.["Cookie"]),
    ).toEqual([])
    expect(
      parseCookiePairs(fetch.mock.calls[3]?.[1]?.headers?.["Cookie"]),
    ).toEqual(["ajax_only=1"])
  })

  it.each(["Location", "location"])(
    "A04: 段階2が 302 でサインイン画面以外の %s を返すとき転送先を取得せず段階2と段階1の Cookie を段階3・4に共存させる",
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
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ])

      getSchedules()

      expect(fetch).toHaveBeenCalledTimes(4)

      const companyCall = fetch.mock.calls[2]
      expect(companyCall?.[0]).toBe(COMPANY_URL)
      expect(companyCall?.[1]?.method).toBe("get")
      expect(companyCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(companyCall?.[1])
      expect(companyCall?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)
      expect(
        parseCookiePairs(companyCall?.[1]?.headers?.["Cookie"]).slice().sort(),
      ).toEqual(["_Rakushifu_session=fake", "shared=abc"])

      const scheduleCall = fetch.mock.calls[3]
      expect(scheduleCall?.[0]).toMatch(
        /^https:\/\/dummy-org\.enterprise\.rakushifu\.com\/ajax\/staff\/v2\/schedules\/confirmed\/me\?start_date=\d{4}-\d{2}-\d{2}&end_date=\d{4}-\d{2}-\d{2}$/,
      )
      expect(scheduleCall?.[1]?.method).toBe("get")
      expect(scheduleCall?.[1]?.payload).toBeUndefined()
      expectCommonFetchOptions(scheduleCall?.[1])
      expect(scheduleCall?.[1]?.headers?.["Accept"]).toBe(ACCEPT_HEADER)
      expect(
        parseCookiePairs(scheduleCall?.[1]?.headers?.["Cookie"]).slice().sort(),
      ).toEqual(["_Rakushifu_session=fake", "shared=abc"])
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
    "F03 (A06): 段階2が 302 で $headerKey=$location のとき「サインイン失敗」を送出し企業マスタ以降は呼ばない",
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
    { label: "Location が文字列配列", headers: { Location: ["/staff"] } },
  ])(
    "F03 (A07): 段階2が 302 で Location が文字列でない（$label）とき「サインイン失敗」を送出し企業マスタ以降は呼ばない",
    ({ headers }) => {
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers }),
      ])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    { label: "空文字列", location: "" },
    { label: "半角空白のみ", location: "   " },
    { label: "タブと改行のみ", location: "\t\n " },
  ])(
    "F03 (A08): 段階2が 302 で Location が空白除去後に空（$label）のとき「サインイン失敗」を送出し企業マスタ以降は呼ばない",
    ({ location }) => {
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { Location: location } }),
      ])

      expect(() => getSchedules()).toThrow(new Error("サインイン失敗"))
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )

  it.each([201, 302, 500])(
    "F04: 企業マスタが %i のとき getContentText を呼ばず「企業情報取得失敗」を送出し確定シフトを取得しない",
    (statusCode) => {
      const companyResponse = createResponse(statusCode, {
        body: "{invalid json",
      })
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        companyResponse,
      ])

      expect(() => getSchedules()).toThrow(new Error("企業情報取得失敗"))
      expect(fetch).toHaveBeenCalledTimes(3)
      expect(companyResponse.getContentText).not.toHaveBeenCalled()
    },
  )

  it("F05: 企業マスタが200で genres に複数要素があるとき配列順に関係なく数値 id に対応する name が各シフトに反映される", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
    const companyBody = JSON.stringify({
      genres: [
        { id: 30, name: "キッチン" },
        { id: 10, name: "ホール" },
        { id: 20, name: "レジ" },
      ],
    })
    const schedulesBody = JSON.stringify({
      user_submit_terms: [
        {
          schedules: [
            {
              id: 5001,
              date: "2026-04-15",
              attending_genre_id: 10,
              belonging_genre_id: 30,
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
              id: 5002,
              date: "2026-04-16",
              attending_genre_id: null,
              belonging_genre_id: 30,
              start_hour: 11,
              start_minute: 0,
              end_hour: 16,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 5003,
              date: "2026-04-16",
              attending_genre_id: 20,
              start_hour: 17,
              start_minute: 0,
              end_hour: 21,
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
      createResponse(200, { body: companyBody }),
      createResponse(200, { body: schedulesBody }),
    ])

    const result: DailySchedule[] = getSchedules()

    expect(fetch).toHaveBeenCalledTimes(4)
    expect(result).toEqual([
      {
        date: "2026-04-15",
        schedules: [
          {
            id: 5001,
            position: "ホール",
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
      {
        date: "2026-04-16",
        schedules: [
          {
            id: 5002,
            position: "キッチン",
            startTime: { hour: 11, minute: 0 },
            endTime: { hour: 16, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("F06: 企業マスタが200で genres が空のとき確定シフトを取得し各 position を null にする", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-10T12:00:00+09:00"))
    const schedulesBody = JSON.stringify({
      user_submit_terms: [
        {
          schedules: [
            {
              id: 6001,
              date: "2026-04-15",
              attending_genre_id: 10,
              belonging_genre_id: 20,
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 6002,
              date: "2026-04-16",
              attending_genre_id: null,
              belonging_genre_id: 20,
              start_hour: 10,
              start_minute: 0,
              end_hour: 15,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    })

    const { fetch } = setupGasGlobals([
      createResponse(201),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: schedulesBody }),
    ])

    const result: DailySchedule[] = getSchedules()

    expect(fetch).toHaveBeenCalledTimes(4)
    expect(result).toEqual([
      {
        date: "2026-04-15",
        schedules: [
          {
            id: 6001,
            position: null,
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
      {
        date: "2026-04-16",
        schedules: [
          {
            id: 6002,
            position: null,
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it.each([201, 302, 500])(
    "F07: 確定シフトが %i のとき getContentText を呼ばず「スケジュール取得失敗」を送出する",
    (statusCode) => {
      const scheduleResponse = createResponse(statusCode, {
        body: "{invalid json",
      })
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        scheduleResponse,
      ])

      expect(() => getSchedules()).toThrow(new Error("スケジュール取得失敗"))
      expect(fetch).toHaveBeenCalledTimes(4)
      expect(scheduleResponse.getContentText).not.toHaveBeenCalled()
    },
  )

  it("F08: 日本時間で12月、UTCではまだ11月の瞬間のとき開始日は12月1日、終了日は翌年1月31日", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-30T15:00:00Z"))
    const { fetch } = setupGasGlobals([
      createResponse(201),
      createResponse(302, { headers: { Location: "/staff" } }),
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    getSchedules()

    expect(fetch).toHaveBeenCalledTimes(4)
    expect(fetch.mock.calls[3]?.[0]).toBe(
      `${SCHEDULES_BASE_URL}?start_date=2026-12-01&end_date=2027-01-31`,
    )
  })

  it.each([
    {
      id: "D01",
      label: "段階2成功時点が 2026-03-31T14:59:59Z（東京の3月31日）",
      now: "2026-03-31T14:59:59Z",
      startDate: "2026-03-01",
      endDate: "2026-04-30",
    },
    {
      id: "D02",
      label: "段階2成功時点が 2026-03-31T15:00:00Z（東京の4月1日）",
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
    "$id: $label のとき段階4の期間は $startDate ～ $endDate",
    ({ now, startDate, endDate }) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(now))
      const { fetch } = setupGasGlobals([
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
        createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
      ])

      getSchedules()

      expect(fetch).toHaveBeenCalledTimes(4)
      expect(fetch.mock.calls[3]?.[0]).toBe(
        `${SCHEDULES_BASE_URL}?start_date=${startDate}&end_date=${endDate}`,
      )
    },
  )

  it("D02: 段階1の時点が前月でも段階2成功時点が 2026-03-31T15:00:00Z なら 2026-04-01 ～ 2026-05-31 を使う", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-03-31T14:59:59Z"))
    const { fetch } = setupGasGlobals(
      [
        createResponse(201),
        createResponse(302, { headers: { Location: "/staff" } }),
        createResponse(200, { body: EMPTY_COMPANY_JSON }),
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

    expect(fetch).toHaveBeenCalledTimes(4)
    expect(fetch.mock.calls[3]?.[0]).toBe(
      `${SCHEDULES_BASE_URL}?start_date=2026-04-01&end_date=2026-05-31`,
    )
  })

  it("M01/M06: settings と now を明示して getSchedules を呼ぶと HtmlService を読まず指定した設定と基準日時で取得する", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-15T12:00:00+09:00"))
    const { createHtmlOutputFromFile, fetch } = setupGasGlobals([
      createResponse(201),
      createResponse(302, { headers: { Location: "/home" } }),
      createResponse(200, { body: EMPTY_COMPANY_JSON }),
      createResponse(200, { body: EMPTY_SCHEDULES_JSON }),
    ])

    const result = getSchedules(
      {
        employeeCode: "explicit-emp",
        password: "explicit-pass",
        enterpriseCode: "explicit-org",
      },
      new Date("2026-12-31T15:00:00Z"),
    )

    expect(result).toEqual([])
    expect(createHtmlOutputFromFile).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(4)
    const signInPayload = fetch.mock.calls[0]?.[1]?.payload
    expect(
      JSON.parse(typeof signInPayload === "string" ? signInPayload : ""),
    ).toEqual({
      employee_code: "explicit-emp",
      password: "explicit-pass",
      enterprise_code: "explicit-org",
    })
    expect(fetch.mock.calls[3]?.[0]).toBe(
      "https://explicit-org.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me?start_date=2027-01-01&end_date=2027-02-28",
    )
  })
})
