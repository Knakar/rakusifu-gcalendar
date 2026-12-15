import { describe, expect, it } from "vitest"
import type { DailySchedule, WorkSchedule } from "../src/index"
import { parseSchedules } from "../src/parseSchedules"
import type { ApiResponse } from "../src/parseSchedules"

describe("parseSchedules", () => {
  it("P01: 勤務と休憩の時刻を startTime と endTime に数値変換し、25時05分も勤務日を変えず保持する", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 5,
              end_hour: 17,
              end_minute: 30,
              rest_times: [
                {
                  start_hour: 12,
                  start_minute: 0,
                  end_hour: 12,
                  end_minute: 45,
                },
              ],
            },
            {
              date: "2026-04-11",
              start_hour: 22,
              start_minute: 0,
              end_hour: 25,
              end_minute: 5,
              rest_times: [
                {
                  start_hour: 24,
                  start_minute: 10,
                  end_hour: 25,
                  end_minute: 5,
                },
              ],
            },
          ],
        },
      ],
    }

    const expected: DailySchedule[] = [
      {
        date: "2026-04-10",
        schedules: [
          {
            startTime: { hour: 9, minute: 5 },
            endTime: { hour: 17, minute: 30 },
            restTimes: [
              {
                startTime: { hour: 12, minute: 0 },
                endTime: { hour: 12, minute: 45 },
              },
            ],
          },
        ],
      },
      {
        date: "2026-04-11",
        schedules: [
          {
            startTime: { hour: 22, minute: 0 },
            endTime: { hour: 25, minute: 5 },
            restTimes: [
              {
                startTime: { hour: 24, minute: 10 },
                endTime: { hour: 25, minute: 5 },
              },
            ],
          },
        ],
      },
    ]

    expect(parseSchedules(data)).toEqual(expected)
  })

  it("P02: 複数 term にまたがる日付 B、A、B を日付初出順・勤務入力順でまとめ開始時刻で並べ替えない", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-20",
              start_hour: 14,
              start_minute: 0,
              end_hour: 18,
              end_minute: 0,
              rest_times: [],
            },
            {
              date: "2026-04-05",
              start_hour: 10,
              start_minute: 0,
              end_hour: 15,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
        {
          schedules: [
            {
              date: "2026-04-20",
              start_hour: 9,
              start_minute: 0,
              end_hour: 12,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    const expected: DailySchedule[] = [
      {
        date: "2026-04-20",
        schedules: [
          {
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [],
          },
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 12, minute: 0 },
            restTimes: [],
          },
        ],
      },
      {
        date: "2026-04-05",
        schedules: [
          {
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(parseSchedules(data)).toEqual(expected)
  })

  it("P03: rest_times が複数件のとき全件を入力順で restTimes に入れる", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-15",
              start_hour: 9,
              start_minute: 0,
              end_hour: 19,
              end_minute: 0,
              rest_times: [
                {
                  start_hour: 15,
                  start_minute: 15,
                  end_hour: 15,
                  end_minute: 30,
                },
                {
                  start_hour: 12,
                  start_minute: 0,
                  end_hour: 12,
                  end_minute: 45,
                },
                {
                  start_hour: 17,
                  start_minute: 0,
                  end_hour: 17,
                  end_minute: 10,
                },
              ],
            },
          ],
        },
      ],
    }

    const expectedWork: WorkSchedule = {
      startTime: { hour: 9, minute: 0 },
      endTime: { hour: 19, minute: 0 },
      restTimes: [
        {
          startTime: { hour: 15, minute: 15 },
          endTime: { hour: 15, minute: 30 },
        },
        {
          startTime: { hour: 12, minute: 0 },
          endTime: { hour: 12, minute: 45 },
        },
        {
          startTime: { hour: 17, minute: 0 },
          endTime: { hour: 17, minute: 10 },
        },
      ],
    }

    expect(parseSchedules(data)).toEqual([
      { date: "2026-04-15", schedules: [expectedWork] },
    ])
  })

  it.each([
    { label: "空配列", restTimes: [] },
    { label: "null", restTimes: null },
  ])(
    "P04: rest_times が $label のとき restTimes を空配列にする",
    ({ restTimes }) => {
      const data: ApiResponse = {
        user_submit_terms: [
          {
            schedules: [
              {
                date: "2026-04-15",
                start_hour: 9,
                start_minute: 0,
                end_hour: 17,
                end_minute: 0,
                rest_times: restTimes,
              },
            ],
          },
        ],
      }

      expect(parseSchedules(data)).toEqual([
        {
          date: "2026-04-15",
          schedules: [
            {
              startTime: { hour: 9, minute: 0 },
              endTime: { hour: 17, minute: 0 },
              restTimes: [],
            },
          ],
        },
      ])
    },
  )

  it("P05: off が true の勤務を除き、同日の off が false または省略された未削除勤務を残す", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 0,
              end_hour: 12,
              end_minute: 0,
              rest_times: [],
              off: true,
            },
            {
              date: "2026-04-10",
              start_hour: 13,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              off: false,
            },
            {
              date: "2026-04-10",
              start_hour: 18,
              start_minute: 0,
              end_hour: 21,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            startTime: { hour: 13, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
          {
            startTime: { hour: 18, minute: 0 },
            endTime: { hour: 21, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P06: deleted_at が null、undefined、または省略のとき off が true でなければ残す", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 0,
              end_hour: 11,
              end_minute: 0,
              rest_times: [],
              deleted_at: null,
            },
            {
              date: "2026-04-10",
              start_hour: 12,
              start_minute: 0,
              end_hour: 14,
              end_minute: 0,
              rest_times: [],
              deleted_at: undefined,
            },
            {
              date: "2026-04-10",
              start_hour: 15,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
            {
              date: "2026-04-10",
              start_hour: 18,
              start_minute: 0,
              end_hour: 20,
              end_minute: 0,
              rest_times: [],
              off: true,
              deleted_at: null,
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 11, minute: 0 },
            restTimes: [],
          },
          {
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
          {
            startTime: { hour: 15, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P07: deleted_at が日時文字列または空文字列の勤務を除く", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 0,
              end_hour: 12,
              end_minute: 0,
              rest_times: [],
              deleted_at: "2026-04-01T10:00:00+09:00",
            },
            {
              date: "2026-04-10",
              start_hour: 13,
              start_minute: 0,
              end_hour: 15,
              end_minute: 0,
              rest_times: [],
              deleted_at: "",
            },
            {
              date: "2026-04-10",
              start_hour: 16,
              start_minute: 0,
              end_hour: 19,
              end_minute: 0,
              rest_times: [],
              deleted_at: null,
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            startTime: { hour: 16, minute: 0 },
            endTime: { hour: 19, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P08: ある日が休み・削除済みのみのときその日の日別要素を作らない", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 0,
              end_hour: 12,
              end_minute: 0,
              rest_times: [],
              off: true,
            },
            {
              date: "2026-04-10",
              start_hour: 13,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              deleted_at: "2026-04-01T00:00:00+09:00",
            },
            {
              date: "2026-04-11",
              start_hour: 9,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data)).toEqual([
      {
        date: "2026-04-11",
        schedules: [
          {
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it.each<{ label: string; data: ApiResponse }>([
    {
      label: "user_submit_terms が空",
      data: { user_submit_terms: [] },
    },
    {
      label: "全 schedules が空",
      data: { user_submit_terms: [{ schedules: [] }, { schedules: [] }] },
    },
    {
      label: "全勤務が除外対象",
      data: {
        user_submit_terms: [
          {
            schedules: [
              {
                date: "2026-04-10",
                start_hour: 9,
                start_minute: 0,
                end_hour: 17,
                end_minute: 0,
                rest_times: [],
                off: true,
              },
              {
                date: "2026-04-11",
                start_hour: 9,
                start_minute: 0,
                end_hour: 17,
                end_minute: 0,
                rest_times: [],
                deleted_at: "2026-04-01T00:00:00+09:00",
              },
              {
                date: "2026-04-12",
                start_hour: 9,
                start_minute: 0,
                end_hour: 17,
                end_minute: 0,
                rest_times: [],
                deleted_at: "",
              },
            ],
          },
        ],
      },
    },
  ])("P09: $label のとき空配列を返す", ({ data }) => {
    expect(parseSchedules(data)).toEqual([])
  })
})
