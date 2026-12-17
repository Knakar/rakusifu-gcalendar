import { describe, expect, it } from "vitest"
import { detectShiftChanges } from "../src/shiftChanges"
import type {
  ChangedField,
  ShiftChanges,
  ShiftSnapshot,
} from "../src/shiftChanges"

const TODAY = "2026-04-15"
const END_DATE = "2026-05-31"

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

function sortById<T extends { id: number }>(items: readonly T[]): T[] {
  return items.slice().sort((a, b) => a.id - b.id)
}

function sortUpdatedById(
  items: ShiftChanges["updated"],
): ShiftChanges["updated"] {
  return items.slice().sort((a, b) => a.after.id - b.after.id)
}

function deepFreeze<T>(value: T): T {
  const target: unknown = value
  if (target !== null && typeof target === "object") {
    Object.freeze(target)
    for (const entry of Object.values(target)) {
      deepFreeze(entry)
    }
  }
  return value
}

describe("detectShiftChanges", () => {
  it("D01: 前回も今回も空のとき added・updated・deleted はすべて空配列", () => {
    const result: ShiftChanges = detectShiftChanges([], [], TODAY, END_DATE)

    expect(result).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("D02: 範囲内の新 ID が added に今回の全項目で1件記録される", () => {
    const addedShift = createSnapshot({
      id: 201,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 30 },
      endTime: { hour: 18, minute: 15 },
      restTimes: [
        {
          startTime: { hour: 13, minute: 0 },
          endTime: { hour: 13, minute: 45 },
        },
      ],
    })

    const result = detectShiftChanges([], [addedShift], TODAY, END_DATE)

    expect(result).toEqual({
      added: [addedShift],
      updated: [],
      deleted: [],
    })
  })

  it("D04: 開始の分だけ変化したとき changedFields は startTime のみ", () => {
    const before = createSnapshot({
      id: 401,
      startTime: { hour: 9, minute: 0 },
    })
    const after = createSnapshot({
      id: 401,
      startTime: { hour: 9, minute: 30 },
    })

    const result = detectShiftChanges([before], [after], TODAY, END_DATE)

    expect(result).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["startTime"] }],
      deleted: [],
    })
  })

  it("D05: 終了の時だけ変化したとき changedFields は endTime のみ", () => {
    const before = createSnapshot({
      id: 501,
      endTime: { hour: 17, minute: 0 },
    })
    const after = createSnapshot({
      id: 501,
      endTime: { hour: 18, minute: 0 },
    })

    const result = detectShiftChanges([before], [after], TODAY, END_DATE)

    expect(result).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["endTime"] }],
      deleted: [],
    })
  })

  it.each<{
    label: string
    beforePos: string | null
    afterPos: string | null
  }>([
    { label: "文字列同士の変更", beforePos: "ホール", afterPos: "キッチン" },
    { label: "文字列から null", beforePos: "ホール", afterPos: null },
    { label: "null から文字列", beforePos: null, afterPos: "キッチン" },
  ])(
    "D06: position 変更（$label）のとき changedFields は position のみ",
    ({ beforePos, afterPos }) => {
      const before = createSnapshot({ id: 601, position: beforePos })
      const after = createSnapshot({ id: 601, position: afterPos })

      const result = detectShiftChanges([before], [after], TODAY, END_DATE)

      expect(result).toEqual({
        added: [],
        updated: [{ before, after, changedFields: ["position"] }],
        deleted: [],
      })
    },
  )

  it.each<{
    label: string
    beforeRests: ShiftSnapshot["restTimes"]
    afterRests: ShiftSnapshot["restTimes"]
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
    },
    {
      label: "二件目の開始・終了の両方変更",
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
          startTime: { hour: 15, minute: 10 },
          endTime: { hour: 15, minute: 25 },
        },
      ],
    },
  ])(
    "D07: $label のとき changedFields は restTimes を1度だけ記録する",
    ({ beforeRests, afterRests }) => {
      const before = createSnapshot({ id: 701, restTimes: beforeRests })
      const after = createSnapshot({ id: 701, restTimes: afterRests })

      const result = detectShiftChanges([before], [after], TODAY, END_DATE)

      expect(result).toEqual({
        added: [],
        updated: [{ before, after, changedFields: ["restTimes"] }],
        deleted: [],
      })
    },
  )

  it("D08: 同日に複数項目が同時に変化したとき1件の updated に完全な before・after と型記載順の変化項目のみを記録する", () => {
    const beforeAll = createSnapshot({
      id: 801,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })
    const afterAll = createSnapshot({
      id: 801,
      date: "2026-04-20",
      position: "キッチン",
      startTime: { hour: 10, minute: 30 },
      endTime: { hour: 19, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 14, minute: 0 },
          endTime: { hour: 14, minute: 45 },
        },
      ],
    })
    const expectedAllFields: ChangedField[] = [
      "startTime",
      "endTime",
      "position",
      "restTimes",
    ]

    const resultAll = detectShiftChanges(
      [beforeAll],
      [afterAll],
      TODAY,
      END_DATE,
    )
    expect(resultAll).toEqual({
      added: [],
      updated: [
        {
          before: beforeAll,
          after: afterAll,
          changedFields: expectedAllFields,
        },
      ],
      deleted: [],
    })

    const beforePartial = createSnapshot({
      id: 802,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })
    const afterPartial = createSnapshot({
      id: 802,
      date: "2026-04-20",
      position: null,
      startTime: { hour: 9, minute: 15 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    })

    const resultPartial = detectShiftChanges(
      [beforePartial],
      [afterPartial],
      TODAY,
      END_DATE,
    )
    expect(resultPartial).toEqual({
      added: [],
      updated: [
        {
          before: beforePartial,
          after: afterPartial,
          changedFields: ["startTime", "position", "restTimes"],
        },
      ],
      deleted: [],
    })
  })

  it("D09: 値が同じ別オブジェクト同士を比較しても差分なし", () => {
    const previous = [
      createSnapshot({
        id: 901,
        date: "2026-04-20",
        position: "ホール",
        startTime: { hour: 9, minute: 0 },
        endTime: { hour: 17, minute: 30 },
        restTimes: [
          {
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 12, minute: 45 },
          },
        ],
      }),
    ]
    const current = [
      createSnapshot({
        id: 901,
        date: "2026-04-20",
        position: "ホール",
        startTime: { hour: 9, minute: 0 },
        endTime: { hour: 17, minute: 30 },
        restTimes: [
          {
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 12, minute: 45 },
          },
        ],
      }),
    ]

    const result = detectShiftChanges(previous, current, TODAY, END_DATE)

    expect(result).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("D11: 旧 ID が今回一覧にない（空一覧を含む）とき deleted に削除前の全項目を1件記録する", () => {
    const kept = createSnapshot({ id: 1101, date: "2026-04-20" })
    const removed = createSnapshot({
      id: 1102,
      date: "2026-04-22",
      position: "キッチン",
      startTime: { hour: 10, minute: 0 },
      endTime: { hour: 18, minute: 30 },
      restTimes: [
        {
          startTime: { hour: 13, minute: 0 },
          endTime: { hour: 13, minute: 30 },
        },
      ],
    })

    expect(detectShiftChanges([kept, removed], [kept], TODAY, END_DATE)).toEqual(
      {
        added: [],
        updated: [],
        deleted: [removed],
      },
    )

    expect(detectShiftChanges([removed], [], TODAY, END_DATE)).toEqual({
      added: [],
      updated: [],
      deleted: [removed],
    })
  })

  it("D14: 同日同時刻で ID が交代したとき deleted と added が各1件で updated は空", () => {
    const oldShift = createSnapshot({
      id: 1401,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })
    const newShift = createSnapshot({
      id: 1402,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
      restTimes: [],
    })

    const result = detectShiftChanges([oldShift], [newShift], TODAY, END_DATE)

    expect(result).toEqual({
      added: [newShift],
      updated: [],
      deleted: [oldShift],
    })
  })

  it("D15: today と endDate 当日は追加・更新・削除すべて対象（両端含む）", () => {
    const todayUpdatedBefore = createSnapshot({
      id: 1501,
      date: TODAY,
      startTime: { hour: 6, minute: 0 },
      endTime: { hour: 9, minute: 0 },
    })
    const todayUpdatedAfter = createSnapshot({
      id: 1501,
      date: TODAY,
      startTime: { hour: 6, minute: 0 },
      endTime: { hour: 10, minute: 0 },
    })
    const todayDeleted = createSnapshot({ id: 1502, date: TODAY })
    const todayAdded = createSnapshot({ id: 1503, date: TODAY })

    const endUpdatedBefore = createSnapshot({
      id: 1504,
      date: END_DATE,
      position: "ホール",
    })
    const endUpdatedAfter = createSnapshot({
      id: 1504,
      date: END_DATE,
      position: "キッチン",
    })
    const endDeleted = createSnapshot({ id: 1505, date: END_DATE })
    const endAdded = createSnapshot({ id: 1506, date: END_DATE })

    const result = detectShiftChanges(
      [todayUpdatedBefore, todayDeleted, endUpdatedBefore, endDeleted],
      [todayUpdatedAfter, todayAdded, endUpdatedAfter, endAdded],
      TODAY,
      END_DATE,
    )

    expect(sortById(result.added)).toEqual([todayAdded, endAdded])
    expect(sortUpdatedById(result.updated)).toEqual([
      {
        before: todayUpdatedBefore,
        after: todayUpdatedAfter,
        changedFields: ["endTime"],
      },
      {
        before: endUpdatedBefore,
        after: endUpdatedAfter,
        changedFields: ["position"],
      },
    ])
    expect(sortById(result.deleted)).toEqual([todayDeleted, endDeleted])
  })

  it("D16: 昨日以前の追加・消滅および変更前後とも過去の更新は差分に含めない", () => {
    const pastAdded = createSnapshot({ id: 1601, date: "2026-04-14" })
    const pastDeleted = createSnapshot({ id: 1602, date: "2026-04-14" })
    const pastUpdatedBefore = createSnapshot({
      id: 1603,
      date: "2026-04-10",
      endTime: { hour: 16, minute: 0 },
    })
    const pastUpdatedAfter = createSnapshot({
      id: 1603,
      date: "2026-04-14",
      endTime: { hour: 17, minute: 0 },
    })

    const result = detectShiftChanges(
      [pastDeleted, pastUpdatedBefore],
      [pastAdded, pastUpdatedAfter],
      TODAY,
      END_DATE,
    )

    expect(result).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("D17: 前月末や endDate 翌日など期間外の旧 ID が消滅しても deleted に含めない", () => {
    const prevMonth = createSnapshot({
      id: 1701,
      date: "2026-03-31",
      startTime: { hour: 22, minute: 0 },
      endTime: { hour: 26, minute: 0 },
    })
    const afterEnd = createSnapshot({
      id: 1702,
      date: "2026-06-01",
    })

    const result = detectShiftChanges([prevMonth, afterEnd], [], TODAY, END_DATE)

    expect(result).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("D19: endDate の 22:00〜26:00 と 24:30〜27:00 で勤務日と拡張時刻を保持する", () => {
    const overnight = createSnapshot({
      id: 1901,
      date: END_DATE,
      startTime: { hour: 22, minute: 0 },
      endTime: { hour: 26, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 24, minute: 0 },
          endTime: { hour: 24, minute: 30 },
        },
      ],
    })
    const lateStart = createSnapshot({
      id: 1902,
      date: END_DATE,
      startTime: { hour: 24, minute: 30 },
      endTime: { hour: 27, minute: 0 },
    })

    const addedResult = detectShiftChanges(
      [],
      [overnight, lateStart],
      TODAY,
      END_DATE,
    )
    expect(sortById(addedResult.added)).toEqual([overnight, lateStart])

    const deletedResult = detectShiftChanges(
      [overnight, lateStart],
      [],
      TODAY,
      END_DATE,
    )
    expect(sortById(deletedResult.deleted)).toEqual([overnight, lateStart])
  })

  it("D26: GAS グローバルなしで入力を変更せず同じ値から同じ差分を返す", () => {
    expect(typeof (globalThis as Record<string, unknown>)["LockService"]).toBe(
      "undefined",
    )
    expect(typeof (globalThis as Record<string, unknown>)["HtmlService"]).toBe(
      "undefined",
    )
    expect(typeof (globalThis as Record<string, unknown>)["UrlFetchApp"]).toBe(
      "undefined",
    )
    expect(typeof (globalThis as Record<string, unknown>)["CalendarApp"]).toBe(
      "undefined",
    )

    const previous = deepFreeze([
      createSnapshot({
        id: 2601,
        date: "2026-04-20",
        position: "ホール",
        restTimes: [
          {
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 12, minute: 30 },
          },
        ],
      }),
      createSnapshot({ id: 2602, date: "2026-04-21" }),
    ])
    const current = deepFreeze([
      createSnapshot({
        id: 2601,
        date: "2026-04-20",
        position: "キッチン",
        restTimes: [
          {
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 12, minute: 30 },
          },
        ],
      }),
      createSnapshot({ id: 2603, date: "2026-04-22" }),
    ])

    const previousSnapshot = JSON.stringify(previous)
    const currentSnapshot = JSON.stringify(current)

    const first = detectShiftChanges(previous, current, TODAY, END_DATE)
    const second = detectShiftChanges(previous, current, TODAY, END_DATE)

    expect(JSON.stringify(previous)).toBe(previousSnapshot)
    expect(JSON.stringify(current)).toBe(currentSnapshot)
    expect(second).toEqual(first)
    expect(first.added.map((s) => s.id)).toEqual([2603])
    expect(first.updated.map((u) => u.after.id)).toEqual([2601])
    expect(first.deleted.map((s) => s.id)).toEqual([2602])
  })

  it("D37: 異なる休憩二区間の順序だけが逆転したとき changedFields は restTimes のみで before・after は各入力順を保持する", () => {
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

    const result = detectShiftChanges([before], [after], TODAY, END_DATE)

    expect(result).toEqual({
      added: [],
      updated: [{ before, after, changedFields: ["restTimes"] }],
      deleted: [],
    })
    expect(result.updated[0]?.before.restTimes).toEqual([restA, restB])
    expect(result.updated[0]?.after.restTimes).toEqual([restB, restA])
  })
})

