import type { DailySchedule } from "./index"
import { parseSchedules } from "./parseSchedules"
import type { ApiResponse } from "./parseSchedules"

type RakushifuSettings = {
  employeeCode: string
  password: string
  enterpriseCode: string
}

type CompanyResponse = {
  genres: { id: number; name: string }[]
}

type ResponseHeaders = Record<string, string | string[] | undefined>

type Cookie = {
  pair: string
  domain: string
  hostOnly: boolean
  path: string
}

const accept = "application/json, text/plain, */*"
const referer = "https://accounts.rakushifu.com/"

function getHeader(headers: object, name: string) {
  const key = Object.keys(headers).find(key => key.toLowerCase() === name)
  return key === undefined ? undefined : (headers as ResponseHeaders)[key]
}

class GasSession {
  private cookies = new Map<string, Cookie>()

  fetch(host: string, path: string, query: string, options: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions) {
    const cookieHost = host.toLowerCase()
    const cookieHeader = Array.from(this.cookies.values())
      .filter(cookie => {
        const domainMatches = cookieHost === cookie.domain ||
          (!cookie.hostOnly && cookieHost.endsWith(`.${cookie.domain}`))
        const pathPrefix = cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`
        return domainMatches && (path === cookie.path || path.startsWith(pathPrefix))
      })
      .map(cookie => cookie.pair)
      .join("; ")

    return UrlFetchApp.fetch(`https://${host}${path}${query}`, {
      ...options,
      muteHttpExceptions: true,
      followRedirects: false,
      headers: {
        ...options.headers,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3",
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
    })
  }

  saveCookies(headers: object, host: string) {
    const setCookie = getHeader(headers, "set-cookie")
    for (const header of typeof setCookie === "string" ? [setCookie] : setCookie ?? []) {
      const [pair = "", ...attributes] = header.split(";")
      const separator = pair.indexOf("=")
      if (separator < 1) continue

      const name = pair.slice(0, separator).trim()
      const value = pair.slice(separator + 1).trim()
      let domain = host.toLowerCase()
      let hostOnly = true
      let path = "/"
      for (const attribute of attributes) {
        const [key, attributeValue] = attribute.trim().split("=", 2)
        if (key?.toLowerCase() === "domain" && attributeValue) {
          domain = attributeValue.trim().toLowerCase().replace(/^\./, "")
          hostOnly = false
        }
        if (key?.toLowerCase() === "path" && attributeValue?.startsWith("/")) {
          path = attributeValue
        }
      }
      this.cookies.set(JSON.stringify([name, domain, path]), {
        pair: `${name}=${value}`,
        domain,
        hostOnly,
        path,
      })
    }
  }
}

export function getSchedules(): DailySchedule[] {
  const session = new GasSession()
  const content = HtmlService.createHtmlOutputFromFile("settings").getContent()
  const { employeeCode, password, enterpriseCode } = JSON.parse(content).rakushifu as RakushifuSettings

  const accountHost = "api.accounts.rakushifu.com"
  const login = session.fetch(accountHost, "/sign_in_with_employee_code/browser", "", {
    method: "post",
    headers: { Accept: accept, Referer: referer },
    contentType: "application/json",
    payload: JSON.stringify({
      employee_code: employeeCode,
      password,
      enterprise_code: enterpriseCode,
    }),
  })

  const loginStatus = login.getResponseCode()
  if (loginStatus !== 201 && loginStatus !== 200) {
    throw new Error("サインイン失敗")
  }
  session.saveCookies(login.getAllHeaders(), accountHost)

  const enterpriseHost = `${enterpriseCode}.enterprise.rakushifu.com`
  const auth = session.fetch(
    enterpriseHost,
    "/authenticated_users",
    `?role=staff&enterprise_code=${encodeURIComponent(enterpriseCode)}`,
    { method: "get", headers: { Referer: referer } },
  )
  if (auth.getResponseCode() !== 302) {
    throw new Error("サインイン失敗")
  }

  const authHeaders = auth.getAllHeaders()
  const location = getHeader(authHeaders, "location")
  if (typeof location !== "string" || !location.trim()) {
    throw new Error("サインイン失敗")
  }
  const redirectPath = location.trim().replace(/^(?:https?:)?\/\/[^/?#]+/i, "").split(/[?#]/, 1)[0]
  if (redirectPath === "/users/sign_in" || redirectPath === "/sign-in") {
    throw new Error("サインイン失敗")
  }
  session.saveCookies(authHeaders, enterpriseHost)

  const companyResponse = session.fetch(enterpriseHost, "/typed/v1/ajax/common/root/company", "", {
    method: "get",
    headers: { Accept: accept },
  })
  if (companyResponse.getResponseCode() !== 200) {
    throw new Error("企業情報取得失敗")
  }
  const company = JSON.parse(companyResponse.getContentText()) as CompanyResponse
  const genres = new Map(company.genres.map(({ id, name }) => [id, name]))

  // Tokyo is UTC+09:00. Use UTC getters on the shifted time to avoid the runtime time zone.
  const tokyoNow = new Date(Date.now() + 9 * 60 * 60 * 1000)
  const year = tokyoNow.getUTCFullYear()
  const month = tokyoNow.getUTCMonth()
  const startDate = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
  const endDate = new Date(Date.UTC(year, month + 2, 0)).toISOString().slice(0, 10)

  const schedulesResponse = session.fetch(
    enterpriseHost,
    "/ajax/staff/v2/schedules/confirmed/me",
    `?start_date=${startDate}&end_date=${endDate}`,
    { method: "get", headers: { Accept: accept } },
  )
  if (schedulesResponse.getResponseCode() !== 200) {
    throw new Error("スケジュール取得失敗")
  }

  return parseSchedules(JSON.parse(schedulesResponse.getContentText()) as ApiResponse, genres)
}
