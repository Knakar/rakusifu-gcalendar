import { getSchedules } from "./rakushifu"
import { syncGoogleCalendar } from "./googleCalendar"
import { loadSettings } from "./settings"

export type DailySchedule = {
  date: string
  schedules: WorkSchedule[]
}

export type WorkSchedule = RestTime & {
  id: number
  position: string | null
  restTimes: RestTime[]
}

type RestTime = {
  startTime: Time
  endTime: Time
}

type Time = {
  hour: number
  minute: number
}

export function main(): DailySchedule[] {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) throw new Error("同期ロックを取得できません")

  try {
    const now = new Date(Date.now())
    const { rakushifu, calendar } = loadSettings()
    const days = getSchedules(rakushifu, now)
    syncGoogleCalendar(days, calendar, now)
    return days
  } finally {
    lock.releaseLock()
  }
}
