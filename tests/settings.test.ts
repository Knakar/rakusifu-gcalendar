import { afterEach, describe, expect, it, vi } from "vitest"
import { loadSettings } from "../src/settings"
import type { Settings } from "../src/settings"

function stubSettingsContent(content: string) {
  const createHtmlOutputFromFile = vi.fn((_filename: string) => ({
    getContent: () => content,
  }))
  vi.stubGlobal("HtmlService", { createHtmlOutputFromFile })
  return { createHtmlOutputFromFile }
}

const BASE_RAKUSHIFU = {
  employeeCode: "dummy-emp",
  password: "dummy-pass",
  enterpriseCode: "dummy-org",
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("loadSettings", () => {
  it.each([
    {
      label: "calendar 省略",
      input: JSON.stringify({ rakushifu: BASE_RAKUSHIFU }),
    },
    {
      label: "calendar が空オブジェクト",
      input: JSON.stringify({ rakushifu: BASE_RAKUSHIFU, calendar: {} }),
    },
  ])(
    "S01: コメントなしで $label のとき認証3項目を保持し既定値で補完する（CalendarApp 不要）",
    ({ input }) => {
      const { createHtmlOutputFromFile } = stubSettingsContent(input)

      const result: Settings = loadSettings()

      expect(createHtmlOutputFromFile).toHaveBeenCalledTimes(1)
      expect(createHtmlOutputFromFile).toHaveBeenCalledWith("settings")
      expect(result).toEqual({
        rakushifu: {
          employeeCode: "dummy-emp",
          password: "dummy-pass",
          enterpriseCode: "dummy-org",
        },
        calendar: {
          calendarId: "primary",
          title: "シフト",
          includePositionInTitle: true,
          color: null,
          positionColors: {},
          reminders: null,
          showManagedLabel: true,
          managedLabel: "らくしふから自動登録 (rakusifu-gcalendar)",
        },
      })
    },
  )

  it("S02: 文字列外の //、複数行の /* ... */、末尾の行コメントを空白扱いにして JSON 解析する", () => {
    const content = [
      "// 先頭の行コメント",
      "/*",
      "  複数行の",
      "  ブロックコメント",
      "*/",
      "{",
      '  "rakushifu": { // 行末コメント',
      '    "employeeCode": /* 値の前 */ "dummy-emp",',
      '    "password": "dummy-pass",',
      '    "enterpriseCode": "dummy-org"',
      "  },",
      '  "calendar": {',
      '    "title": "バイト",',
      '    "reminders": [',
      '      { "method": "popup", "minutes": /* 数値の前 */ 30 }',
      "    ]",
      "  }",
      "} // EOF 直前の改行なし行コメント",
    ].join("\n")

    stubSettingsContent(content)

    const result = loadSettings()

    expect(result.rakushifu).toEqual(BASE_RAKUSHIFU)
    expect(result.calendar.title).toBe("バイト")
    expect(result.calendar.reminders).toEqual([{ method: "popup", minutes: 30 }])
  })

  it("S03: 文字列中の URL、コメント記号、エスケープされた引用符や連続バックスラッシュを保持し閉じ引用符の後だけコメント認識を再開する", () => {
    const content = [
      "{",
      '  "rakushifu": {',
      '    "employeeCode": "emp//01/*not*/",',
      '    "password": "p\\" // still string \\\\\\" /* still */",',
      '    "enterpriseCode": "dummy-org"',
      "  },",
      '  "calendar": {',
      '    "calendarId": "https://example.com/a//b/*c*/", // 閉じ引用符の後の行コメント',
      '    "title": "末尾バックスラッシュ\\\\", // 偶数バックスラッシュの直後で文字列が閉じる',
      '    "managedLabel": "引用符\\"と記号/*x*/とURL https://example.com//path" /* 閉じ後ブロック */',
      "  }",
      "}",
    ].join("\n")

    stubSettingsContent(content)

    const result = loadSettings()

    expect(result.rakushifu.employeeCode).toBe("emp//01/*not*/")
    expect(result.rakushifu.password).toBe('p" // still string \\" /* still */')
    expect(result.calendar.calendarId).toBe("https://example.com/a//b/*c*/")
    expect(result.calendar.title).toBe("末尾バックスラッシュ\\")
    expect(result.calendar.managedLabel).toBe(
      '引用符"と記号/*x*/とURL https://example.com//path',
    )
  })

  it.each([
    {
      label: "未閉鎖ブロックコメント",
      content:
        '{"rakushifu":{"employeeCode":"e","password":"p","enterpriseCode":"o"}} /* unclosed',
    },
    {
      label: "壊れた JSON",
      content: '{"rakushifu":{"employeeCode":"e",}}',
    },
    {
      label: "コメントで分断した数値は連結しない",
      content:
        '{"rakushifu":{"employeeCode":"e","password":"p","enterpriseCode":"o"},"calendar":{"reminders":[{"method":"popup","minutes":1/*split*/5}]}}',
    },
    {
      label: "ルートがオブジェクトでない（配列）",
      content: "[]",
    },
    {
      label: "ルートが null",
      content: "null",
    },
    {
      label: "rakushifu セクション欠落",
      content: JSON.stringify({ calendar: {} }),
    },
    {
      label: "rakushifu セクションの型違い（null）",
      content: JSON.stringify({ rakushifu: null }),
    },
    {
      label: "rakushifu セクションの型違い（配列）",
      content: JSON.stringify({ rakushifu: [] }),
    },
    {
      label: "employeeCode 欠落",
      content: JSON.stringify({
        rakushifu: { password: "p", enterpriseCode: "o" },
      }),
    },
    {
      label: "password 欠落",
      content: JSON.stringify({
        rakushifu: { employeeCode: "e", enterpriseCode: "o" },
      }),
    },
    {
      label: "enterpriseCode 欠落",
      content: JSON.stringify({
        rakushifu: { employeeCode: "e", password: "p" },
      }),
    },
    {
      label: "employeeCode の型違い",
      content: JSON.stringify({
        rakushifu: { employeeCode: 123, password: "p", enterpriseCode: "o" },
      }),
    },
    {
      label: "password の型違い",
      content: JSON.stringify({
        rakushifu: { employeeCode: "e", password: null, enterpriseCode: "o" },
      }),
    },
    {
      label: "enterpriseCode の型違い",
      content: JSON.stringify({
        rakushifu: { employeeCode: "e", password: "p", enterpriseCode: true },
      }),
    },
    {
      label: "calendar セクションの型違い（null）",
      content: JSON.stringify({ rakushifu: BASE_RAKUSHIFU, calendar: null }),
    },
    {
      label: "calendar セクションの型違い（配列）",
      content: JSON.stringify({ rakushifu: BASE_RAKUSHIFU, calendar: [] }),
    },
    {
      label: "calendarId の型違い",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { calendarId: 123 },
      }),
    },
    {
      label: "title の型違い",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { title: false },
      }),
    },
    {
      label: "includePositionInTitle の型違い",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { includePositionInTitle: "true" },
      }),
    },
    {
      label: "showManagedLabel の型違い",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { showManagedLabel: 0 },
      }),
    },
    {
      label: "managedLabel の型違い",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { managedLabel: null },
      }),
    },
    {
      label: "positionColors の型違い（配列）",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { positionColors: [] },
      }),
    },
    {
      label: "positionColors の型違い（null）",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { positionColors: null },
      }),
    },
    {
      label: "reminders の型違い（文字列）",
      content: JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { reminders: "popup" },
      }),
    },
  ])("S04: $label のとき例外を送出する", ({ content }) => {
    stubSettingsContent(content)

    expect(() => loadSettings()).toThrow()
  })

  it("S05: 一部だけ設定・明示した false・空配列・明示した null を保持し省略項目のみ補完する", () => {
    stubSettingsContent(
      JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: {
          title: "勤務",
          includePositionInTitle: false,
          showManagedLabel: false,
          reminders: [],
          color: null,
        },
      }),
    )

    const result = loadSettings()

    expect(result).toEqual({
      rakushifu: BASE_RAKUSHIFU,
      calendar: {
        calendarId: "primary",
        title: "勤務",
        includePositionInTitle: false,
        color: null,
        positionColors: {},
        reminders: [],
        showManagedLabel: false,
        managedLabel: "らくしふから自動登録 (rakusifu-gcalendar)",
      },
    })
  })

  it.each([
    { input: "pale_blue", expected: "1" },
    { input: "Pale_Green", expected: "2" },
    { input: "MAUVE", expected: "3" },
    { input: "pAlE_rEd", expected: "4" },
    { input: "Yellow", expected: "5" },
    { input: "orange", expected: "6" },
    { input: "Cyan", expected: "7" },
    { input: "GRAY", expected: "8" },
    { input: "blue", expected: "9" },
    { input: "Green", expected: "10" },
    { input: "rEd", expected: "11" },
    { input: "1", expected: "1" },
    { input: "2", expected: "2" },
    { input: "3", expected: "3" },
    { input: "4", expected: "4" },
    { input: "5", expected: "5" },
    { input: "6", expected: "6" },
    { input: "7", expected: "7" },
    { input: "8", expected: "8" },
    { input: "9", expected: "9" },
    { input: "10", expected: "10" },
    { input: "11", expected: "11" },
  ])(
    "C01: 色指定 $input を十進 ID $expected に正規化する（color と positionColors）",
    ({ input, expected }) => {
      stubSettingsContent(
        JSON.stringify({
          rakushifu: BASE_RAKUSHIFU,
          calendar: {
            color: input,
            positionColors: { ホール: input },
          },
        }),
      )

      const result = loadSettings()

      expect(result.calendar.color).toBe(expected)
      expect(result.calendar.positionColors).toEqual({ ホール: expected })
    },
  )

  it.each([
    { label: "#付き小文字の近似色（#dc2128 -> RED）", input: "#dc2128", expected: "11" },
    { label: "#なし大小混在の完全一致（a4BdFc -> PALE_BLUE）", input: "a4BdFc", expected: "1" },
    { label: "#付き大文字の完全一致（#51B749 -> GREEN）", input: "#51B749", expected: "10" },
    {
      label: "同距離は小さい ID を優先（#FFA07A は PALE_RED(4) と ORANGE(6) から等距離 -> 4）",
      input: "#FFA07A",
      expected: "4",
    },
    {
      label: "#なし同距離は小さい ID を優先（ffa07a -> 4）",
      input: "ffa07a",
      expected: "4",
    },
  ])("C02: $label", ({ input, expected }) => {
    stubSettingsContent(
      JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: {
          color: input,
          positionColors: { キッチン: input },
        },
      }),
    )

    const result = loadSettings()

    expect(result.calendar.color).toBe(expected)
    expect(result.calendar.positionColors).toEqual({ キッチン: expected })
  })

  it.each([
    { label: "未知の色名", calendar: { color: "PURPLE" } },
    { label: "空文字", calendar: { color: "" } },
    { label: "範囲外の文字列 0", calendar: { color: "0" } },
    { label: "範囲外の文字列 12", calendar: { color: "12" } },
    { label: "数値の 1", calendar: { color: 1 } },
    { label: "3桁 HEX", calendar: { color: "#fff" } },
    { label: "5桁 HEX", calendar: { color: "#12345" } },
    { label: "7桁 HEX", calendar: { color: "#1234567" } },
    { label: "非16進文字を含む HEX", calendar: { color: "#12345G" } },
    {
      label: "未使用の positionColors に不正な色名",
      calendar: { positionColors: { 未使用ポジション: "UNKNOWN" } },
    },
    {
      label: "positionColors に数値",
      calendar: { positionColors: { ホール: 9 } },
    },
    {
      label: "positionColors に null",
      calendar: { positionColors: { ホール: null } },
    },
    {
      label: "positionColors に桁不足 HEX",
      calendar: { positionColors: { ホール: "abc" } },
    },
  ])("C03: $label のとき例外を送出する", ({ calendar }) => {
    stubSettingsContent(
      JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar,
      }),
    )

    expect(() => loadSettings()).toThrow()
  })

  it.each([
    {
      label: "未知の method",
      reminders: [{ method: "sms", minutes: 10 }],
    },
    {
      label: "負数の minutes",
      reminders: [{ method: "popup", minutes: -1 }],
    },
    {
      label: "小数の minutes",
      reminders: [{ method: "email", minutes: 10.5 }],
    },
    {
      label: "文字列の minutes",
      reminders: [{ method: "popup", minutes: "10" }],
    },
    {
      label: "method 欠落",
      reminders: [{ minutes: 10 }],
    },
    {
      label: "minutes 欠落",
      reminders: [{ method: "popup" }],
    },
    {
      label: "配列要素が null",
      reminders: [null],
    },
    {
      label: "配列要素がプリミティブ",
      reminders: ["popup"],
    },
  ])("R04: reminders が $label のとき例外を送出する", ({ reminders }) => {
    stubSettingsContent(
      JSON.stringify({
        rakushifu: BASE_RAKUSHIFU,
        calendar: { reminders },
      }),
    )

    expect(() => loadSettings()).toThrow()
  })
})
