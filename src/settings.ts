export type RakushifuSettings = {
  employeeCode: string
  password: string
  enterpriseCode: string
}

export type Reminder = { method: "popup" | "email"; minutes: number }

export type CalendarSettings = {
  calendarId: string
  title: string
  includePositionInTitle: boolean
  color: string | null
  positionColors: Record<string, string>
  reminders: Reminder[] | null
  showManagedLabel: boolean
  managedLabel: string
}

export type Settings = { rakushifu: RakushifuSettings; calendar: CalendarSettings }

export const managedBy = "rakusifu-gcalendar"

export const eventColors = [
  ["PALE_BLUE", 0xA4BDFC],
  ["PALE_GREEN", 0x7AE7BF],
  ["MAUVE", 0xDBADFF],
  ["PALE_RED", 0xFF887C],
  ["YELLOW", 0xFBD75B],
  ["ORANGE", 0xFFB878],
  ["CYAN", 0x46D6DB],
  ["GRAY", 0xE1E1E1],
  ["BLUE", 0x5484ED],
  ["GREEN", 0x51B749],
  ["RED", 0xDC2127],
] as const

function settingsObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("設定にはオブジェクトが必要です")
  }
  return value as Record<string, unknown>
}

function normalizeColor(value: unknown): string {
  if (typeof value !== "string") throw new Error("色指定が不正です")
  if (/^(?:[1-9]|1[01])$/.test(value)) return value

  const name = value.toUpperCase()
  const namedIndex = eventColors.findIndex(([color]) => color === name)
  if (namedIndex >= 0) return String(namedIndex + 1)
  if (!/^#?[0-9A-F]{6}$/.test(name)) throw new Error("色指定が不正です")

  const rgb = parseInt(name.replace(/^#/, ""), 16)
  let bestId = 1
  let bestDistance = Infinity
  for (const [index, [, candidate]] of eventColors.entries()) {
    const distance = [16, 8, 0].reduce((sum, shift) =>
      sum + (((rgb >> shift) & 255) - ((candidate >> shift) & 255)) ** 2, 0)
    if (distance < bestDistance) {
      bestId = index + 1
      bestDistance = distance
    }
  }
  return String(bestId)
}

function readReminders(value: unknown): Reminder[] | null {
  if (value === null) return null
  if (!Array.isArray(value)) throw new Error("通知設定が不正です")
  return value.map(entry => {
    const { method, minutes } = settingsObject(entry)
    if ((method !== "popup" && method !== "email") ||
        typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0) {
      throw new Error("通知設定が不正です")
    }
    return { method, minutes }
  })
}

function stripComments(content: string): string {
  let result = ""
  let inString = false
  for (let index = 0; index < content.length; index++) {
    const char = content.charAt(index)
    if (inString && char === "\\") {
      result += content.slice(index, index + 2)
      index++
      continue
    }
    if (char === '"') inString = !inString
    if (!inString && content.startsWith("//", index)) {
      while (index + 1 < content.length && !/[\r\n]/.test(content.charAt(index + 1))) {
        index++
      }
      result += " "
    } else if (!inString && content.startsWith("/*", index)) {
      const end = content.indexOf("*/", index + 2)
      if (end < 0) throw new Error("ブロックコメントが閉じていません")
      index = end + 1
      result += " "
    } else {
      result += char
    }
  }
  return result
}

export function loadSettings(): Settings {
  const content = HtmlService.createHtmlOutputFromFile("settings").getContent()
  const { rakushifu, calendar = {} } = settingsObject(JSON.parse(stripComments(content)))
  const { employeeCode, password, enterpriseCode } = settingsObject(rakushifu)
  if (typeof employeeCode !== "string" || typeof password !== "string" ||
      typeof enterpriseCode !== "string") {
    throw new Error("認証設定が不正です")
  }

  const {
    calendarId = "primary",
    title = "シフト",
    includePositionInTitle = true,
    color = null,
    positionColors = {},
    reminders = null,
    showManagedLabel = true,
    managedLabel = "らくしふから自動登録 (" + managedBy + ")",
  } = settingsObject(calendar)
  if (typeof calendarId !== "string" || typeof title !== "string" ||
      typeof includePositionInTitle !== "boolean" || typeof showManagedLabel !== "boolean" ||
      typeof managedLabel !== "string") {
    throw new Error("カレンダー設定が不正です")
  }

  return {
    rakushifu: { employeeCode, password, enterpriseCode },
    calendar: {
      calendarId,
      title,
      includePositionInTitle,
      color: color === null ? null : normalizeColor(color),
      positionColors: Object.fromEntries(Object.entries(settingsObject(positionColors))
        .map(([position, value]) => [position, normalizeColor(value)])),
      reminders: readReminders(reminders),
      showManagedLabel,
      managedLabel,
    },
  }
}
