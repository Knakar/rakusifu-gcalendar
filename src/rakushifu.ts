import { CookieJar } from "tough-cookie"
import setCookie from "set-cookie-parser"

import type { DailySchedule, WorkSchedule } from "./index"

type RakushifuSettings = {
  employeeCode: string
  password: string
  enterpriseCode: string
}
type ApiRestTime = {
  start_hour: number
  start_minute: number
  end_hour: number
  end_minute: number
}

type ApiSchedule = {
  date: string
  start_hour: number
  start_minute: number
  end_hour: number
  end_minute: number
  rest_times: ApiRestTime[] | null
}

type ApiSubmitTerm = {
  schedules: ApiSchedule[]
}

type ApiResponse = {
  user_submit_terms: ApiSubmitTerm[]
}

class GasSession {
  private cookieJar: CookieJar

  constructor() {
    this.cookieJar = new CookieJar()
  }

  fetch(url: string, options?: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions): GoogleAppsScript.URL_Fetch.HTTPResponse {
    const headers: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions["headers"] = {
      ...(options?.headers || {}),
    }

    const cookieHeader = this.cookieJar.getCookieStringSync(url)
    if (cookieHeader) {
      headers["Cookie"] = cookieHeader
    }

    headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3"

    const response = UrlFetchApp.fetch(url, { ...options, headers })
    const responseHeaders = response.getAllHeaders() as Record<string, string | string[] | undefined>
    const setCookieHeaders = responseHeaders["Set-Cookie"] ?? responseHeaders["set-cookie"] ?? responseHeaders["Set-Cookies"]

    if (setCookieHeaders) {
      this.updateCookies(setCookieHeaders, url)
    }

    return response
  }

  private updateCookies(setCookieHeaders: string | string[], url: string) {
    const cookies = setCookie.parse(setCookieHeaders) as Array<{ name: string; value: string }>
    cookies.forEach((cookie) => {
      this.cookieJar.setCookieSync(`${cookie.name}=${cookie.value}`, url)
    })
  }
}

export function getSchedules(): DailySchedule[] {
  const session = new GasSession()
  const rakushifuSettings = loadSettings()

  const login = session.fetch("https://api.accounts.rakushifu.com/sign_in_with_employee_code/browser", {
    method: "post",
    payload: {
      employee_code: rakushifuSettings.employeeCode,
      password: rakushifuSettings.password,
      enterprise_code: rakushifuSettings.enterpriseCode,
    },
  })

  if (login.getResponseCode() !== 200) {
    throw new Error("サインイン失敗")
  }

  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth()

  const schedulesResponse = session.fetch(`https://${rakushifuSettings.enterpriseCode}.enterprise.rakushifu.com/ajax/staff/v2/schedules/confirmed/me`, {
    method: "get",
    payload: {
      start_date: formatLocalDate(new Date(year, month, 1)),
      end_date: formatLocalDate(new Date(year, month + 2, 0)),
    }
  })

  if (schedulesResponse.getResponseCode() !== 200) {
    throw new Error("スケジュール取得失敗")
  }

  return parseSchedules(JSON.parse(schedulesResponse.getContentText()) as ApiResponse)
}

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0")
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

const parseSchedules = (
  data: ApiResponse
): DailySchedule[] => {
  const dailySchedules = new Map<string, WorkSchedule[]>()

  for (const term of data.user_submit_terms) {
    for (const schedule of term.schedules) {
      const workSchedule: WorkSchedule = {
        startTime: {
          hour: schedule.start_hour,
          minute: schedule.start_minute,
        },

        endTime: {
          hour: schedule.end_hour,
          minute: schedule.end_minute,
        },

        restTimes: (schedule.rest_times ?? []).map(rest => ({
          startTime: {
            hour: rest.start_hour,
            minute: rest.start_minute,
          },
          endTime: {
            hour: rest.end_hour,
            minute: rest.end_minute,
          },
        })),
      }

      const schedules = dailySchedules.get(schedule.date) ?? []
      schedules.push(workSchedule)
      dailySchedules.set(schedule.date, schedules)
    }
  }

  return Array.from(
    dailySchedules,
    ([date, schedules]) => ({
      date,
      schedules,
    })
  )
}
function loadSettings(): RakushifuSettings {
  const content = HtmlService.createHtmlOutputFromFile("settings").getContent()
  return JSON.parse(content).rakushifu as RakushifuSettings
}
