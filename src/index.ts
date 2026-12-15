import { getSchedules } from "./rakushifu"

export type DailySchedule = {
  date: string
  schedules: WorkSchedule[]
}

export type WorkSchedule = {
  id: number
  position: string | null
  startTime: Time
  endTime: Time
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
  return getSchedules()
}
