import type { WorkSchedule } from "./index"

export type ShiftSnapshot = WorkSchedule & { date: string }
export type ChangedField = "date" | "startTime" | "endTime" | "position" | "restTimes"
export type ShiftChanges = {
  added: ShiftSnapshot[]
  updated: { before: ShiftSnapshot; after: ShiftSnapshot; changedFields: ChangedField[] }[]
  deleted: ShiftSnapshot[]
}

function sameTime(a: WorkSchedule["startTime"], b: WorkSchedule["startTime"]): boolean {
  return a.hour === b.hour && a.minute === b.minute
}

export function detectShiftChanges(
  previous: ShiftSnapshot[], current: ShiftSnapshot[], today: string, endDate: string,
): ShiftChanges {
  const previousById = new Map(previous.map(shift => [shift.id, shift]))
  const changes: ShiftChanges = { added: [], updated: [], deleted: [] }
  const inRange = (date: string) => today <= date && date <= endDate

  for (const after of current) {
    const before = previousById.get(after.id)
    previousById.delete(after.id)
    if (!before) {
      if (inRange(after.date)) changes.added.push(after)
      continue
    }
    if (!inRange(before.date) && !inRange(after.date)) continue

    const changedFields: ChangedField[] = []
    if (before.date !== after.date) changedFields.push("date")
    if (!sameTime(before.startTime, after.startTime)) changedFields.push("startTime")
    if (!sameTime(before.endTime, after.endTime)) changedFields.push("endTime")
    if (before.position !== after.position) changedFields.push("position")
    if (before.restTimes.length !== after.restTimes.length || before.restTimes.some((rest, index) => {
      const other = after.restTimes[index]
      return !other || !sameTime(rest.startTime, other.startTime) || !sameTime(rest.endTime, other.endTime)
    })) changedFields.push("restTimes")
    if (changedFields.length) changes.updated.push({ before, after, changedFields })
  }

  for (const before of previousById.values()) {
    if (inRange(before.date)) changes.deleted.push(before)
  }
  return changes
}
