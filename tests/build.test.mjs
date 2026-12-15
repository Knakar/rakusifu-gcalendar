import { spawnSync } from "node:child_process"
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { resolve } from "node:path"
import vm from "node:vm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const root = resolve(import.meta.dirname, "..")
const srcDir = resolve(root, "src")
const outFile = resolve(root, "dist/main.js")

describe("dist/main.js bundle", () => {
  let existed = false
  let previous
  let builtCode = ""

  beforeAll(() => {
    existed = existsSync(outFile)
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

  it("G02: 4グローバルを用意しない GAS 相当の VM で dist/main.js を評価し App() を呼ぶと、名前が引ける行と引けない行の両方について id と position を含む DailySchedule[] を返す", () => {
    const calls = []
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
                    date: "2026-04-15",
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
                    date: "2026-04-16",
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

    const context = vm.createContext({
      HtmlService: {
        createHtmlOutputFromFile: (filename) => {
          expect(filename).toBe("settings")
          return {
            getContent: () =>
              JSON.stringify({
                rakushifu: {
                  employeeCode: "dummy-e",
                  password: "dummy-p",
                  enterpriseCode: "dummy-org",
                },
              }),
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
    })

    expect(vm.runInContext("typeof URL", context)).toBe("undefined")
    expect(vm.runInContext("typeof URLSearchParams", context)).toBe("undefined")
    expect(vm.runInContext("typeof module", context)).toBe("undefined")
    expect(vm.runInContext("typeof require", context)).toBe("undefined")

    vm.runInContext(builtCode, context)

    expect(typeof context.App).toBe("function")
    const rawResult = vm.runInContext("App()", context)
    const result = JSON.parse(JSON.stringify(rawResult))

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

    expect(result).toEqual([
      {
        date: "2026-04-15",
        schedules: [
          {
            id: 9001,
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
            id: 9002,
            position: null,
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })
})
