import type { DailySchedule, WorkSchedule } from "./index"
import { eventColors, managedBy } from "./settings"
import type { CalendarSettings } from "./settings"
import { getTokyoRange, tokyoDateTime } from "./tokyoDate"
import { detectShiftChanges } from "./shiftChanges"
import type { ShiftChanges, ShiftSnapshot } from "./shiftChanges"

function formatTime({ hour, minute }: WorkSchedule["startTime"]): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

function readSnapshot(event: GoogleAppsScript.Calendar.CalendarEvent, id: number, date: string): ShiftSnapshot | undefined {
  const snapshot = event.getTag("shiftSnapshot")
  const tag = snapshot || event.getTag("fingerprint")
  if (!tag) return

  let stored: unknown
  try {
    stored = JSON.parse(tag)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return
  }
  if (snapshot) {
    const shift = stored as ShiftSnapshot | null
    return shift?.id === id && shift.date === date ? shift : undefined
  }
  if (!Array.isArray(stored)) return
  const [savedDate, start, end, , description] = stored
  if (savedDate !== date || typeof start !== "number" || typeof end !== "number" ||
      typeof description !== "string") return

  const midnight = tokyoDateTime(date).getTime()
  const startMinutes = (start - midnight) / 60000
  const endMinutes = (end - midnight) / 60000
  const lines = description.split("\n")
  const positionPrefix = "ポジション: "
  const position = lines[0]?.startsWith(positionPrefix) ? lines.shift()!.slice(positionPrefix.length) : null
  const restLine = lines[0]
  const restTimes = restLine?.startsWith("休憩: ")
    ? Array.from(restLine.matchAll(/(\d+):(\d+)-(\d+):(\d+)/g), match => ({
      startTime: { hour: Number(match[1]), minute: Number(match[2]) },
      endTime: { hour: Number(match[3]), minute: Number(match[4]) },
    }))
    : []
  return {
    id, date, position, restTimes,
    startTime: { hour: Math.floor(startMinutes / 60), minute: startMinutes % 60 },
    endTime: { hour: Math.floor(endMinutes / 60), minute: endMinutes % 60 },
  }
}

export function syncGoogleCalendar(days: DailySchedule[], settings: CalendarSettings, now: Date): ShiftChanges {
  const { calendarId = "primary", positionColors, reminders = null } = settings
  const calendar = calendarId === "primary"
    ? CalendarApp.getDefaultCalendar()
    : CalendarApp.getCalendarById(calendarId)
  if (!calendar) throw new Error("対象のカレンダーが見つかりません")

  const { today, startDate, endDate } = getTokyoRange(now)
  const events = calendar.getEvents(tokyoDateTime(startDate), tokyoDateTime(endDate, 48))
  const managedEvents = new Map<number, { event: GoogleAppsScript.Calendar.CalendarEvent; date: string }[]>()
  const inRange = (date: string) => today <= date && date <= endDate
  for (const event of events) {
    if (event.getTag("managedBy") !== managedBy) continue
    const idTag = event.getTag("shiftId")
    const id = Number(idTag)
    const date = event.getTag("shiftDate")
    if (!idTag || !Number.isFinite(id) || String(id) !== idTag || !date ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date) continue
    const group = managedEvents.get(id) ?? []
    group.push({ event, date })
    managedEvents.set(id, group)
  }

  const representatives = new Map<number, GoogleAppsScript.Calendar.CalendarEvent>()
  const previous = new Map<number, ShiftSnapshot>()
  const current = days.flatMap(({ date, schedules }) => schedules.map(shift => ({ ...shift, date })))
  const confirmedIds = new Set(current.map(shift => shift.id))
  for (const [id, group] of managedEvents) {
    const representative = group.find(({ date }) => inRange(date)) ?? group[0]
    if (!representative) continue
    representatives.set(id, representative.event)
    const snapshot = readSnapshot(representative.event, id, representative.date)
    if (snapshot) previous.set(id, snapshot)
  }
  const changes = detectShiftChanges(Array.from(previous.values()), current, today, endDate)

  for (const shift of current) {
    const { id, date } = shift
    const { position, startTime, endTime, restTimes } = shift
    const start = tokyoDateTime(date, startTime.hour, startTime.minute)
    const end = tokyoDateTime(date, endTime.hour, endTime.minute)
    const title = settings.includePositionInTitle && position !== null
      ? `${settings.title} (${position})`
      : settings.title
    const descriptionLines = []
    if (position !== null) descriptionLines.push(`ポジション: ${position}`)
    const rests = restTimes.map(rest => `${formatTime(rest.startTime)}-${formatTime(rest.endTime)}`)
    descriptionLines.push(rests.length ? `休憩: ${rests.join(", ")}` : "休憩なし")
    if (settings.showManagedLabel) descriptionLines.push(settings.managedLabel)
    const description = descriptionLines.join("\n")
    const color = position !== null && Object.prototype.hasOwnProperty.call(positionColors, position)
      ? positionColors[position] ?? settings.color
      : settings.color
    const fingerprint = JSON.stringify([
      date, start.getTime(), end.getTime(), title, description, color,
      reminders?.map(({ method, minutes }) => [method, minutes]) ?? null,
    ])

    const existing = representatives.get(id)
    if (existing?.getTag("fingerprint") === fingerprint) {
      const before = previous.get(id)
      if (!existing.getTag("shiftSnapshot") || !before ||
          detectShiftChanges([before], [shift], date, date).updated.length) {
        existing.setTag("shiftSnapshot", JSON.stringify(shift))
      }
      continue
    }
    const event = existing ?? calendar.createEvent(title, start, end, { description })
    event.setTag("shiftId", String(id))
    event.setTag("managedBy", managedBy)
    event.setTag("shiftDate", date)
    if (existing) {
      event.setTime(start, end)
      event.setTitle(title)
      event.setDescription(description)
    }
    const colorName = color === null ? undefined : eventColors[Number(color) - 1]?.[0]
    if (colorName) event.setColor(CalendarApp.EventColor[colorName])

    if (reminders !== null) {
      event.removeAllReminders()
      for (const { method, minutes } of reminders) {
        if (method === "popup") event.addPopupReminder(minutes)
        else event.addEmailReminder(minutes)
      }
    } else if (existing) {
      event.resetRemindersToDefault()
    }

    event.setTag("fingerprint", fingerprint)
    event.setTag("shiftSnapshot", JSON.stringify(shift))
  }

  for (const [id, group] of managedEvents) {
    const retained = confirmedIds.has(id) ? representatives.get(id) : undefined
    for (const { event, date } of group) {
      if (event !== retained && inRange(date)) event.deleteEvent()
    }
  }
  return changes
}
