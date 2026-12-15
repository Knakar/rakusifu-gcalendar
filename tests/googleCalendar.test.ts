import { afterEach, describe, expect, it, vi } from "vitest"
import { syncGoogleCalendar } from "../src/googleCalendar"
import type { DailySchedule, WorkSchedule } from "../src/index"
import type { CalendarSettings } from "../src/settings"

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

  it("D10: 同じ shiftId の管理予定が複数あり今回取得したとき getEvents 順の先頭だけを判定し後続は更新・削除しない", () => {
    const days: DailySchedule[] = [
      { date: "2026-04-20", schedules: [createWork({ id: 900 })] },
    ]
    const settings = createSettings()

    const probeCalendar = createFakeCalendar()
    stubCalendarApp({ defaultCalendar: probeCalendar })
    syncGoogleCalendar(days, settings, DEFAULT_NOW)
    const validFingerprint = probeCalendar.events[0]?.tags.get("fingerprint")
    expect(validFingerprint).toBeTruthy()
    if (validFingerprint === undefined) {
      return
    }

    const firstStale = createFakeEvent({
      title: "古い予定",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "900",
        shiftDate: "2026-04-20",
        fingerprint: "stale-fp",
      },
    })
    const secondMatching = createFakeEvent({
      title: "一致している後続",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "900",
        shiftDate: "2026-04-20",
        fingerprint: validFingerprint,
      },
    })

    const calendarA = createFakeCalendar([firstStale, secondMatching])
    stubCalendarApp({ defaultCalendar: calendarA })
    syncGoogleCalendar(days, settings, DEFAULT_NOW)

    expect(calendarA.createEvent).not.toHaveBeenCalled()
    expect(firstStale.setTitle).toHaveBeenCalledTimes(1)
    expect(firstStale.tags.get("fingerprint")).toBe(validFingerprint)
    expectEventUntouched(secondMatching)

    const firstMatching = createFakeEvent({
      title: "一致している先頭",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "900",
        shiftDate: "2026-04-20",
        fingerprint: validFingerprint,
      },
    })
    const secondStale = createFakeEvent({
      title: "古い後続",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "900",
        shiftDate: "2026-04-20",
        fingerprint: "stale-fp",
      },
    })

    const calendarB = createFakeCalendar([firstMatching, secondStale])
    stubCalendarApp({ defaultCalendar: calendarB })
    syncGoogleCalendar(days, settings, DEFAULT_NOW)

    expect(calendarB.createEvent).not.toHaveBeenCalled()
    expectEventUntouched(firstMatching)
    expectEventUntouched(secondStale)
  })

  it("D11: 同じ shiftId の管理予定が複数あり今回未取得のとき先頭だけを D06・D07 で判定し後続は削除範囲内でも残す", () => {
    const dup1First = createFakeEvent({
      title: "先頭（範囲内）",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "910",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })
    const dup1Second = createFakeEvent({
      title: "後続（範囲内）",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "910",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })

    const dup2FirstPast = createFakeEvent({
      title: "先頭（Tより前）",
      start: new Date("2026-04-10T09:00:00+09:00"),
      end: new Date("2026-04-10T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "911",
        shiftDate: "2026-04-10",
        fingerprint: "fp",
      },
    })
    const dup2SecondInRange = createFakeEvent({
      title: "後続（範囲内）",
      start: new Date("2026-04-20T09:00:00+09:00"),
      end: new Date("2026-04-20T17:00:00+09:00"),
      tags: {
        managedBy: "rakusifu-gcalendar",
        shiftId: "911",
        shiftDate: "2026-04-20",
        fingerprint: "fp",
      },
    })

    const calendar = createFakeCalendar([
      dup1First,
      dup1Second,
      dup2FirstPast,
      dup2SecondInRange,
    ])
    stubCalendarApp({ defaultCalendar: calendar })

    syncGoogleCalendar([], createSettings(), DEFAULT_NOW)

    expect(dup1First.deleteEvent).toHaveBeenCalledTimes(1)
    expect(dup1Second.deleteEvent).not.toHaveBeenCalled()
    expect(dup2FirstPast.deleteEvent).not.toHaveBeenCalled()
    expect(dup2SecondInRange.deleteEvent).not.toHaveBeenCalled()
  })
})
