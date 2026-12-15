import type { DailySchedule, WorkSchedule } from "./index"

type ApiRestTime = {
  start_hour: number
  start_minute: number
  end_hour: number
  end_minute: number
}

type ApiSchedule = ApiRestTime & {
  id: number
  date: string
  attending_genre_id?: number | null | undefined
  belonging_genre_id?: number | null | undefined
  rest_times: ApiRestTime[] | null
  off?: boolean
  deleted_at?: string | null | undefined
}

export type ApiResponse = {
  user_submit_terms: { schedules: ApiSchedule[] }[]
}

function parseTimeRange(time: ApiRestTime) {
  return {
    startTime: { hour: time.start_hour, minute: time.start_minute },
    endTime: { hour: time.end_hour, minute: time.end_minute },
  }
}

export function parseSchedules(data: ApiResponse, genres: ReadonlyMap<number, string>): DailySchedule[] {
  const dailySchedules = new Map<string, WorkSchedule[]>()

  for (const term of data.user_submit_terms) {
    for (const schedule of term.schedules) {
      if (schedule.off === true || schedule.deleted_at != null) continue

      const genreId = schedule.attending_genre_id ?? schedule.belonging_genre_id
      const position = genreId == null ? null : genres.get(genreId) || null
      const schedules = dailySchedules.get(schedule.date) ?? []
      schedules.push({
        id: schedule.id,
        position,
        ...parseTimeRange(schedule),
        restTimes: (schedule.rest_times ?? []).map(parseTimeRange),
      })
      dailySchedules.set(schedule.date, schedules)
    }
  }

  return Array.from(dailySchedules, ([date, schedules]) => ({ date, schedules }))
}
