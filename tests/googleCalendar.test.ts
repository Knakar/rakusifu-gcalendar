import { afterEach, describe, expect, it, vi } from "vitest"
import { syncGoogleCalendar } from "../src/googleCalendar"
import type { DailySchedule, WorkSchedule } from "../src/index"
import { managedBy } from "../src/settings"
import type { CalendarSettings } from "../src/settings"
import type { ShiftChanges, ShiftSnapshot } from "../src/shiftChanges"
import { getTokyoRange } from "../src/tokyoDate"

const EVENT_COLOR = {
  PALE_BLUE: "1",
  PALE_GREEN: "2",
  MAUVE: "3",
  PALE_RED: "4",
  YELLOW: "5",
  ORANGE: "6",
  CYAN: "7",
  GRAY: "8",
  BLUE: "9",
  GREEN: "10",
  RED: "11",
} as const

function createFakeEvent(init: {
  title: string
  start: Date
  end: Date
  description?: string
  color?: string | null
  tags?: Record<string, string>
  missingTagValue?: null | ""
}) {
  const tags = new Map<string, string>(Object.entries(init.tags ?? {}))
  const missingTagValue = init.missingTagValue ?? null
  const reminderOps: string[] = []
  const state = {
    title: init.title,
    start: init.start,
    end: init.end,
    description: init.description ?? "",
    color: init.color ?? (null as string | null),
    deleted: false,
  }

  let self: unknown
  const event = {
    state,
    tags,
    reminderOps,
    getTag: vi.fn(
      (key: string): string | null => tags.get(key) ?? missingTagValue,
    ),
    setTag: vi.fn((key: string, value: string): unknown => {
      tags.set(key, value)
      return self
    }),
    setTime: vi.fn((start: Date, end: Date): unknown => {
      state.start = start
      state.end = end
      return self
    }),
    setTitle: vi.fn((text: string): unknown => {
      state.title = text
      return self
    }),
    setDescription: vi.fn((text: string): unknown => {
      state.description = text
      return self
    }),
    setColor: vi.fn((color: string): unknown => {
      state.color = color
      return self
    }),
    removeAllReminders: vi.fn((): unknown => {
      reminderOps.push("removeAll")
      return self
    }),
    resetRemindersToDefault: vi.fn((): unknown => {
      reminderOps.push("resetToDefault")
      return self
    }),
    addPopupReminder: vi.fn((minutes: number): unknown => {
      reminderOps.push(`popup:${minutes}`)
      return self
    }),
    addEmailReminder: vi.fn((minutes: number): unknown => {
      reminderOps.push(`email:${minutes}`)
      return self
    }),
    deleteEvent: vi.fn((): void => {
      state.deleted = true
    }),
  }
  self = event

  return event
}

type FakeEvent = ReturnType<typeof createFakeEvent>

function clearEventSpies(event: FakeEvent) {
  event.getTag.mockClear()
  event.setTag.mockClear()
  event.setTime.mockClear()
  event.setTitle.mockClear()
  event.setDescription.mockClear()
  event.setColor.mockClear()
  event.removeAllReminders.mockClear()
  event.resetRemindersToDefault.mockClear()
  event.addPopupReminder.mockClear()
  event.addEmailReminder.mockClear()
  event.deleteEvent.mockClear()
  event.reminderOps.length = 0
}

function expectEventUntouched(event: FakeEvent) {
  expect(event.setTime).not.toHaveBeenCalled()
  expect(event.setTitle).not.toHaveBeenCalled()
  expect(event.setDescription).not.toHaveBeenCalled()
  expect(event.setColor).not.toHaveBeenCalled()
  expect(event.removeAllReminders).not.toHaveBeenCalled()
  expect(event.resetRemindersToDefault).not.toHaveBeenCalled()
  expect(event.addPopupReminder).not.toHaveBeenCalled()
  expect(event.addEmailReminder).not.toHaveBeenCalled()
  expect(event.setTag).not.toHaveBeenCalled()
  expect(event.deleteEvent).not.toHaveBeenCalled()
}

function createFakeCalendar(initialEvents: FakeEvent[] = []) {
  const events: FakeEvent[] = [...initialEvents]
  const getEvents = vi.fn((start: Date, end: Date) =>
    events.filter((event) => {
      if (event.state.deleted) {
        return false
      }
      if (event.state.start.getTime() === event.state.end.getTime()) {
        return (
          event.state.start.getTime() >= start.getTime() &&
          event.state.start.getTime() < end.getTime()
        )
      }
      return (
        event.state.end.getTime() > start.getTime() &&
        event.state.start.getTime() < end.getTime()
      )
    }),
  )
  const createEvent = vi.fn(
    (
      title: string,
      start: Date,
      end: Date,
      options?: { description?: string },
    ) => {
      const event = createFakeEvent({
        title,
        start,
        end,
        description: options?.description ?? "",
      })
      events.push(event)
      return event
    },
  )

  return { events, getEvents, createEvent }
}

function stubCalendarApp(options?: {
  defaultCalendar?: ReturnType<typeof createFakeCalendar> | null
  calendarsById?: Record<string, ReturnType<typeof createFakeCalendar> | null>
}) {
  const defaultCalendar =
    options && "defaultCalendar" in options
      ? options.defaultCalendar
      : createFakeCalendar()
  const calendarsById = new Map(Object.entries(options?.calendarsById ?? {}))
  const getDefaultCalendar = vi.fn(() => defaultCalendar ?? null)
  const getCalendarById = vi.fn((id: string) => calendarsById.get(id) ?? null)

  vi.stubGlobal("CalendarApp", {
    getDefaultCalendar,
    getCalendarById,
    EventColor: EVENT_COLOR,
  })

  return { defaultCalendar, getDefaultCalendar, getCalendarById }
}

function createSettings(
  overrides: Partial<CalendarSettings> = {},
): CalendarSettings {
  return {
    calendarId: overrides.calendarId ?? "primary",
    title: overrides.title ?? "シフト",
    includePositionInTitle: overrides.includePositionInTitle ?? true,
    color: overrides.color !== undefined ? overrides.color : null,
    positionColors: overrides.positionColors ?? {},
    reminders: overrides.reminders !== undefined ? overrides.reminders : null,
    showManagedLabel: overrides.showManagedLabel ?? true,
    managedLabel:
      overrides.managedLabel ?? "らくしふから自動登録 (rakusifu-gcalendar)",
  }
}

function createWork(overrides: Partial<WorkSchedule> = {}): WorkSchedule {
  return {
    id: overrides.id ?? 1001,
    position: overrides.position !== undefined ? overrides.position : "ホール",
    startTime: overrides.startTime ?? { hour: 9, minute: 0 },
    endTime: overrides.endTime ?? { hour: 17, minute: 0 },
    restTimes: overrides.restTimes ?? [],
  }
}

