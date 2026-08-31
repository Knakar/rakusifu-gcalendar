import { CookieJar } from "tough-cookie"
import setCookie from "set-cookie-parser"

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