describe("detectShiftChanges 同日変更と別日移動", () => {
  it("D01: 前回も今回も空なら差分なし", () => {
    expect(detectShiftChanges([], [], TODAY, END_DATE)).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it.each([TODAY, "2026-04-20", END_DATE])(
    "D02: 期間内（%s）に今回だけの組は added に1件返す",
    (date) => {
      const addedShift = createSnapshot({
        id: 10201,
        date,
        position: "ホール",
        startTime: { hour: 9, minute: 30 },
        endTime: { hour: 18, minute: 15 },
        restTimes: [
          {
            startTime: { hour: 13, minute: 0 },
            endTime: { hour: 13, minute: 45 },
          },
        ],
      })

      expect(detectShiftChanges([], [addedShift], TODAY, END_DATE)).toEqual({
        added: [addedShift],
        updated: [],
        deleted: [],
      })
    },
  )

  it.each([TODAY, "2026-04-20", END_DATE])(
    "D03: 期間内（%s）に前回だけの組は deleted に1件返す",
    (date) => {
      const removedShift = createSnapshot({
        id: 10301,
        date,
        position: "キッチン",
        startTime: { hour: 10, minute: 0 },
        endTime: { hour: 18, minute: 30 },
        restTimes: [
          {
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 14, minute: 30 },
          },
        ],
      })

      expect(detectShiftChanges([removedShift], [], TODAY, END_DATE)).toEqual({
        added: [],
        updated: [],
        deleted: [removedShift],
      })
    },
  )

  it("D04: 同じ組で各値が等しい別オブジェクトなら差分なし", () => {
    const prev = createSnapshot({
      id: 10401,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 30 },
      restTimes: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    })
    const curr = createSnapshot({
      id: 10401,
      date: "2026-04-20",
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 30 },
      restTimes: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    })

    expect(detectShiftChanges([prev], [curr], TODAY, END_DATE)).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it.each<{
    label: string
    before: ShiftSnapshot
    after: ShiftSnapshot
    expectedFields: ChangedField[]
  }>([
    {
      label: "開始の時のみ",
      before: createSnapshot({ id: 10501, startTime: { hour: 9, minute: 0 } }),
      after: createSnapshot({ id: 10501, startTime: { hour: 10, minute: 0 } }),
      expectedFields: ["startTime"],
    },
    {
      label: "開始の分のみ",
      before: createSnapshot({ id: 10502, startTime: { hour: 9, minute: 0 } }),
      after: createSnapshot({ id: 10502, startTime: { hour: 9, minute: 15 } }),
      expectedFields: ["startTime"],
    },
    {
      label: "終了の時のみ",
      before: createSnapshot({ id: 10503, endTime: { hour: 17, minute: 0 } }),
      after: createSnapshot({ id: 10503, endTime: { hour: 18, minute: 0 } }),
      expectedFields: ["endTime"],
    },
    {
      label: "終了の分のみ",
      before: createSnapshot({ id: 10504, endTime: { hour: 17, minute: 0 } }),
      after: createSnapshot({ id: 10504, endTime: { hour: 17, minute: 45 } }),
      expectedFields: ["endTime"],
    },
    {
      label: "position が文字列から null",
      before: createSnapshot({ id: 10505, position: "ホール" }),
      after: createSnapshot({ id: 10505, position: null }),
      expectedFields: ["position"],
    },
    {
      label: "position が null から文字列",
      before: createSnapshot({ id: 10506, position: null }),
      after: createSnapshot({ id: 10506, position: "キッチン" }),
      expectedFields: ["position"],
    },
    {
      label: "4項目すべて同時変更（型宣言順）",
      before: createSnapshot({
        id: 10507,
        date: "2026-04-20",
        position: "ホール",
        startTime: { hour: 9, minute: 0 },
        endTime: { hour: 17, minute: 0 },
        restTimes: [],
      }),
      after: createSnapshot({
        id: 10507,
        date: "2026-04-20",
        position: "キッチン",
        startTime: { hour: 10, minute: 15 },
        endTime: { hour: 19, minute: 30 },
        restTimes: [
          {
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 14, minute: 45 },
          },
        ],
      }),
      expectedFields: ["startTime", "endTime", "position", "restTimes"],
    },
  ])(
    "D05: 期間内の同じ組で $label が変化すると updated 1件と型宣言順の changedFields を返す",
    ({ before, after, expectedFields }) => {
      expect(detectShiftChanges([before], [after], TODAY, END_DATE)).toEqual({
        added: [],
        updated: [{ before, after, changedFields: expectedFields }],
        deleted: [],
      })
    },
  )

  it.each<{
    label: string
    beforeRests: ShiftSnapshot["restTimes"]
    afterRests: ShiftSnapshot["restTimes"]
  }>([
    {
      label: "休憩追加",
      beforeRests: [],
      afterRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    },
    {
      label: "休憩削除",
      beforeRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
      afterRests: [],
    },
    {
      label: "休憩の順序入替",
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
          startTime: { hour: 15, minute: 0 },
          endTime: { hour: 15, minute: 15 },
        },
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
    },
    {
      label: "休憩開始の時のみ変化",
      beforeRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 13, minute: 0 },
        },
      ],
      afterRests: [
        {
          startTime: { hour: 11, minute: 0 },
          endTime: { hour: 13, minute: 0 },
        },
      ],
    },
    {
      label: "休憩終了の分のみ変化",
      beforeRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 30 },
        },
      ],
      afterRests: [
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 45 },
        },
      ],
    },
  ])(
    "D06: $label だけの変化は changedFields=['restTimes'] のみ返す",
    ({ beforeRests, afterRests }) => {
      const before = createSnapshot({ id: 10601, restTimes: beforeRests })
      const after = createSnapshot({ id: 10601, restTimes: afterRests })

      expect(detectShiftChanges([before], [after], TODAY, END_DATE)).toEqual({
        added: [],
        updated: [{ before, after, changedFields: ["restTimes"] }],
        deleted: [],
      })
    },
  )

  it("D07: 同日で ID が変わると旧を deleted、新を added とし updated は空", () => {
    const oldShift = createSnapshot({ id: 10701, date: "2026-04-20" })
    const newShift = createSnapshot({ id: 10702, date: "2026-04-20" })

    expect(detectShiftChanges([oldShift], [newShift], TODAY, END_DATE)).toEqual(
      {
        added: [newShift],
        updated: [],
        deleted: [oldShift],
      },
    )
  })

  it("D08: 同じ組の内容変更が昨日以前または endDate より後なら差分なし", () => {
    const yesterdayBefore = createSnapshot({
      id: 10801,
      date: "2026-04-14",
      endTime: { hour: 17, minute: 0 },
    })
    const yesterdayAfter = createSnapshot({
      id: 10801,
      date: "2026-04-14",
      endTime: { hour: 18, minute: 0 },
    })
    const afterEndBefore = createSnapshot({
      id: 10802,
      date: "2026-06-01",
      position: "ホール",
    })
    const afterEndAfter = createSnapshot({
      id: 10802,
      date: "2026-06-01",
      position: "キッチン",
    })

    expect(
      detectShiftChanges(
        [yesterdayBefore, afterEndBefore],
        [yesterdayAfter, afterEndAfter],
        TODAY,
        END_DATE,
      ),
    ).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("M01: today から endDate へ移動および逆方向の移動は deleted と added 各1件で updated は空", () => {
    const today = "2026-04-01"
    const endDate = "2026-05-31"

    const forwardBefore = createSnapshot({
      id: 20101,
      date: today,
      position: "ホール",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
    })
    const forwardAfter = createSnapshot({
      id: 20101,
      date: endDate,
      position: "キッチン",
      startTime: { hour: 10, minute: 30 },
      endTime: { hour: 19, minute: 0 },
    })

    expect(
      detectShiftChanges([forwardBefore], [forwardAfter], today, endDate),
    ).toEqual({
      added: [forwardAfter],
      updated: [],
      deleted: [forwardBefore],
    })

    const reverseBefore = createSnapshot({
      id: 20102,
      date: endDate,
    })
    const reverseAfter = createSnapshot({
      id: 20102,
      date: today,
    })

    expect(
      detectShiftChanges([reverseBefore], [reverseAfter], today, endDate),
    ).toEqual({
      added: [reverseAfter],
      updated: [],
      deleted: [reverseBefore],
    })
  })

  it("M02: 同一 ID が過去から期間内へ移動すると added のみ返す", () => {
    const pastShift = createSnapshot({ id: 20201, date: "2026-04-10" })
    const inRangeShift = createSnapshot({ id: 20201, date: "2026-04-20" })

    expect(
      detectShiftChanges([pastShift], [inRangeShift], TODAY, END_DATE),
    ).toEqual({
      added: [inRangeShift],
      updated: [],
      deleted: [],
    })
  })

  it("M03: 同一 ID が期間内から当月の過去へ移動すると deleted のみ返す", () => {
    const inRangeShift = createSnapshot({ id: 20301, date: "2026-04-20" })
    const pastShift = createSnapshot({ id: 20301, date: "2026-04-10" })

    expect(
      detectShiftChanges([inRangeShift], [pastShift], TODAY, END_DATE),
    ).toEqual({
      added: [],
      updated: [],
      deleted: [inRangeShift],
    })
  })

  it("M04: 同一 ID が当月の過去日同士で移動しても差分なし", () => {
    const before = createSnapshot({ id: 20401, date: "2026-04-05" })
    const after = createSnapshot({ id: 20401, date: "2026-04-14" })

    expect(detectShiftChanges([before], [after], TODAY, END_DATE)).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("M05: 同一 ID が endDate 翌日から期間内へ移動すると added のみ返す", () => {
    const afterEndShift = createSnapshot({ id: 20501, date: "2026-06-01" })
    const inRangeShift = createSnapshot({ id: 20501, date: "2026-05-31" })

    expect(
      detectShiftChanges([afterEndShift], [inRangeShift], TODAY, END_DATE),
    ).toEqual({
      added: [inRangeShift],
      updated: [],
      deleted: [],
    })
  })

  it("M06: 同一 ID が期間内から endDate 翌日へ移動すると deleted のみ返す", () => {
    const inRangeShift = createSnapshot({ id: 20601, date: "2026-05-31" })
    const afterEndShift = createSnapshot({ id: 20601, date: "2026-06-01" })

    expect(
      detectShiftChanges([inRangeShift], [afterEndShift], TODAY, END_DATE),
    ).toEqual({
      added: [],
      updated: [],
      deleted: [inRangeShift],
    })
  })

  it("M07: 前後とも期間外の移動および期間外だけの追加・消滅は差分なし", () => {
    const pastToAfterEndBefore = createSnapshot({
      id: 20701,
      date: "2026-04-10",
    })
    const pastToAfterEndAfter = createSnapshot({
      id: 20701,
      date: "2026-06-01",
    })
    const afterEndToPastBefore = createSnapshot({
      id: 20702,
      date: "2026-06-01",
    })
    const afterEndToPastAfter = createSnapshot({
      id: 20702,
      date: "2026-04-14",
    })
    const pastDeleted = createSnapshot({ id: 20703, date: "2026-03-31" })
    const afterEndDeleted = createSnapshot({ id: 20704, date: "2026-06-02" })
    const pastAdded = createSnapshot({ id: 20705, date: "2026-04-14" })
    const afterEndAdded = createSnapshot({ id: 20706, date: "2026-06-01" })

    expect(
      detectShiftChanges(
        [
          pastToAfterEndBefore,
          afterEndToPastBefore,
          pastDeleted,
          afterEndDeleted,
        ],
        [
          pastToAfterEndAfter,
          afterEndToPastAfter,
          pastAdded,
          afterEndAdded,
        ],
        TODAY,
        END_DATE,
      ),
    ).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
  })

  it("C01: 同一 ID の複数勤務日が前回・今回にあり順序が逆でも日ごとに照合し変化した日のみ更新する", () => {
    const day1Prev = createSnapshot({
      id: 30101,
      date: "2026-04-20",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
    })
    const day2Prev = createSnapshot({
      id: 30101,
      date: "2026-04-21",
      startTime: { hour: 10, minute: 0 },
      endTime: { hour: 18, minute: 0 },
    })
    const day2Curr = createSnapshot({
      id: 30101,
      date: "2026-04-21",
      startTime: { hour: 10, minute: 0 },
      endTime: { hour: 19, minute: 0 },
    })
    const day1Curr = createSnapshot({
      id: 30101,
      date: "2026-04-20",
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 17, minute: 0 },
    })

    expect(
      detectShiftChanges(
        [day1Prev, day2Prev],
        [day2Curr, day1Curr],
        TODAY,
        END_DATE,
      ),
    ).toEqual({
      added: [],
      updated: [
        { before: day2Prev, after: day2Curr, changedFields: ["endTime"] },
      ],
      deleted: [],
    })
  })

  it("C02: 旧日と新日が前回に両方あり今回に新日だけ残るとき旧日を deleted にし新日は必要時のみ updated にする", () => {
    const oldDay = createSnapshot({
      id: 30201,
      date: "2026-04-20",
      endTime: { hour: 17, minute: 0 },
    })
    const newDayBefore = createSnapshot({
      id: 30201,
      date: "2026-04-25",
      endTime: { hour: 17, minute: 0 },
    })
    const newDaySame = createSnapshot({
      id: 30201,
      date: "2026-04-25",
      endTime: { hour: 17, minute: 0 },
    })
    const newDayUpdated = createSnapshot({
      id: 30201,
      date: "2026-04-25",
      endTime: { hour: 18, minute: 30 },
    })

    expect(
      detectShiftChanges([oldDay, newDayBefore], [newDaySame], TODAY, END_DATE),
    ).toEqual({
      added: [],
      updated: [],
      deleted: [oldDay],
    })

    expect(
      detectShiftChanges(
        [oldDay, newDayBefore],
        [newDayUpdated],
        TODAY,
        END_DATE,
      ),
    ).toEqual({
      added: [],
      updated: [
        {
          before: newDayBefore,
          after: newDayUpdated,
          changedFields: ["endTime"],
        },
      ],
      deleted: [oldDay],
    })
  })

  it("C12: endDate の 24:30〜27:00 勤務は勤務日で期間内とみなし追加・無変化・削除を判定する", () => {
    const lateShift = createSnapshot({
      id: 31201,
      date: END_DATE,
      startTime: { hour: 24, minute: 30 },
      endTime: { hour: 27, minute: 0 },
    })

    expect(detectShiftChanges([], [lateShift], TODAY, END_DATE)).toEqual({
      added: [lateShift],
      updated: [],
      deleted: [],
    })
    expect(
      detectShiftChanges([lateShift], [{ ...lateShift }], TODAY, END_DATE),
    ).toEqual({
      added: [],
      updated: [],
      deleted: [],
    })
    expect(detectShiftChanges([lateShift], [], TODAY, END_DATE)).toEqual({
      added: [],
      updated: [],
      deleted: [lateShift],
    })
  })
})