const DEFAULT_NOW = new Date("2026-04-15T12:00:00+09:00")

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("syncGoogleCalendar", () => {
  it.each([
    { id: "1", eventColor: EVENT_COLOR.PALE_BLUE },
    { id: "2", eventColor: EVENT_COLOR.PALE_GREEN },
    { id: "3", eventColor: EVENT_COLOR.MAUVE },
    { id: "4", eventColor: EVENT_COLOR.PALE_RED },
    { id: "5", eventColor: EVENT_COLOR.YELLOW },
    { id: "6", eventColor: EVENT_COLOR.ORANGE },
    { id: "7", eventColor: EVENT_COLOR.CYAN },
    { id: "8", eventColor: EVENT_COLOR.GRAY },
    { id: "9", eventColor: EVENT_COLOR.BLUE },
    { id: "10", eventColor: EVENT_COLOR.GREEN },
    { id: "11", eventColor: EVENT_COLOR.RED },
  ])(
    "C01: 色 ID $id を同期すると対応する EventColor ($eventColor) を setColor に渡す",
    ({ id, eventColor }) => {
      const calendar = createFakeCalendar()
      stubCalendarApp({ defaultCalendar: calendar })

      syncGoogleCalendar(
        [{ date: "2026-04-20", schedules: [createWork({ id: 101 })] }],
        createSettings({ color: id }),
        DEFAULT_NOW,
      )

      expect(calendar.events).toHaveLength(1)
      expect(calendar.events[0]?.setColor).toHaveBeenCalledTimes(1)
      expect(calendar.events[0]?.setColor).toHaveBeenCalledWith(eventColor)
    },
  )

  it("C04: 非 null の position が positionColors の自前のキーと完全一致すれば上書き色を優先し、基本色が null でも適用し、プロトタイプキーは無視する", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const days: DailySchedule[] = [
      {
        date: "2026-04-20",
        schedules: [
          createWork({ id: 401, position: "ホール" }),
          createWork({ id: 402, position: "ホール " }),
          createWork({ id: 403, position: "toString" }),
        ],
      },
    ]

    syncGoogleCalendar(
      days,
      createSettings({ color: "9", positionColors: { ホール: "11" } }),
      DEFAULT_NOW,
    )

    expect(calendar.events[0]?.setColor).toHaveBeenCalledWith(EVENT_COLOR.RED)
    expect(calendar.events[1]?.setColor).toHaveBeenCalledWith(EVENT_COLOR.BLUE)
    expect(calendar.events[2]?.setColor).toHaveBeenCalledWith(EVENT_COLOR.BLUE)

    const calendarNoBase = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendarNoBase })

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({ id: 404, position: "ホール" }),
            createWork({ id: 405, position: "constructor" }),
          ],
        },
      ],
      createSettings({ color: null, positionColors: { ホール: "10" } }),
      DEFAULT_NOW,
    )

    expect(calendarNoBase.events[0]?.setColor).toHaveBeenCalledWith(
      EVENT_COLOR.GREEN,
    )
    expect(calendarNoBase.events[1]?.setColor).not.toHaveBeenCalled()
  })

  it("C05: 不一致または position が null は基本色を使い、解決結果が null なら作成・更新とも setColor せず更新時は既存色を維持する", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({ id: 501, position: "キッチン" }),
            createWork({ id: 502, position: null }),
          ],
        },
      ],
      createSettings({ color: "5", positionColors: { ホール: "11" } }),
      DEFAULT_NOW,
    )

    expect(calendar.events[0]?.setColor).toHaveBeenCalledWith(
      EVENT_COLOR.YELLOW,
    )
    expect(calendar.events[1]?.setColor).toHaveBeenCalledWith(
      EVENT_COLOR.YELLOW,
    )

    const existingEvent = calendar.events[0]
    expect(existingEvent).toBeDefined()
    if (existingEvent === undefined) {
      return
    }
    clearEventSpies(existingEvent)

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({ id: 501, position: "キッチン" }),
            createWork({ id: 503, position: null }),
          ],
        },
      ],
      createSettings({ color: null, positionColors: {} }),
      DEFAULT_NOW,
    )

    expect(existingEvent.setTitle).toHaveBeenCalledTimes(1)
    expect(existingEvent.setColor).not.toHaveBeenCalled()
    expect(existingEvent.state.color).toBe(EVENT_COLOR.YELLOW)

    const createdNoColor = calendar.events.find(
      (e) => e.tags.get("shiftId") === "503",
    )
    expect(createdNoColor).toBeDefined()
    expect(createdNoColor?.setColor).not.toHaveBeenCalled()
  })

  it("R01: reminders が null のとき新規は通知操作なし、変更更新時は resetRemindersToDefault() のみ呼ぶ", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const days: DailySchedule[] = [
      { date: "2026-04-20", schedules: [createWork({ id: 601 })] },
    ]

    syncGoogleCalendar(days, createSettings({ reminders: null }), DEFAULT_NOW)

    const event = calendar.events[0]
    expect(event).toBeDefined()
    if (event === undefined) {
      return
    }
    expect(event.removeAllReminders).not.toHaveBeenCalled()
    expect(event.resetRemindersToDefault).not.toHaveBeenCalled()
    expect(event.addPopupReminder).not.toHaveBeenCalled()
    expect(event.addEmailReminder).not.toHaveBeenCalled()

    clearEventSpies(event)
    syncGoogleCalendar(
      days,
      createSettings({ title: "シフト変更", reminders: null }),
      DEFAULT_NOW,
    )

    expect(event.resetRemindersToDefault).toHaveBeenCalledTimes(1)
    expect(event.removeAllReminders).not.toHaveBeenCalled()
    expect(event.addPopupReminder).not.toHaveBeenCalled()
    expect(event.addEmailReminder).not.toHaveBeenCalled()
  })

  it("R02: reminders が [] のとき新規・更新とも通知操作は removeAllReminders() だけ", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const days: DailySchedule[] = [
      { date: "2026-04-20", schedules: [createWork({ id: 602 })] },
    ]

    syncGoogleCalendar(days, createSettings({ reminders: [] }), DEFAULT_NOW)

    const event = calendar.events[0]
    expect(event).toBeDefined()
    if (event === undefined) {
      return
    }
    expect(event.reminderOps).toEqual(["removeAll"])

    clearEventSpies(event)
    syncGoogleCalendar(
      days,
      createSettings({ title: "シフト変更", reminders: [] }),
      DEFAULT_NOW,
    )

    expect(event.reminderOps).toEqual(["removeAll"])
  })

  it("R03: 有効な通知配列のとき全削除を1回行い、配列順に popup・email を登録し 0 分もそのまま渡す（新規・更新）", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const days: DailySchedule[] = [
      { date: "2026-04-20", schedules: [createWork({ id: 603 })] },
    ]
    const reminders = [
      { method: "popup" as const, minutes: 0 },
      { method: "email" as const, minutes: 60 },
      { method: "popup" as const, minutes: 15 },
    ]

    syncGoogleCalendar(days, createSettings({ reminders }), DEFAULT_NOW)

    const event = calendar.events[0]
    expect(event).toBeDefined()
    if (event === undefined) {
      return
    }
    expect(event.reminderOps).toEqual([
      "removeAll",
      "popup:0",
      "email:60",
      "popup:15",
    ])
    expect(event.resetRemindersToDefault).not.toHaveBeenCalled()

    clearEventSpies(event)
    syncGoogleCalendar(
      days,
      createSettings({ title: "シフト更新", reminders }),
      DEFAULT_NOW,
    )

    expect(event.reminderOps).toEqual([
      "removeAll",
      "popup:0",
      "email:60",
      "popup:15",
    ])
    expect(event.resetRemindersToDefault).not.toHaveBeenCalled()
  })

  it("E01: 東京の 2026-12-31 22:05-25:30 と 24:00 境界を UTC へ変換し shiftDate は元の日付を保つ", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [
        {
          date: "2026-12-31",
          schedules: [
            createWork({
              id: 701,
              startTime: { hour: 22, minute: 5 },
              endTime: { hour: 25, minute: 30 },
            }),
            createWork({
              id: 702,
              startTime: { hour: 20, minute: 0 },
              endTime: { hour: 24, minute: 0 },
            }),
            createWork({
              id: 703,
              startTime: { hour: 24, minute: 0 },
              endTime: { hour: 25, minute: 0 },
            }),
          ],
        },
      ],
      createSettings(),
      new Date("2026-12-15T12:00:00+09:00"),
    )

    expect(calendar.events).toHaveLength(3)

    expect(calendar.events[0]?.state.start.getTime()).toBe(
      Date.parse("2026-12-31T13:05:00Z"),
    )
    expect(calendar.events[0]?.state.end.getTime()).toBe(
      Date.parse("2026-12-31T16:30:00Z"),
    )
    expect(calendar.events[0]?.tags.get("shiftDate")).toBe("2026-12-31")

    expect(calendar.events[1]?.state.start.getTime()).toBe(
      Date.parse("2026-12-31T11:00:00Z"),
    )
    expect(calendar.events[1]?.state.end.getTime()).toBe(
      Date.parse("2026-12-31T15:00:00Z"),
    )
    expect(calendar.events[1]?.tags.get("shiftDate")).toBe("2026-12-31")

    expect(calendar.events[2]?.state.start.getTime()).toBe(
      Date.parse("2026-12-31T15:00:00Z"),
    )
    expect(calendar.events[2]?.state.end.getTime()).toBe(
      Date.parse("2026-12-31T16:00:00Z"),
    )
    expect(calendar.events[2]?.tags.get("shiftDate")).toBe("2026-12-31")
  })

  it("E02: includePositionInTitle が true で position が非 null のときタイトルに title とポジションの両方を含める", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [createWork({ id: 704, position: "ホール" })],
        },
      ],
      createSettings({ title: "バイト", includePositionInTitle: true }),
      DEFAULT_NOW,
    )

    const title = calendar.events[0]?.state.title ?? ""
    expect(title).toContain("バイト")
    expect(title).toContain("ホール")
  })

  it("E03: includePositionInTitle が false または position が null のときタイトルは title のみ", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [createWork({ id: 705, position: "ホール" })],
        },
      ],
      createSettings({ title: "バイト", includePositionInTitle: false }),
      DEFAULT_NOW,
    )

    expect(calendar.events[0]?.state.title).toBe("バイト")

    const calendar2 = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar2 })

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [createWork({ id: 706, position: null })],
        },
      ],
      createSettings({ title: "バイト", includePositionInTitle: true }),
      DEFAULT_NOW,
    )

    expect(calendar2.events[0]?.state.title).toBe("バイト")
  })

  it.each([true, false])(
    "E04: includePositionInTitle=%s でもポジションあり・複数休憩を説明に入力順で表示する",
    (includePositionInTitle) => {
      const calendar = createFakeCalendar()
      stubCalendarApp({ defaultCalendar: calendar })

      syncGoogleCalendar(
        [
          {
            date: "2026-04-20",
            schedules: [
              createWork({
                id: 707,
                position: "キッチン",
                startTime: { hour: 9, minute: 0 },
                endTime: { hour: 25, minute: 0 },
                restTimes: [
                  {
                    startTime: { hour: 15, minute: 5 },
                    endTime: { hour: 15, minute: 15 },
                  },
                  {
                    startTime: { hour: 9, minute: 5 },
                    endTime: { hour: 9, minute: 15 },
                  },
                  {
                    startTime: { hour: 24, minute: 0 },
                    endTime: { hour: 24, minute: 30 },
                  },
                ],
              }),
            ],
          },
        ],
        createSettings({ includePositionInTitle }),
        DEFAULT_NOW,
      )

      const desc = calendar.events[0]?.state.description ?? ""
      expect(desc).toContain("キッチン")
      const idx1 = desc.indexOf("15:05-15:15")
      const idx2 = desc.indexOf("09:05-09:15")
      const idx3 = desc.indexOf("24:00-24:30")
      expect(idx1).toBeGreaterThanOrEqual(0)
      expect(idx2).toBeGreaterThan(idx1)
      expect(idx3).toBeGreaterThan(idx2)
    },
  )

  it("E05: ポジションなし・休憩なしのとき説明にポジションや null を表示せず休憩なしと分かる表示にする", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({ id: 708, position: null, restTimes: [] }),
          ],
        },
      ],
      createSettings({ showManagedLabel: false }),
      DEFAULT_NOW,
    )

    const desc = calendar.events[0]?.state.description ?? ""
    expect(desc).not.toContain("ポジション")
    expect(desc).not.toContain("null")
    expect(desc).toMatch(/休憩.*なし/)
  })

  it("E06: showManagedLabel が true のみ説明末尾に既定または指定の managedLabel を付け、false は付けない", () => {
    const calendarDefault = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendarDefault })
    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 709 })] }],
      createSettings({ showManagedLabel: true }),
      DEFAULT_NOW,
    )
    expect(
      (calendarDefault.events[0]?.state.description ?? "")
        .trimEnd()
        .endsWith("らくしふから自動登録 (rakusifu-gcalendar)"),
    ).toBe(true)

    const calendarCustom = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendarCustom })
    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 710 })] }],
      createSettings({
        showManagedLabel: true,
        managedLabel: "カスタム自動登録ラベル",
      }),
      DEFAULT_NOW,
    )
    expect(
      (calendarCustom.events[0]?.state.description ?? "")
        .trimEnd()
        .endsWith("カスタム自動登録ラベル"),
    ).toBe(true)

    const calendarHidden = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendarHidden })
    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 711 })] }],
      createSettings({
        showManagedLabel: false,
        managedLabel: "カスタム自動登録ラベル",
      }),
      DEFAULT_NOW,
    )
    const hiddenDesc = calendarHidden.events[0]?.state.description ?? ""
    expect(hiddenDesc).not.toContain("カスタム自動登録ラベル")
    expect(hiddenDesc).not.toContain("rakusifu-gcalendar")
  })

  it("E07: 作成・変更更新（ラベル非表示含む）で4タグを設定し fingerprint は空でなく実行時刻に依存せず安定する", () => {
    const days: DailySchedule[] = [
      { date: "2026-04-20", schedules: [createWork({ id: 12345 })] },
    ]
    const settings = createSettings({ showManagedLabel: false })

    const calendar1 = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar1 })
    syncGoogleCalendar(days, settings, new Date("2026-04-15T09:00:00+09:00"))

    const event1 = calendar1.events[0]
    expect(event1).toBeDefined()
    if (event1 === undefined) {
      return
    }
    expect(event1.tags.get("managedBy")).toBe("rakusifu-gcalendar")
    expect(event1.tags.get("shiftId")).toBe("12345")
    expect(event1.tags.get("shiftDate")).toBe("2026-04-20")
    const fp1 = event1.tags.get("fingerprint")
    expect(typeof fp1).toBe("string")
    expect(fp1?.length).toBeGreaterThan(0)

    const calendar2 = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar2 })
    syncGoogleCalendar(days, settings, new Date("2026-04-25T21:00:00+09:00"))
    expect(calendar2.events[0]?.tags.get("fingerprint")).toBe(fp1)

    clearEventSpies(event1)
    stubCalendarApp({ defaultCalendar: calendar1 })
    syncGoogleCalendar(
      days,
      createSettings({ title: "変更後", showManagedLabel: false }),
      new Date("2026-04-16T09:00:00+09:00"),
    )
    expect(event1.setTag).toHaveBeenCalledWith(
      "managedBy",
      "rakusifu-gcalendar",
    )
    expect(event1.setTag).toHaveBeenCalledWith("shiftId", "12345")
    expect(event1.setTag).toHaveBeenCalledWith("shiftDate", "2026-04-20")
    const fpUpdated = event1.tags.get("fingerprint")
    expect(typeof fpUpdated).toBe("string")
    expect(fpUpdated?.length).toBeGreaterThan(0)
    expect(fpUpdated).not.toBe(fp1)
  })

  it("D01: managedBy が欠落または別値の予定はタグや時間が一致しても変更・削除せず重複を許して新規作成する", () => {
    const unmanagedMissing = createFakeEvent({
      title: "手動予定",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: { shiftId: "801", shiftDate: "2026-04-20" },
    })
    const unmanagedEmpty = createFakeEvent({
      title: "空タグ予定",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: { shiftId: "802", shiftDate: "2026-04-20" },
      missingTagValue: "",
    })
    const otherTool = createFakeEvent({
      title: "別ツール予定",
      start: new Date("2026-04-21T09:00:00+09:00"),
      end: new Date("2026-04-21T17:00:00+09:00"),
      tags: {
        managedBy: "other-tool",
        shiftId: "803",
        shiftDate: "2026-04-21",
      },
    })

    const calendar = createFakeCalendar([
      unmanagedMissing,
      unmanagedEmpty,
      otherTool,
    ])
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 801 })] }],
      createSettings(),
      DEFAULT_NOW,
    )

    expectEventUntouched(unmanagedMissing)
    expectEventUntouched(unmanagedEmpty)
    expectEventUntouched(otherTool)
    expect(calendar.createEvent).toHaveBeenCalledTimes(1)
    expect(calendar.events).toHaveLength(4)
    expect(calendar.events[3]?.tags.get("shiftId")).toBe("801")
    expect(calendar.events[3]?.tags.get("managedBy")).toBe("rakusifu-gcalendar")
  })

  it("D02: 同じ shiftId の管理予定がなければ過去分や同日同時間の別 ID も含め1件ずつ作成し色・通知・タグを反映する", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const days: DailySchedule[] = [
      {
        date: "2026-04-03",
        schedules: [createWork({ id: 810, position: "ホール" })],
      },
      {
        date: "2026-04-20",
        schedules: [
          createWork({ id: 811, position: "ホール" }),
          createWork({ id: 812, position: "キッチン" }),
        ],
      },
    ]

    syncGoogleCalendar(
      days,
      createSettings({
        color: "9",
        reminders: [{ method: "popup", minutes: 10 }],
      }),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).toHaveBeenCalledTimes(3)
    expect(calendar.events.map((e) => e.tags.get("shiftId"))).toEqual([
      "810",
      "811",
      "812",
    ])
    for (const event of calendar.events) {
      expect(event.state.color).toBe(EVENT_COLOR.BLUE)
      expect(event.reminderOps).toEqual(["removeAll", "popup:10"])
      expect(event.tags.get("managedBy")).toBe("rakusifu-gcalendar")
    }
  })

  it("D03: 管理予定の shiftId と fingerprint が一致するとき作成・変更・削除はすべて行わず再実行しても冪等", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const days: DailySchedule[] = [
      { date: "2026-04-20", schedules: [createWork({ id: 820 })] },
    ]
    const settings = createSettings({
      color: "9",
      reminders: [{ method: "popup", minutes: 30 }],
    })

    syncGoogleCalendar(days, settings, DEFAULT_NOW)
    const event = calendar.events[0]
    expect(event).toBeDefined()
    if (event === undefined) {
      return
    }
    const snapshot = {
      title: event.state.title,
      start: event.state.start.getTime(),
      end: event.state.end.getTime(),
      description: event.state.description,
      color: event.state.color,
      tags: Object.fromEntries(event.tags.entries()),
    }

    calendar.createEvent.mockClear()
    clearEventSpies(event)

    syncGoogleCalendar(days, settings, DEFAULT_NOW)

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expectEventUntouched(event)
    expect({
      title: event.state.title,
      start: event.state.start.getTime(),
      end: event.state.end.getTime(),
      description: event.state.description,
      color: event.state.color,
      tags: Object.fromEntries(event.tags.entries()),
    }).toEqual(snapshot)
  })

  it.each<{
    label: string
    fingerprint: string | undefined
    missingTagValue: null | ""
  }>([
    {
      label: "fingerprint が異なる",
      fingerprint: "stale-fingerprint",
      missingTagValue: null,
    },
    {
      label: "fingerprint が欠落 (null)",
      fingerprint: undefined,
      missingTagValue: null,
    },
    {
      label: "fingerprint が空文字",
      fingerprint: undefined,
      missingTagValue: "",
    },
  ])(
    "D04: 同じ shiftId で $label のとき既存予定をインプレース更新し再作成しない",
    ({ fingerprint, missingTagValue }) => {
      const tags: Record<string, string> = {
        managedBy: "rakusifu-gcalendar",
        shiftId: "830",
        shiftDate: "2026-04-20",
      }
      if (fingerprint !== undefined) {
        tags["fingerprint"] = fingerprint
      }
      const existing = createFakeEvent({
        title: "古いタイトル",
        start: new Date("2026-04-20T08:00:00+09:00"),
        end: new Date("2026-04-20T12:00:00+09:00"),
        description: "古い説明",
        tags,
        missingTagValue,
      })

      const calendar = createFakeCalendar([existing])
      stubCalendarApp({ defaultCalendar: calendar })

      syncGoogleCalendar(
        [{ date: "2026-04-20", schedules: [createWork({ id: 830 })] }],
        createSettings({
          color: "11",
          reminders: [{ method: "email", minutes: 20 }],
        }),
        DEFAULT_NOW,
      )

      expect(calendar.createEvent).not.toHaveBeenCalled()
      expect(existing.deleteEvent).not.toHaveBeenCalled()
      expect(existing.setTime).toHaveBeenCalledTimes(1)
      expect(existing.setTitle).toHaveBeenCalledTimes(1)
      expect(existing.setDescription).toHaveBeenCalledTimes(1)
      expect(existing.setColor).toHaveBeenCalledWith(EVENT_COLOR.RED)
      expect(existing.reminderOps).toEqual(["removeAll", "email:20"])
      expect(existing.setTag).toHaveBeenCalledWith(
        "managedBy",
        "rakusifu-gcalendar",
      )
      expect(existing.setTag).toHaveBeenCalledWith("shiftId", "830")
      expect(existing.setTag).toHaveBeenCalledWith("shiftDate", "2026-04-20")
      expect(existing.tags.get("fingerprint")).toBeTruthy()
      expect(existing.tags.get("fingerprint")).not.toBe("stale-fingerprint")
    },
  )

  it.each<{
    label: string
    initialDays: DailySchedule[]
    initialSettings: CalendarSettings
    nextDays: DailySchedule[]
    nextSettings: CalendarSettings
    verify?: (event: FakeEvent) => void
  }>([
    {
      label: "日付のみ移動（同じ ID は削除しない）",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 840 })] },
      ],
      initialSettings: createSettings({ color: "9" }),
      nextDays: [{ date: "2026-04-22", schedules: [createWork({ id: 840 })] }],
      nextSettings: createSettings({ color: "9" }),
      verify: (event) => {
        expect(event.tags.get("shiftDate")).toBe("2026-04-22")
        expect(event.state.start.getTime()).toBe(
          Date.parse("2026-04-22T00:00:00Z"),
        )
      },
    },
    {
      label: "開始・終了時刻のみ変化",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 841 })] },
      ],
      initialSettings: createSettings(),
      nextDays: [
        {
          date: "2026-04-20",
          schedules: [createWork({ id: 841, endTime: { hour: 18, minute: 0 } })],
        },
      ],
      nextSettings: createSettings(),
    },
    {
      label: "表示内容（休憩）のみ変化",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 842 })] },
      ],
      initialSettings: createSettings(),
      nextDays: [
        {
          date: "2026-04-20",
          schedules: [
            createWork({
              id: 842,
              restTimes: [
                {
                  startTime: { hour: 12, minute: 0 },
                  endTime: { hour: 13, minute: 0 },
                },
              ],
            }),
          ],
        },
      ],
      nextSettings: createSettings(),
    },
    {
      label: "表示内容（showManagedLabel）のみ変化",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 843 })] },
      ],
      initialSettings: createSettings({ showManagedLabel: true }),
      nextDays: [{ date: "2026-04-20", schedules: [createWork({ id: 843 })] }],
      nextSettings: createSettings({ showManagedLabel: false }),
    },
    {
      label: "実効色のみ変化（別色へ）",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 844 })] },
      ],
      initialSettings: createSettings({ color: "9" }),
      nextDays: [{ date: "2026-04-20", schedules: [createWork({ id: 844 })] }],
      nextSettings: createSettings({ color: "11" }),
      verify: (event) => {
        expect(event.setColor).toHaveBeenCalledWith(EVENT_COLOR.RED)
      },
    },
    {
      label: "実効色のみ null へ変化（更新は走るが setColor は呼ばず既存色維持）",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 845 })] },
      ],
      initialSettings: createSettings({ color: "9" }),
      nextDays: [{ date: "2026-04-20", schedules: [createWork({ id: 845 })] }],
      nextSettings: createSettings({ color: null }),
      verify: (event) => {
        expect(event.setColor).not.toHaveBeenCalled()
        expect(event.state.color).toBe(EVENT_COLOR.BLUE)
      },
    },
    {
      label: "通知の順序のみ変化",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 846 })] },
      ],
      initialSettings: createSettings({
        reminders: [
          { method: "popup", minutes: 10 },
          { method: "email", minutes: 30 },
        ],
      }),
      nextDays: [{ date: "2026-04-20", schedules: [createWork({ id: 846 })] }],
      nextSettings: createSettings({
        reminders: [
          { method: "email", minutes: 30 },
          { method: "popup", minutes: 10 },
        ],
      }),
      verify: (event) => {
        expect(event.reminderOps).toEqual(["removeAll", "email:30", "popup:10"])
      },
    },
    {
      label: "通知のみ null へ変化（resetRemindersToDefault が呼ばれる）",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 847 })] },
      ],
      initialSettings: createSettings({
        reminders: [{ method: "popup", minutes: 30 }],
      }),
      nextDays: [{ date: "2026-04-20", schedules: [createWork({ id: 847 })] }],
      nextSettings: createSettings({ reminders: null }),
      verify: (event) => {
        expect(event.reminderOps).toEqual(["resetToDefault"])
      },
    },
    {
      label: "通知のみ null から [] へ変化（removeAllReminders が呼ばれる）",
      initialDays: [
        { date: "2026-04-20", schedules: [createWork({ id: 848 })] },
      ],
      initialSettings: createSettings({ reminders: null }),
      nextDays: [{ date: "2026-04-20", schedules: [createWork({ id: 848 })] }],
      nextSettings: createSettings({ reminders: [] }),
      verify: (event) => {
        expect(event.reminderOps).toEqual(["removeAll"])
      },
    },
  ])(
    "D05: $label のとき fingerprint が変わり D04 で既存予定を更新する",
    ({ initialDays, initialSettings, nextDays, nextSettings, verify }) => {
      const calendar = createFakeCalendar()
      stubCalendarApp({ defaultCalendar: calendar })

      syncGoogleCalendar(initialDays, initialSettings, DEFAULT_NOW)
      const event = calendar.events[0]
      expect(event).toBeDefined()
      if (event === undefined) {
        return
      }
      const prevFingerprint = event.tags.get("fingerprint")

      calendar.createEvent.mockClear()
      clearEventSpies(event)

      syncGoogleCalendar(nextDays, nextSettings, DEFAULT_NOW)

      expect(calendar.createEvent).not.toHaveBeenCalled()
      expect(event.deleteEvent).not.toHaveBeenCalled()
      expect(event.setTime).toHaveBeenCalledTimes(1)
      expect(event.setTitle).toHaveBeenCalledTimes(1)
      expect(event.setDescription).toHaveBeenCalledTimes(1)
      expect(event.tags.get("fingerprint")).not.toBe(prevFingerprint)
      verify?.(event)
    },
  )

  it("D06: 今回含まれない管理予定のうち T ≤ shiftDate ≤ D（両端含む）を削除し、最後のシフト日で範囲を短縮せず空取得でも実施する", () => {
    const atT = createFakeEvent({
      title: "シフト",
      start: new Date("2026-04-15T09:00:00+09:00"),
      end: new Date("2026-04-15T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "860",
        shiftDate: "2026-04-15",
        fingerprint: "fp-860",
      },
    })
    const kept = createFakeEvent({
      title: "シフト",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "861",
        shiftDate: "2026-04-20",
        fingerprint: "fp-861",
      },
    })
    const atD = createFakeEvent({
      title: "シフト",
      start: new Date("2026-05-31T09:00:00+09:00"),
      end: new Date("2026-05-31T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "862",
        shiftDate: "2026-05-31",
        fingerprint: "fp-862",
      },
    })

    const calendar = createFakeCalendar([atT, kept, atD])
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 861 })] }],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(atT.deleteEvent).toHaveBeenCalledTimes(1)
    expect(kept.deleteEvent).not.toHaveBeenCalled()
    expect(atD.deleteEvent).toHaveBeenCalledTimes(1)

    syncGoogleCalendar([], createSettings(), DEFAULT_NOW)
    expect(kept.deleteEvent).toHaveBeenCalledTimes(1)
  })

  it("D07: shiftDate が T より前・D より後・欠落・空文字の管理予定は削除せず、前月末の深夜勤務が S に重なってもタグの日付で保護する", () => {
    const beforeT = createFakeEvent({
      title: "昨日分",
      start: new Date("2026-04-14T09:00:00+09:00"),
      end: new Date("2026-04-14T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "870",
        shiftDate: "2026-04-14",
        fingerprint: "fp",
      },
    })
    const afterD = createFakeEvent({
      title: "範囲外",
      start: new Date("2026-05-31T23:30:00+09:00"),
      end: new Date("2026-06-01T02:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "871",
        shiftDate: "2026-06-01",
        fingerprint: "fp",
      },
    })
    const missingDate = createFakeEvent({
      title: "日付欠落",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "872",
        fingerprint: "fp",
      },
    })
    const emptyDate = createFakeEvent({
      title: "日付空",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "873",
        shiftDate: "",
        fingerprint: "fp",
      },
    })

    const calendar = createFakeCalendar([
      beforeT,
      afterD,
      missingDate,
      emptyDate,
    ])
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar([], createSettings(), DEFAULT_NOW)

    expect(beforeT.deleteEvent).not.toHaveBeenCalled()
    expect(afterD.deleteEvent).not.toHaveBeenCalled()
    expect(missingDate.deleteEvent).not.toHaveBeenCalled()
    expect(emptyDate.deleteEvent).not.toHaveBeenCalled()

    const prevMonthLateNight = createFakeEvent({
      title: "前月末深夜勤務",
      start: new Date("2026-03-31T22:00:00+09:00"),
      end: new Date("2026-04-01T02:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "874",
        shiftDate: "2026-03-31",
        fingerprint: "fp",
      },
    })
    const firstDayCalendar = createFakeCalendar([prevMonthLateNight])
    stubCalendarApp({ defaultCalendar: firstDayCalendar })

    syncGoogleCalendar(
      [],
      createSettings(),
      new Date("2026-04-01T09:00:00+09:00"),
    )

    expect(prevMonthLateNight.deleteEvent).not.toHaveBeenCalled()
  })

  it("D08: calendarId が primary はデフォルトを使用し、それ以外は getCalendarById で検索、対象が null なら例外で代替先へ書き込まない", () => {
    const defaultCal = createFakeCalendar()
    const customCal = createFakeCalendar()
    const { getDefaultCalendar, getCalendarById } = stubCalendarApp({
      defaultCalendar: defaultCal,
      calendarsById: {
        "work@group.calendar.google.com": customCal,
        "missing@group.calendar.google.com": null,
      },
    })

    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 880 })] }],
      createSettings({ calendarId: "primary" }),
      DEFAULT_NOW,
    )
    expect(getDefaultCalendar).toHaveBeenCalledTimes(1)
    expect(getCalendarById).not.toHaveBeenCalled()
    expect(defaultCal.createEvent).toHaveBeenCalledTimes(1)

    getDefaultCalendar.mockClear()
    getCalendarById.mockClear()

    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 881 })] }],
      createSettings({ calendarId: "work@group.calendar.google.com" }),
      DEFAULT_NOW,
    )
    expect(getDefaultCalendar).not.toHaveBeenCalled()
    expect(getCalendarById).toHaveBeenCalledWith(
      "work@group.calendar.google.com",
    )
    expect(customCal.createEvent).toHaveBeenCalledTimes(1)

    getDefaultCalendar.mockClear()
    defaultCal.createEvent.mockClear()

    expect(() =>
      syncGoogleCalendar(
        [{ date: "2026-04-20", schedules: [createWork({ id: 882 })] }],
        createSettings({ calendarId: "missing@group.calendar.google.com" }),
        DEFAULT_NOW,
      ),
    ).toThrow()
    expect(getDefaultCalendar).not.toHaveBeenCalled()
    expect(defaultCal.createEvent).not.toHaveBeenCalled()

    stubCalendarApp({ defaultCalendar: null })
    expect(() =>
      syncGoogleCalendar(
        [],
        createSettings({ calendarId: "primary" }),
        DEFAULT_NOW,
      ),
    ).toThrow()
  })

  it("D09: managedBy が一致しても shiftId が欠落または空文字なら照合対象外とし、更新・削除せず新規作成も妨げない", () => {
    const missingId = createFakeEvent({
      title: "シフト",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })
    const emptyId = createFakeEvent({
      title: "シフト",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })

    const calendar = createFakeCalendar([missingId, emptyId])
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [createWork({ id: 890 })] }],
      createSettings(),
      DEFAULT_NOW,
    )

    expectEventUntouched(missingId)
    expectEventUntouched(emptyId)
    expect(calendar.createEvent).toHaveBeenCalledTimes(1)
    expect(calendar.events[2]?.tags.get("shiftId")).toBe("890")
  })
})

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

