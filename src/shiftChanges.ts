import type { WorkSchedule } from "./index"

export type ShiftSnapshot = WorkSchedule & { date: string }
export type ChangedField = "startTime" | "endTime" | "position" | "restTimes"
export type ShiftChanges = {
  added: ShiftSnapshot[]
  updated: { before: ShiftSnapshot; after: ShiftSnapshot; changedFields: ChangedField[] }[]
  deleted: ShiftSnapshot[]
}

function sameTime(a: WorkSchedule["startTime"], b: WorkSchedule["startTime"]): boolean {
  return a.hour === b.hour && a.minute === b.minute
}

export function shiftKey(id: number, date: string): string {
  return `${id}:${date}`
}

export function detectShiftChanges(
  previous: ShiftSnapshot[], current: ShiftSnapshot[], today: string, endDate: string,
): ShiftChanges {
  const previousByKey = new Map(previous.map(shift => [shiftKey(shift.id, shift.date), shift]))
  const changes: ShiftChanges = { added: [], updated: [], deleted: [] }
  const inRange = (date: string) => today <= date && date <= endDate

  for (const after of current) {
    if (!inRange(after.date)) continue
    const key = shiftKey(after.id, after.date)
    const before = previousByKey.get(key)
    previousByKey.delete(key)
    if (!before) {
      changes.added.push(after)
      continue
    }

    const changedFields: ChangedField[] = []
    if (!sameTime(before.startTime, after.startTime)) changedFields.push("startTime")
    if (!sameTime(before.endTime, after.endTime)) changedFields.push("endTime")
    if (before.position !== after.position) changedFields.push("position")
    if (before.restTimes.length !== after.restTimes.length || before.restTimes.some((rest, index) => {
      const other = after.restTimes[index]
      return !other || !sameTime(rest.startTime, other.startTime) || !sameTime(rest.endTime, other.endTime)
    })) changedFields.push("restTimes")
    if (changedFields.length) changes.updated.push({ before, after, changedFields })
  }

  for (const before of previousByKey.values()) {
    if (inRange(before.date)) changes.deleted.push(before)
  }
  return changes
}
