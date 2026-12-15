const tokyoOffsetHours = 9

export function tokyoDateTime(date: string, hour = 0, minute = 0): Date {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  return new Date(Date.UTC(year, month - 1, day, hour - tokyoOffsetHours, minute))
}

export function getTokyoRange(now: Date) {
  const tokyoNow = new Date(now.getTime() + tokyoOffsetHours * 60 * 60 * 1000)
  const year = tokyoNow.getUTCFullYear()
  const month = tokyoNow.getUTCMonth()
  return {
    today: tokyoNow.toISOString().slice(0, 10),
    startDate: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
    endDate: new Date(Date.UTC(year, month + 2, 0)).toISOString().slice(0, 10),
  }
}