function tokyoDateMs(date: string, hour: number, minute: number): Date {
  return new Date(
    Date.parse(`${date}T00:00:00+09:00`) + (hour * 60 + minute) * 60_000,
  )
}

function createSnapshot(overrides: Partial<ShiftSnapshot> = {}): ShiftSnapshot {
  return {
    id: overrides.id ?? 1001,
    date: overrides.date ?? "2026-04-20",
    position: overrides.position !== undefined ? overrides.position : "ホール",
    startTime: overrides.startTime ?? { hour: 9, minute: 0 },
    endTime: overrides.endTime ?? { hour: 17, minute: 0 },
    restTimes: overrides.restTimes ?? [],
  }
}

function buildDisplayFields(
  snapshot: ShiftSnapshot,
  settings: CalendarSettings,
) {
  const start = tokyoDateMs(
    snapshot.date,
    snapshot.startTime.hour,
    snapshot.startTime.minute,
  )
  const end = tokyoDateMs(
    snapshot.date,
    snapshot.endTime.hour,
    snapshot.endTime.minute,
  )
  const title =
    settings.includePositionInTitle && snapshot.position !== null
      ? `${settings.title} (${snapshot.position})`
      : settings.title
  const lines: string[] = []
  if (snapshot.position !== null) {
    lines.push(`ポジション: ${snapshot.position}`)
  }
  if (snapshot.restTimes.length > 0) {
    lines.push(
      `休憩: ${snapshot.restTimes
        .map(
          (r) =>
            `${pad2(r.startTime.hour)}:${pad2(r.startTime.minute)}-${pad2(r.endTime.hour)}:${pad2(r.endTime.minute)}`,
        )
        .join(", ")}`,
    )
  } else {
    lines.push("休憩なし")
  }
  if (settings.showManagedLabel) {
    lines.push(settings.managedLabel)
  }
  const description = lines.join("\n")
  const resolvedColor =
    snapshot.position !== null &&
    Object.prototype.hasOwnProperty.call(
      settings.positionColors,
      snapshot.position,
    )
      ? (settings.positionColors[snapshot.position] ?? settings.color)
      : settings.color
  const remindersTuple =
    settings.reminders === null
      ? null
      : settings.reminders.map((r) => [r.method, r.minutes])
  const fingerprint = JSON.stringify([
    snapshot.date,
    start.getTime(),
    end.getTime(),
    title,
    description,
    resolvedColor,
    remindersTuple,
  ])
  return { start, end, title, description, resolvedColor, fingerprint }
}

