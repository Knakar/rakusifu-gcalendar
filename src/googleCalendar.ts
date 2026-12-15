import type { DailySchedule, WorkSchedule } from "./index"
import { eventColors, managedBy } from "./settings"
import type { CalendarSettings } from "./settings"
import { getTokyoRange, tokyoDateTime } from "./tokyoDate"

function formatTime({ hour, minute }: WorkSchedule["startTime"]): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

export function syncGoogleCalendar(days: DailySchedule[], settings: CalendarSettings, now: Date): void {
  const { calendarId = "primary", positionColors, reminders = null } = settings
  const calendar = calendarId === "primary"
    ? CalendarApp.getDefaultCalendar()
    : CalendarApp.getCalendarById(calendarId)
  if (!calendar) throw new Error("対象のカレンダーが見つかりません")

  const { today, startDate, endDate } = getTokyoRange(now)
  const events = calendar.getEvents(tokyoDateTime(startDate), tokyoDateTime(endDate, 24))
  const managedEvents = new Map<string, GoogleAppsScript.Calendar.CalendarEvent>()
  for (const event of events) {
    if (event.getTag("managedBy") !== managedBy) continue
    const id = event.getTag("shiftId")
    if (id && !managedEvents.has(id)) managedEvents.set(id, event)
  }

  const confirmedIds = new Set<string>()
  for (const { date, schedules } of days) {
    for (const shift of schedules) {
      const id = String(shift.id)
      confirmedIds.add(id)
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

      const existing = managedEvents.get(id)
      if (existing?.getTag("fingerprint") === fingerprint) continue
      const event = existing ?? calendar.createEvent(title, start, end, { description })
      event.setTag("shiftId", id)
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
    }
  }

  for (const [id, event] of managedEvents) {
    if (confirmedIds.has(id)) continue
    const date = event.getTag("shiftDate")
    if (date && today <= date && date <= endDate) event.deleteEvent()
  }
}