function createLegacyEvent(
  snapshot: ShiftSnapshot,
  settings: CalendarSettings = createSettings(),
): FakeEvent {
  const { start, end, title, description, resolvedColor, fingerprint } =
    buildDisplayFields(snapshot, settings)
  return createFakeEvent({
    title,
    start,
    end,
    description,
    color: resolvedColor,
    tags: {
      managedBy,
      shiftId: String(snapshot.id),
      shiftDate: snapshot.date,
      fingerprint,
    },
  })
}

function createMigratedEvent(
  snapshot: ShiftSnapshot,
  settings: CalendarSettings = createSettings(),
): FakeEvent {
  const { start, end, title, description, resolvedColor, fingerprint } =
    buildDisplayFields(snapshot, settings)
  return createFakeEvent({
    title,
    start,
    end,
    description,
    color: resolvedColor,
    tags: {
      managedBy,
      shiftId: String(snapshot.id),
      shiftDate: snapshot.date,
      fingerprint,
      shiftSnapshot: JSON.stringify(snapshot),
    },
  })
}

function sortById<T extends { id: number }>(items: readonly T[]): T[] {
  return items.slice().sort((a, b) => a.id - b.id)
}

function sortUpdatedById(
  items: ShiftChanges["updated"],
): ShiftChanges["updated"] {
  return items.slice().sort((a, b) => a.after.id - b.after.id)
}

function parseSnapshotTag(event: FakeEvent | undefined): ShiftSnapshot {
  const raw = event?.tags.get("shiftSnapshot")
  expect(typeof raw).toBe("string")
  return JSON.parse(raw ?? "") as ShiftSnapshot
}

describe("syncGoogleCalendar 変更検知", () => {
  it("D01: 前回も今回も空のとき差分はすべて空配列", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar([], createSettings(), DEFAULT_NOW)

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(changes).toEqual({ added: [], updated: [], deleted: [] })
  })

  it("D02: 範囲内の新 ID は予定を作り5タグを保存し added に全項目を1件返す", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const work = createWork({
      id: 201,
      position: "ホール",
      startTime: { hour: 9, minute: 30 },
      endTime: { hour: 18, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 45 },
        },
      ],
    })
    const expectedSnapshot: ShiftSnapshot = { date: "2026-04-20", ...work }

    const changes = syncGoogleCalendar(
      [{ date: "2026-04-20", schedules: [work] }],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.events).toHaveLength(1)
    const created = calendar.events[0]
    expect(created?.tags.get("managedBy")).toBe(managedBy)
    expect(created?.tags.get("shiftId")).toBe("201")
    expect(created?.tags.get("shiftDate")).toBe("2026-04-20")
    expect(created?.tags.get("fingerprint")).toBeTruthy()
    expect(parseSnapshotTag(created)).toEqual(expectedSnapshot)
    expect(changes).toEqual({
      added: [expectedSnapshot],
      updated: [],
      deleted: [],
    })
  })

  it("D03: 同じ ID で勤務日だけ範囲内移動すると既存予定の日時・タグを更新し changedFields=['date'] を返す", () => {
    const before = createSnapshot({ id: 301, date: "2026-04-20" })
    const after = createSnapshot({ id: 301, date: "2026-04-25" })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            {
              id: after.id,
              position: after.position,
              startTime: after.startTime,
              endTime: after.endTime,
              restTimes: after.restTimes,
            },
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(existing.deleteEvent).not.toHaveBeenCalled()
    expect(existing.setTime).toHaveBeenCalledTimes(1)
    expect(existing.state.start.getTime()).toBe(
      tokyoDateMs("2026-04-25", 9, 0).getTime(),
    )
    expect(existing.state.end.getTime()).toBe(
      tokyoDateMs("2026-04-25", 17, 0).getTime(),
    )
    expect(existing.tags.get("shiftDate")).toBe("2026-04-25")
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["date"] }],
      deleted: [],
    })
  })

  it("D04: 開始の分だけ変化すると同じ予定を更新し startTime のみ記録する", () => {
    const before = createSnapshot({
      id: 401,
      startTime: { hour: 9, minute: 0 },
    })
    const after = createSnapshot({
      id: 401,
      startTime: { hour: 9, minute: 30 },
    })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              startTime: after.startTime,
              endTime: after.endTime,
              position: after.position,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(existing.deleteEvent).not.toHaveBeenCalled()
    expect(existing.setTime).toHaveBeenCalledTimes(1)
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["startTime"] }],
      deleted: [],
    })
  })

  it("D05: 終了の時だけ変化すると同じ予定を更新し endTime のみ記録する", () => {
    const before = createSnapshot({
      id: 501,
      endTime: { hour: 17, minute: 0 },
    })
    const after = createSnapshot({
      id: 501,
      endTime: { hour: 18, minute: 0 },
    })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              startTime: after.startTime,
              endTime: after.endTime,
              position: after.position,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(existing.deleteEvent).not.toHaveBeenCalled()
    expect(existing.setTime).toHaveBeenCalledTimes(1)
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["endTime"] }],
      deleted: [],
    })
  })

  it.each<{
    label: string
    beforePos: string | null
    afterPos: string | null
    expectedColor: string
    expectedDescLine: string | null
  }>([
    {
      label: "ホール -> キッチン",
      beforePos: "ホール",
      afterPos: "キッチン",
      expectedColor: EVENT_COLOR.GREEN,
      expectedDescLine: "ポジション: キッチン",
    },
    {
      label: "ホール -> null",
      beforePos: "ホール",
      afterPos: null,
      expectedColor: EVENT_COLOR.BLUE,
      expectedDescLine: null,
    },
    {
      label: "null -> キッチン",
      beforePos: null,
      afterPos: "キッチン",
      expectedColor: EVENT_COLOR.GREEN,
      expectedDescLine: "ポジション: キッチン",
    },
  ])(
    "D06: position 変更（$label）は付記無効でも position を記録し説明と該当色を再計算する",
    ({ beforePos, afterPos, expectedColor, expectedDescLine }) => {
      const settings = createSettings({
        includePositionInTitle: false,
        color: "9",
        positionColors: { ホール: "11", キッチン: "10" },
      })
      const before = createSnapshot({ id: 601, position: beforePos })
      const after = createSnapshot({ id: 601, position: afterPos })
      const existing = createMigratedEvent(before, settings)
      const calendar = createFakeCalendar([existing])
      stubCalendarApp({ defaultCalendar: calendar })

      const changes = syncGoogleCalendar(
        [
          {
            date: after.date,
            schedules: [
              createWork({
                id: after.id,
                position: after.position,
                startTime: after.startTime,
                endTime: after.endTime,
                restTimes: after.restTimes,
              }),
            ],
          },
        ],
        settings,
        DEFAULT_NOW,
      )

      expect(existing.state.title).toBe("シフト")
      expect(existing.setColor).toHaveBeenCalledWith(expectedColor)
      if (expectedDescLine !== null) {
        expect(existing.state.description).toContain(expectedDescLine)
      } else {
        expect(existing.state.description).not.toContain("ポジション:")
      }
      expect(parseSnapshotTag(existing)).toEqual(after)
      expect(changes).toEqual({
        added: [],
        updated: [{ before, after, changedFields: ["position"] }],
        deleted: [],
      })
    },
  )

  it.each<{
    label: string
    beforeRests: WorkSchedule["restTimes"]
    afterRests: WorkSchedule["restTimes"]
    expectedDescPart: string
  }>([
    {
      label: "休憩の追加",
      beforeRests: [],
      afterRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
      expectedDescPart: "休憩: 12:00-12:30",
    },
    {
      label: "休憩の消滅",
      beforeRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
      afterRests: [],
      expectedDescPart: "休憩なし",
    },
    {
      label: "二件目の開始変更",
      beforeRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
        {
          startTime: { hour: 15, minute: 0 },
          endTime: { hour: 15, minute: 15 },
        },
      ],
      afterRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
        {
          startTime: { hour: 15, minute: 5 },
          endTime: { hour: 15, minute: 15 },
        },
      ],
      expectedDescPart: "休憩: 12:00-12:30, 15:05-15:15",
    },
    {
      label: "二件目の終了変更",
      beforeRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
        {
          startTime: { hour: 15, minute: 0 },
          endTime: { hour: 15, minute: 15 },
        },
      ],
      afterRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
        {
          startTime: { hour: 15, minute: 0 },
          endTime: { hour: 15, minute: 30 },
        },
      ],
      expectedDescPart: "休憩: 12:00-12:30, 15:00-15:30",
    },
  ])(
    "D07: $label のとき説明を更新し restTimes を1度だけ記録する",
    ({ beforeRests, afterRests, expectedDescPart }) => {
      const before = createSnapshot({ id: 701, restTimes: beforeRests })
      const after = createSnapshot({ id: 701, restTimes: afterRests })
      const existing = createMigratedEvent(before)
      const calendar = createFakeCalendar([existing])
      stubCalendarApp({ defaultCalendar: calendar })

      const changes = syncGoogleCalendar(
        [
          {
            date: after.date,
            schedules: [
              createWork({
                id: after.id,
                position: after.position,
                startTime: after.startTime,
                endTime: after.endTime,
                restTimes: after.restTimes,
              }),
            ],
          },
        ],
        createSettings(),
        DEFAULT_NOW,
      )

      expect(existing.setDescription).toHaveBeenCalledTimes(1)
      expect(existing.state.description).toContain(expectedDescPart)
      expect(parseSnapshotTag(existing)).toEqual(after)
      expect(changes).toEqual({
        added: [],
        updated: [{ before, after, changedFields: ["restTimes"] }],
        deleted: [],
      })
    },
  )

  it("D08: 複数項目が同時に変化したとき1件の updated に完全な before・after と型記載順の変化項目のみを返す", () => {
    const before = createSnapshot({
      id: 801,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })
    const after = createSnapshot({
      id: 801,
      date: "2026-04-22",
      position: "キッチン",
      startTime: { hour: 10, minute: 30 },
      endTime: { hour: 19, minute: 15 },
      restTimes: [
        {
          startTime: { hour: 14, minute: 0 },
          endTime: { hour: 14, minute: 30 },
        },
      ],
    })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              position: after.position,
              startTime: after.startTime,
              endTime: after.endTime,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(existing.deleteEvent).not.toHaveBeenCalled()
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [
        {
          before,
          after,
          changedFields: [
            "date",
            "startTime",
            "endTime",
            "position",
            "restTimes",
          ],
        },
      ],
      deleted: [],
    })
  })

  it("D09: 値が同じ別オブジェクトで再同期すると差分なしで書き込みもしない", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const makeDays = (): DailySchedule[] => [
      {
        date: "2026-04-20",
        schedules: [
          {
            id: 901,
            position: "ホール",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [
              {
                startTime: { hour: 12, minute: 0 },
                endTime: { hour: 12, minute: 30 },
              },
            ],
          },
        ],
      },
    ]

    syncGoogleCalendar(makeDays(), createSettings(), DEFAULT_NOW)
    const event = calendar.events[0]
    expect(event).toBeDefined()
    if (event === undefined) {
      return
    }
    calendar.createEvent.mockClear()
    clearEventSpies(event)

    const changes = syncGoogleCalendar(makeDays(), createSettings(), DEFAULT_NOW)

    expect(changes).toEqual({ added: [], updated: [], deleted: [] })
    expect(calendar.createEvent).not.toHaveBeenCalled()
    expectEventUntouched(event)
  })

  it.each<{
    label: string
    initialSettings: CalendarSettings
    nextSettings: CalendarSettings
  }>([
    {
      label: "title 変更",
      initialSettings: createSettings({ title: "シフト" }),
      nextSettings: createSettings({ title: "バイト" }),
    },
    {
      label: "includePositionInTitle 変更",
      initialSettings: createSettings({ includePositionInTitle: true }),
      nextSettings: createSettings({ includePositionInTitle: false }),
    },
    {
      label: "color 変更",
      initialSettings: createSettings({ color: "9" }),
      nextSettings: createSettings({ color: "11" }),
    },
    {
      label: "positionColors 変更",
      initialSettings: createSettings({ positionColors: { ホール: "11" } }),
      nextSettings: createSettings({ positionColors: { ホール: "10" } }),
    },
    {
      label: "reminders 変更",
      initialSettings: createSettings({
        reminders: [{ method: "popup", minutes: 30 }],
      }),
      nextSettings: createSettings({
        reminders: [{ method: "email", minutes: 10 }],
      }),
    },
    {
      label: "showManagedLabel 変更",
      initialSettings: createSettings({ showManagedLabel: true }),
      nextSettings: createSettings({ showManagedLabel: false }),
    },
    {
      label: "managedLabel 変更",
      initialSettings: createSettings({
        showManagedLabel: true,
        managedLabel: "旧ラベル",
      }),
      nextSettings: createSettings({
        showManagedLabel: true,
        managedLabel: "新ラベル",
      }),
    },
  ])(
    "D10: 表示設定のみ変化（$label）は表示・通知・fingerprint を更新し全差分は空",
    ({ initialSettings, nextSettings }) => {
      const snapshot = createSnapshot({ id: 1001, position: "ホール" })
      const existing = createMigratedEvent(snapshot, initialSettings)
      const prevFingerprint = existing.tags.get("fingerprint")
      const calendar = createFakeCalendar([existing])
      stubCalendarApp({ defaultCalendar: calendar })

      const changes = syncGoogleCalendar(
        [
          {
            date: snapshot.date,
            schedules: [
              createWork({
                id: snapshot.id,
                position: snapshot.position,
                startTime: snapshot.startTime,
                endTime: snapshot.endTime,
                restTimes: snapshot.restTimes,
              }),
            ],
          },
        ],
        nextSettings,
        DEFAULT_NOW,
      )

      expect(calendar.createEvent).not.toHaveBeenCalled()
      expect(existing.deleteEvent).not.toHaveBeenCalled()
      expect(existing.tags.get("fingerprint")).not.toBe(prevFingerprint)
      expect(parseSnapshotTag(existing)).toEqual(snapshot)
      expect(changes).toEqual({ added: [], updated: [], deleted: [] })
    },
  )

  it("D11: 旧 ID が今回一覧にない（空一覧も含む）とき対象予定を削除し deleted に削除前の全項目を返す", () => {
    const kept = createSnapshot({ id: 1101, date: "2026-04-20" })
    const removed = createSnapshot({
      id: 1102,
      date: "2026-04-22",
      position: "キッチン",
      restTimes: [
        {
          startTime: { hour: 13, minute: 0 },
          endTime: { hour: 13, minute: 30 },
        },
      ],
    })
    const keptEvent = createMigratedEvent(kept)
    const removedEvent = createMigratedEvent(removed)
    const calendar = createFakeCalendar([keptEvent, removedEvent])
    stubCalendarApp({ defaultCalendar: calendar })

    const firstChanges = syncGoogleCalendar(
      [
        {
          date: kept.date,
          schedules: [
            createWork({
              id: kept.id,
              position: kept.position,
              startTime: kept.startTime,
              endTime: kept.endTime,
              restTimes: kept.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(removedEvent.deleteEvent).toHaveBeenCalledTimes(1)
    expect(keptEvent.deleteEvent).not.toHaveBeenCalled()
    expect(firstChanges).toEqual({
      added: [],
      updated: [],
      deleted: [removed],
    })

    const secondChanges = syncGoogleCalendar([], createSettings(), DEFAULT_NOW)
    expect(keptEvent.deleteEvent).toHaveBeenCalledTimes(1)
    expect(secondChanges).toEqual({
      added: [],
      updated: [],
      deleted: [kept],
    })
  })

  it("D14: 同日同時刻で ID が交代すると旧予定を削除し新予定を作成し deleted・added が各1件で updated は空", () => {
    const oldSnap = createSnapshot({
      id: 1401,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })
    const newSnap = createSnapshot({
      id: 1402,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })
    const oldEvent = createMigratedEvent(oldSnap)
    const calendar = createFakeCalendar([oldEvent])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: newSnap.date,
          schedules: [
            createWork({
              id: newSnap.id,
              position: newSnap.position,
              startTime: newSnap.startTime,
              endTime: newSnap.endTime,
              restTimes: newSnap.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(oldEvent.deleteEvent).toHaveBeenCalledTimes(1)
    expect(calendar.createEvent).toHaveBeenCalledTimes(1)
    expect(changes).toEqual({
      added: [newSnap],
      updated: [],
      deleted: [oldSnap],
    })
  })

  it("D15: today（終了済み勤務含む）と endDate 当日の追加・更新・削除はすべて対象", () => {
    const todayUpdatedBefore = createSnapshot({
      id: 1501,
      date: "2026-04-15",
      startTime: { hour: 6, minute: 0 },
      endTime: { hour: 9, minute: 0 },
    })
    const todayUpdatedAfter = createSnapshot({
      id: 1501,
      date: "2026-04-15",
      startTime: { hour: 6, minute: 0 },
      endTime: { hour: 10, minute: 0 },
    })
    const todayDeleted = createSnapshot({
      id: 1502,
      date: "2026-04-15",
      startTime: { hour: 7, minute: 0 },
      endTime: { hour: 11, minute: 0 },
    })
    const todayAdded = createSnapshot({
      id: 1503,
      date: "2026-04-15",
      startTime: { hour: 8, minute: 0 },
      endTime: { hour: 10, minute: 0 },
    })
    const endDeleted = createSnapshot({ id: 1504, date: "2026-05-31" })
    const endAdded = createSnapshot({ id: 1505, date: "2026-05-31" })

    const evTodayUpdated = createMigratedEvent(todayUpdatedBefore)
    const evTodayDeleted = createMigratedEvent(todayDeleted)
    const evEndDeleted = createMigratedEvent(endDeleted)
    const calendar = createFakeCalendar([
      evTodayUpdated,
      evTodayDeleted,
      evEndDeleted,
    ])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: "2026-04-15",
          schedules: [
            createWork({
              id: todayUpdatedAfter.id,
              startTime: todayUpdatedAfter.startTime,
              endTime: todayUpdatedAfter.endTime,
              position: todayUpdatedAfter.position,
              restTimes: todayUpdatedAfter.restTimes,
            }),
            createWork({
              id: todayAdded.id,
              startTime: todayAdded.startTime,
              endTime: todayAdded.endTime,
              position: todayAdded.position,
              restTimes: todayAdded.restTimes,
            }),
          ],
        },
        {
          date: "2026-05-31",
          schedules: [
            createWork({
              id: endAdded.id,
              startTime: endAdded.startTime,
              endTime: endAdded.endTime,
              position: endAdded.position,
              restTimes: endAdded.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(evTodayDeleted.deleteEvent).toHaveBeenCalledTimes(1)
    expect(evEndDeleted.deleteEvent).toHaveBeenCalledTimes(1)
    expect(evTodayUpdated.setTime).toHaveBeenCalledTimes(1)
    expect(sortById(changes.added)).toEqual([todayAdded, endAdded])
    expect(sortUpdatedById(changes.updated)).toEqual([
      {
        before: todayUpdatedBefore,
        after: todayUpdatedAfter,
        changedFields: ["endTime"],
      },
    ])
    expect(sortById(changes.deleted)).toEqual([todayDeleted, endDeleted])
  })

  it("D16: 当月の昨日以前で追加・更新は同期するが差分なし、消滅しても削除せず差分なし", () => {
    const pastUpdatedBefore = createSnapshot({
      id: 1601,
      date: "2026-04-10",
      endTime: { hour: 16, minute: 0 },
    })
    const pastUpdatedAfter = createSnapshot({
      id: 1601,
      date: "2026-04-14",
      endTime: { hour: 17, minute: 0 },
    })
    const pastDisappeared = createSnapshot({ id: 1602, date: "2026-04-14" })
    const pastAdded = createSnapshot({ id: 1603, date: "2026-04-14" })

    const evUpdated = createMigratedEvent(pastUpdatedBefore)
    const evDisappeared = createMigratedEvent(pastDisappeared)
    const calendar = createFakeCalendar([evUpdated, evDisappeared])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: "2026-04-14",
          schedules: [
            createWork({
              id: pastUpdatedAfter.id,
              startTime: pastUpdatedAfter.startTime,
              endTime: pastUpdatedAfter.endTime,
              position: pastUpdatedAfter.position,
              restTimes: pastUpdatedAfter.restTimes,
            }),
            createWork({
              id: pastAdded.id,
              startTime: pastAdded.startTime,
              endTime: pastAdded.endTime,
              position: pastAdded.position,
              restTimes: pastAdded.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(evUpdated.setTime).toHaveBeenCalledTimes(1)
    expect(parseSnapshotTag(evUpdated)).toEqual(pastUpdatedAfter)
    expect(calendar.createEvent).toHaveBeenCalledTimes(1)
    expect(evDisappeared.deleteEvent).not.toHaveBeenCalled()
    expect(changes).toEqual({ added: [], updated: [], deleted: [] })
  })

  it("D17: 前月末からの持ち越しや endDate 翌日分が検索に混入しても shiftDate で保護し削除・差分なし", () => {
    const prevCarryover = createMigratedEvent(
      createSnapshot({
        id: 1701,
        date: "2026-03-31",
        startTime: { hour: 22, minute: 0 },
        endTime: { hour: 26, minute: 0 },
      }),
    )
    const nextDayAfterEnd = createMigratedEvent(
      createSnapshot({
        id: 1702,
        date: "2026-06-01",
        startTime: { hour: 9, minute: 0 },
        endTime: { hour: 17, minute: 0 },
      }),
    )
    const calendar = createFakeCalendar([prevCarryover, nextDayAfterEnd])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [],
      createSettings(),
      new Date("2026-04-01T09:00:00+09:00"),
    )

    expect(prevCarryover.deleteEvent).not.toHaveBeenCalled()
    expect(nextDayAfterEnd.deleteEvent).not.toHaveBeenCalled()
    expect(changes).toEqual({ added: [], updated: [], deleted: [] })
  })

  it.each([
    {
      label: "月末直前 (2026-03-31T14:59:59Z)",
      nowIso: "2026-03-31T14:59:59Z",
      expected: {
        startDate: "2026-03-01",
        today: "2026-03-31",
        endDate: "2026-04-30",
      },
    },
    {
      label: "月替わり直後 (2026-03-31T15:00:00Z)",
      nowIso: "2026-03-31T15:00:00Z",
      expected: {
        startDate: "2026-04-01",
        today: "2026-04-01",
        endDate: "2026-05-31",
      },
    },
    {
      label: "年越し直前 (2026-12-31T14:59:59Z)",
      nowIso: "2026-12-31T14:59:59Z",
      expected: {
        startDate: "2026-12-01",
        today: "2026-12-31",
        endDate: "2027-01-31",
      },
    },
    {
      label: "年越し直後 (2026-12-31T15:00:00Z)",
      nowIso: "2026-12-31T15:00:00Z",
      expected: {
        startDate: "2027-01-01",
        today: "2027-01-01",
        endDate: "2027-02-28",
      },
    },
  ])(
    "D18: getTokyoRange は $label から東京の当月初日・今日・翌月末日を算出する",
    ({ nowIso, expected }) => {
      expect(getTokyoRange(new Date(nowIso))).toEqual(expected)
    },
  )

  it("D19: endDate の 22:00〜26:00 と 24:30〜27:00 は再同期で増えず消滅時に削除され勤務日と拡張時刻を維持する", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const snap1 = createSnapshot({
      id: 1901,
      date: "2026-05-31",
      startTime: { hour: 22, minute: 0 },
      endTime: { hour: 26, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 24, minute: 0 },
          endTime: { hour: 24, minute: 30 },
        },
      ],
    })
    const snap2 = createSnapshot({
      id: 1902,
      date: "2026-05-31",
      startTime: { hour: 24, minute: 30 },
      endTime: { hour: 27, minute: 0 },
      restTimes: [],
    })
    const days: DailySchedule[] = [
      {
        date: "2026-05-31",
        schedules: [
          createWork({
            id: snap1.id,
            position: snap1.position,
            startTime: snap1.startTime,
            endTime: snap1.endTime,
            restTimes: snap1.restTimes,
          }),
          createWork({
            id: snap2.id,
            position: snap2.position,
            startTime: snap2.startTime,
            endTime: snap2.endTime,
            restTimes: snap2.restTimes,
          }),
        ],
      },
    ]

    const first = syncGoogleCalendar(days, createSettings(), DEFAULT_NOW)
    expect(calendar.events).toHaveLength(2)
    expect(sortById(first.added)).toEqual([snap1, snap2])
    expect(first.updated).toEqual([])
    expect(first.deleted).toEqual([])

    calendar.createEvent.mockClear()
    const second = syncGoogleCalendar(days, createSettings(), DEFAULT_NOW)
    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(calendar.events.filter((e) => !e.state.deleted)).toHaveLength(2)
    expect(second).toEqual({ added: [], updated: [], deleted: [] })

    const third = syncGoogleCalendar([], createSettings(), DEFAULT_NOW)
    expect(calendar.events.filter((e) => !e.state.deleted)).toHaveLength(0)
    expect(sortById(third.deleted)).toEqual([snap1, snap2])
    expect(third.added).toEqual([])
    expect(third.updated).toEqual([])
  })

  it("D20: 同一 ID の範囲内予定が複数で時間変更のとき1件を更新し余分を削除し整理分の deleted は返さない", () => {
    const before = createSnapshot({
      id: 2001,
      date: "2026-04-20",
      endTime: { hour: 17, minute: 0 },
    })
    const after = createSnapshot({
      id: 2001,
      date: "2026-04-20",
      endTime: { hour: 18, minute: 0 },
    })
    const first = createMigratedEvent(before)
    const duplicate = createMigratedEvent(before)
    const calendar = createFakeCalendar([first, duplicate])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              position: after.position,
              startTime: after.startTime,
              endTime: after.endTime,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(first.deleteEvent).not.toHaveBeenCalled()
    expect(first.setTime).toHaveBeenCalledTimes(1)
    expect(parseSnapshotTag(first)).toEqual(after)
    expect(duplicate.deleteEvent).toHaveBeenCalledTimes(1)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["endTime"] }],
      deleted: [],
    })
  })

  it.each<{
    label: string
    order: ("past" | "inRange1" | "inRange2")[]
  }>([
    { label: "過去・範囲内1・範囲内2", order: ["past", "inRange1", "inRange2"] },
    { label: "範囲内1・過去・範囲内2", order: ["inRange1", "past", "inRange2"] },
    { label: "範囲内1・範囲内2・過去", order: ["inRange1", "inRange2", "past"] },
  ])(
    "D21: 重複 ID が消滅し過去にも同 ID がある（$label）とき範囲内全件を削除し deleted は1件で過去分は残す",
    ({ order }) => {
      const snapPast = createSnapshot({
        id: 2101,
        date: "2026-04-10",
        position: "過去",
      })
      const snapInRange1 = createSnapshot({
        id: 2101,
        date: "2026-04-20",
        position: "ホール",
      })
      const snapInRange2 = createSnapshot({
        id: 2101,
        date: "2026-04-21",
        position: "キッチン",
      })
      const evMap = {
        past: createMigratedEvent(snapPast),
        inRange1: createMigratedEvent(snapInRange1),
        inRange2: createMigratedEvent(snapInRange2),
      }
      const calendar = createFakeCalendar(order.map((k) => evMap[k]))
      stubCalendarApp({ defaultCalendar: calendar })

      const changes = syncGoogleCalendar([], createSettings(), DEFAULT_NOW)

      expect(evMap.past.deleteEvent).not.toHaveBeenCalled()
      expect(evMap.inRange1.deleteEvent).toHaveBeenCalledTimes(1)
      expect(evMap.inRange2.deleteEvent).toHaveBeenCalledTimes(1)
      expect(changes).toEqual({
        added: [],
        updated: [],
        deleted: [snapInRange1],
      })
    },
  )

  it("D22: managedBy が異なるか欠落し ID や時間が一致しても一切変更せず比較から除外し管理予定を別途作成する", () => {
    const snap = createSnapshot({ id: 2201, date: "2026-04-20" })
    const missingManaged = createFakeEvent({
      title: "手動予定",
      start: tokyoDateMs("2026-04-20", 9, 0),
      end: tokyoDateMs("2026-04-20", 17, 0),
      tags: {
        shiftId: "2201",
        shiftDate: "2026-04-20",
        shiftSnapshot: JSON.stringify(snap),
      },
    })
    const emptyManaged = createFakeEvent({
      title: "空タグ予定",
      start: tokyoDateMs("2026-04-20", 9, 0),
      end: tokyoDateMs("2026-04-20", 17, 0),
      tags: {
        shiftId: "2201",
        shiftDate: "2026-04-20",
        shiftSnapshot: JSON.stringify(snap),
      },
      missingTagValue: "",
    })
    const otherTool = createFakeEvent({
      title: "別ツール予定",
      start: tokyoDateMs("2026-04-21", 9, 0),
      end: tokyoDateMs("2026-04-21", 17, 0),
      tags: {
        managedBy: "other-tool",
        shiftId: "2202",
        shiftDate: "2026-04-21",
        shiftSnapshot: JSON.stringify(
          createSnapshot({ id: 2202, date: "2026-04-21" }),
        ),
      },
    })

    const calendar = createFakeCalendar([
      missingManaged,
      emptyManaged,
      otherTool,
    ])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: snap.date,
          schedules: [
            createWork({
              id: snap.id,
              position: snap.position,
              startTime: snap.startTime,
              endTime: snap.endTime,
              restTimes: snap.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expectEventUntouched(missingManaged)
    expectEventUntouched(emptyManaged)
    expectEventUntouched(otherTool)
    expect(calendar.createEvent).toHaveBeenCalledTimes(1)
    expect(changes).toEqual({
      added: [snap],
      updated: [],
      deleted: [],
    })
  })

  it("D23: 異なる確定 ID の時間が重なっても各予定を独立して同期する", () => {
    const calendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: calendar })

    const snapA = createSnapshot({
      id: 2301,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
    })
    const snapB = createSnapshot({
      id: 2302,
      date: "2026-04-20",
      position: "キッチン",
      startTime: { hour: 12, minute: 0 },
      endTime: { hour: 18, minute: 0 },
    })

    const first = syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({
              id: snapA.id,
              position: snapA.position,
              startTime: snapA.startTime,
              endTime: snapA.endTime,
            }),
            createWork({
              id: snapB.id,
              position: snapB.position,
              startTime: snapB.startTime,
              endTime: snapB.endTime,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.events).toHaveLength(2)
    expect(sortById(first.added)).toEqual([snapA, snapB])

    const evA = calendar.events.find((e) => e.tags.get("shiftId") === "2301")
    const evB = calendar.events.find((e) => e.tags.get("shiftId") === "2302")
    expect(evA).toBeDefined()
    expect(evB).toBeDefined()
    if (evA === undefined || evB === undefined) {
      return
    }
    clearEventSpies(evA)
    clearEventSpies(evB)

    const snapAUpdated = createSnapshot({
      ...snapA,
      endTime: { hour: 16, minute: 0 },
    })
    const second = syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({
              id: snapAUpdated.id,
              position: snapAUpdated.position,
              startTime: snapAUpdated.startTime,
              endTime: snapAUpdated.endTime,
            }),
            createWork({
              id: snapB.id,
              position: snapB.position,
              startTime: snapB.startTime,
              endTime: snapB.endTime,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(evA.setTime).toHaveBeenCalledTimes(1)
    expectEventUntouched(evB)
    expect(second).toEqual({
      added: [],
      updated: [
        { before: snapA, after: snapAUpdated, changedFields: ["endTime"] },
      ],
      deleted: [],
    })

    clearEventSpies(evA)
    clearEventSpies(evB)

    const third = syncGoogleCalendar(
      [
        {
          date: "2026-04-20",
          schedules: [
            createWork({
              id: snapAUpdated.id,
              position: snapAUpdated.position,
              startTime: snapAUpdated.startTime,
              endTime: snapAUpdated.endTime,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expectEventUntouched(evA)
    expect(evB.deleteEvent).toHaveBeenCalledTimes(1)
    expect(third).toEqual({
      added: [],
      updated: [],
      deleted: [snapB],
    })
  })

  it("D24: 旧四タグのみで勤務が不変のとき fingerprint 一致時も shiftSnapshot を補完し表示設定のみ変更でも差分なし", () => {
    const snap = createSnapshot({
      id: 2401,
      date: "2026-04-20",
      position: "ホール",
      restTimes: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    })
    const settings = createSettings()
    const legacySame = createLegacyEvent(snap, settings)
    const calendar1 = createFakeCalendar([legacySame])
    stubCalendarApp({ defaultCalendar: calendar1 })

    const days: DailySchedule[] = [
      {
        date: snap.date,
        schedules: [
          createWork({
            id: snap.id,
            position: snap.position,
            startTime: snap.startTime,
            endTime: snap.endTime,
            restTimes: snap.restTimes,
          }),
        ],
      },
    ]

    const changes1 = syncGoogleCalendar(days, settings, DEFAULT_NOW)
    expect(calendar1.createEvent).not.toHaveBeenCalled()
    expect(legacySame.deleteEvent).not.toHaveBeenCalled()
    expect(legacySame.setTime).not.toHaveBeenCalled()
    expect(legacySame.setTitle).not.toHaveBeenCalled()
    expect(legacySame.setDescription).not.toHaveBeenCalled()
    expect(parseSnapshotTag(legacySame)).toEqual(snap)
    expect(changes1).toEqual({ added: [], updated: [], deleted: [] })

    clearEventSpies(legacySame)
    const changes1Again = syncGoogleCalendar(days, settings, DEFAULT_NOW)
    expectEventUntouched(legacySame)
    expect(changes1Again).toEqual({ added: [], updated: [], deleted: [] })

    const legacyDisplayChange = createLegacyEvent(snap, settings)
    const calendar2 = createFakeCalendar([legacyDisplayChange])
    stubCalendarApp({ defaultCalendar: calendar2 })

    const changes2 = syncGoogleCalendar(
      days,
      createSettings({
        title: "バイト",
        color: "11",
        showManagedLabel: false,
      }),
      DEFAULT_NOW,
    )
    expect(calendar2.createEvent).not.toHaveBeenCalled()
    expect(legacyDisplayChange.setTitle).toHaveBeenCalledTimes(1)
    expect(parseSnapshotTag(legacyDisplayChange)).toEqual(snap)
    expect(changes2).toEqual({ added: [], updated: [], deleted: [] })
  })

  it("D25: 旧四タグのみで変更または消滅したとき旧説明と日時から休憩・ポジション・24時以降も復元し残す予定は移行する", () => {
    const oldUpdated = createSnapshot({
      id: 2501,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 22, minute: 30 },
      endTime: { hour: 26, minute: 15 },
      restTimes: [
        {
          startTime: { hour: 23, minute: 0 },
          endTime: { hour: 23, minute: 15 },
        },
        {
          startTime: { hour: 24, minute: 30 },
          endTime: { hour: 25, minute: 0 },
        },
      ],
    })
    const newUpdated = createSnapshot({
      id: 2501,
      date: "2026-04-20",
      position: "キッチン",
      startTime: { hour: 22, minute: 30 },
      endTime: { hour: 27, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 24, minute: 30 },
          endTime: { hour: 25, minute: 0 },
        },
      ],
    })
    const oldDeletedLate = createSnapshot({
      id: 2502,
      date: "2026-04-21",
      position: "夜勤",
      startTime: { hour: 24, minute: 30 },
      endTime: { hour: 27, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 25, minute: 0 },
          endTime: { hour: 25, minute: 30 },
        },
      ],
    })
    const oldDeletedPlain = createSnapshot({
      id: 2503,
      date: "2026-04-22",
      position: null,
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })

    const legacyUpdated = createLegacyEvent(
      oldUpdated,
      createSettings({ managedLabel: "旧カスタムラベル" }),
    )
    const legacyDeletedLate = createLegacyEvent(oldDeletedLate)
    const legacyDeletedPlain = createLegacyEvent(
      oldDeletedPlain,
      createSettings({ showManagedLabel: false }),
    )

    const calendar = createFakeCalendar([
      legacyUpdated,
      legacyDeletedLate,
      legacyDeletedPlain,
    ])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: newUpdated.date,
          schedules: [
            createWork({
              id: newUpdated.id,
              position: newUpdated.position,
              startTime: newUpdated.startTime,
              endTime: newUpdated.endTime,
              restTimes: newUpdated.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(legacyUpdated.deleteEvent).not.toHaveBeenCalled()
    expect(parseSnapshotTag(legacyUpdated)).toEqual(newUpdated)
    expect(legacyDeletedLate.deleteEvent).toHaveBeenCalledTimes(1)
    expect(legacyDeletedPlain.deleteEvent).toHaveBeenCalledTimes(1)
    expect(changes.added).toEqual([])
    expect(changes.updated).toEqual([
      {
        before: oldUpdated,
        after: newUpdated,
        changedFields: ["endTime", "position", "restTimes"],
      },
    ])
    expect(sortById(changes.deleted)).toEqual([oldDeletedLate, oldDeletedPlain])
  })

  it("D30: 指定カレンダーなしまたは同期 API の例外を伝播する", () => {
    stubCalendarApp({
      defaultCalendar: null,
      calendarsById: { "missing@example.com": null },
    })

    expect(() =>
      syncGoogleCalendar(
        [],
        createSettings({ calendarId: "missing@example.com" }),
        DEFAULT_NOW,
      ),
    ).toThrow()

    const failingGetEventsCal = createFakeCalendar()
    failingGetEventsCal.getEvents.mockImplementation(() => {
      throw new Error("getEvents 失敗")
    })
    stubCalendarApp({ defaultCalendar: failingGetEventsCal })
    expect(() =>
      syncGoogleCalendar([], createSettings(), DEFAULT_NOW),
    ).toThrow("getEvents 失敗")

    const existing = createMigratedEvent(
      createSnapshot({ id: 3001, date: "2026-04-20" }),
    )
    existing.deleteEvent.mockImplementation(() => {
      throw new Error("deleteEvent 失敗")
    })
    const failingDeleteCal = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: failingDeleteCal })
    expect(() =>
      syncGoogleCalendar([], createSettings(), DEFAULT_NOW),
    ).toThrow("deleteEvent 失敗")
  })

  it("D33: 同一 ID が過去から対象期間内へ移動すると既存予定を移動し updated を1件返す", () => {
    const before = createSnapshot({ id: 3301, date: "2026-04-10" })
    const after = createSnapshot({ id: 3301, date: "2026-04-20" })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              position: after.position,
              startTime: after.startTime,
              endTime: after.endTime,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(existing.deleteEvent).not.toHaveBeenCalled()
    expect(existing.tags.get("shiftDate")).toBe("2026-04-20")
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["date"] }],
      deleted: [],
    })
  })

  it("D34: 同一 ID が対象期間内から過去へ移動すると既存予定を移動し updated を1件返す", () => {
    const before = createSnapshot({ id: 3401, date: "2026-04-20" })
    const after = createSnapshot({ id: 3401, date: "2026-04-10" })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              position: after.position,
              startTime: after.startTime,
              endTime: after.endTime,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(existing.deleteEvent).not.toHaveBeenCalled()
    expect(existing.tags.get("shiftDate")).toBe("2026-04-10")
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["date"] }],
      deleted: [],
    })
  })

  it("D35: 同一 ID で過去・期間内A・期間内B の順に返るとき A を代表とし余分な B を削除して過去分は残す", () => {
    const snapPast = createSnapshot({
      id: 3501,
      date: "2026-04-10",
      position: "過去",
      startTime: { hour: 8, minute: 0 },
      endTime: { hour: 12, minute: 0 },
    })
    const snapA = createSnapshot({
      id: 3501,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 10, minute: 0 },
      endTime: { hour: 15, minute: 0 },
    })
    const snapB = createSnapshot({
      id: 3501,
      date: "2026-04-22",
      position: "キッチン",
      startTime: { hour: 14, minute: 0 },
      endTime: { hour: 18, minute: 0 },
    })

    // 変更時: before は A、余分な B は削除、過去は残す
    const afterFromA = createSnapshot({
      ...snapA,
      endTime: { hour: 16, minute: 0 },
    })
    const evPast1 = createMigratedEvent(snapPast)
    const evA1 = createMigratedEvent(snapA)
    const evB1 = createMigratedEvent(snapB)
    const cal1 = createFakeCalendar([evPast1, evA1, evB1])
    stubCalendarApp({ defaultCalendar: cal1 })

    const updatedChanges = syncGoogleCalendar(
      [
        {
          date: afterFromA.date,
          schedules: [
            createWork({
              id: afterFromA.id,
              position: afterFromA.position,
              startTime: afterFromA.startTime,
              endTime: afterFromA.endTime,
              restTimes: afterFromA.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )
    expectEventUntouched(evPast1)
    expect(evA1.deleteEvent).not.toHaveBeenCalled()
    expect(evA1.setTime).toHaveBeenCalledTimes(1)
    expect(evB1.deleteEvent).toHaveBeenCalledTimes(1)
    expect(updatedChanges).toEqual({
      added: [],
      updated: [
        { before: snapA, after: afterFromA, changedFields: ["endTime"] },
      ],
      deleted: [],
    })

    // 今回が A と同じ: 差分なし、B は削除、過去は残す
    const evPast2 = createMigratedEvent(snapPast)
    const evA2 = createMigratedEvent(snapA)
    const evB2 = createMigratedEvent(snapB)
    const cal2 = createFakeCalendar([evPast2, evA2, evB2])
    stubCalendarApp({ defaultCalendar: cal2 })

    const sameChanges = syncGoogleCalendar(
      [
        {
          date: snapA.date,
          schedules: [
            createWork({
              id: snapA.id,
              position: snapA.position,
              startTime: snapA.startTime,
              endTime: snapA.endTime,
              restTimes: snapA.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )
    expectEventUntouched(evPast2)
    expect(evA2.deleteEvent).not.toHaveBeenCalled()
    expect(evB2.deleteEvent).toHaveBeenCalledTimes(1)
    expect(sameChanges).toEqual({ added: [], updated: [], deleted: [] })

    // 消滅時: deleted は A、A・B を削除、過去は残す
    const evPast3 = createMigratedEvent(snapPast)
    const evA3 = createMigratedEvent(snapA)
    const evB3 = createMigratedEvent(snapB)
    const cal3 = createFakeCalendar([evPast3, evA3, evB3])
    stubCalendarApp({ defaultCalendar: cal3 })

    const deletedChanges = syncGoogleCalendar([], createSettings(), DEFAULT_NOW)
    expectEventUntouched(evPast3)
    expect(evA3.deleteEvent).toHaveBeenCalledTimes(1)
    expect(evB3.deleteEvent).toHaveBeenCalledTimes(1)
    expect(deletedChanges).toEqual({
      added: [],
      updated: [],
      deleted: [snapA],
    })
  })

  it("D36: 同一 ID の履歴がすべて期間外で今回が期間内のとき返却順の先頭を before として変更を1件報告し他の期間外予定は削除しない", () => {
    const firstPast = createSnapshot({
      id: 3601,
      date: "2026-04-05",
      position: "早番",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 13, minute: 0 },
    })
    const secondPast = createSnapshot({
      id: 3601,
      date: "2026-04-10",
      position: "遅番",
      startTime: { hour: 13, minute: 0 },
      endTime: { hour: 17, minute: 0 },
    })
    const afterInRange = createSnapshot({
      id: 3601,
      date: "2026-04-25",
      position: "早番",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 13, minute: 0 },
    })

    const evFirst = createMigratedEvent(firstPast)
    const evSecond = createMigratedEvent(secondPast)
    const calendar = createFakeCalendar([evFirst, evSecond])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: afterInRange.date,
          schedules: [
            createWork({
              id: afterInRange.id,
              position: afterInRange.position,
              startTime: afterInRange.startTime,
              endTime: afterInRange.endTime,
              restTimes: afterInRange.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(calendar.createEvent).not.toHaveBeenCalled()
    expect(evFirst.deleteEvent).not.toHaveBeenCalled()
    expect(evFirst.tags.get("shiftDate")).toBe("2026-04-25")
    expect(parseSnapshotTag(evFirst)).toEqual(afterInRange)
    expectEventUntouched(evSecond)
    expect(changes).toEqual({
      added: [],
      updated: [
        { before: firstPast, after: afterInRange, changedFields: ["date"] },
      ],
      deleted: [],
    })
  })

  it("D37: 異なる休憩二区間の順序だけが逆転したとき説明とタグを更新し changedFields は restTimes のみで各入力順を保持する", () => {
    const restA = {
      startTime: { hour: 12, minute: 0 },
      endTime: { hour: 12, minute: 30 },
    }
    const restB = {
      startTime: { hour: 15, minute: 0 },
      endTime: { hour: 15, minute: 15 },
    }
    const before = createSnapshot({ id: 3701, restTimes: [restA, restB] })
    const after = createSnapshot({ id: 3701, restTimes: [restB, restA] })
    const existing = createMigratedEvent(before)
    const calendar = createFakeCalendar([existing])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar(
      [
        {
          date: after.date,
          schedules: [
            createWork({
              id: after.id,
              position: after.position,
              startTime: after.startTime,
              endTime: after.endTime,
              restTimes: after.restTimes,
            }),
          ],
        },
      ],
      createSettings(),
      DEFAULT_NOW,
    )

    expect(existing.setDescription).toHaveBeenCalledTimes(1)
    expect(existing.state.description).toContain("休憩: 15:00-15:15, 12:00-12:30")
    expect(parseSnapshotTag(existing)).toEqual(after)
    expect(changes).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["restTimes"] }],
      deleted: [],
    })
    expect(changes.updated[0]?.before.restTimes).toEqual([restA, restB])
    expect(changes.updated[0]?.after.restTimes).toEqual([restB, restA])
  })

  it("D38: 検索終端は endDate の 48 時ちょうどで 47:59 開始は検索に含み翌々日 0 時開始は含まない", () => {
    const at4759 = createSnapshot({
      id: 3801,
      date: "2026-05-31",
      startTime: { hour: 47, minute: 59 },
      endTime: { hour: 48, minute: 30 },
    })
    const at4800 = createSnapshot({
      id: 3802,
      date: "2026-05-31",
      startTime: { hour: 48, minute: 0 },
      endTime: { hour: 49, minute: 0 },
    })
    const ev4759 = createMigratedEvent(at4759)
    const ev4800 = createMigratedEvent(at4800)
    const calendar = createFakeCalendar([ev4759, ev4800])
    stubCalendarApp({ defaultCalendar: calendar })

    const changes = syncGoogleCalendar([], createSettings(), DEFAULT_NOW)

    const getEventsCall = calendar.getEvents.mock.calls[0]
    expect(getEventsCall?.[0]?.getTime()).toBe(
      Date.parse("2026-03-31T15:00:00Z"),
    )
    expect(getEventsCall?.[1]?.getTime()).toBe(
      Date.parse("2026-06-01T15:00:00Z"),
    )
    expect(ev4759.deleteEvent).toHaveBeenCalledTimes(1)
    expect(ev4800.deleteEvent).not.toHaveBeenCalled()
    expect(changes).toEqual({
      added: [],
      updated: [],
      deleted: [at4759],
    })
  })
})
