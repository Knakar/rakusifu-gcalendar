import { describe, expect, it } from "vitest"
import type { DailySchedule, WorkSchedule } from "../src/index"
import { parseSchedules } from "../src/parseSchedules"
import type { ApiResponse } from "../src/parseSchedules"

const EMPTY_GENRES: ReadonlyMap<number, string> = new Map<number, string>()

describe("parseSchedules", () => {
  it("P01: 同日に同じジャンルの別シフトがあるとき各要素に数値 id をそのまま保持し両方返す", () => {
    const genres = new Map<number, string>([[10, "ホール"]])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 1001,
              date: "2026-04-10",
              attending_genre_id: 10,
              belonging_genre_id: 10,
              start_hour: 9,
              start_minute: 0,
              end_hour: 13,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 1002,
              date: "2026-04-10",
              attending_genre_id: 10,
              belonging_genre_id: 10,
              start_hour: 17,
              start_minute: 0,
              end_hour: 21,
              end_minute: 0,
              rest_times: [],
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
            id: 1001,
            position: "ホール",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 13, minute: 0 },
            restTimes: [],
          },
          {
            id: 1002,
            position: "ホール",
            startTime: { hour: 17, minute: 0 },
            endTime: { hour: 21, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(parseSchedules(data, genres)).toEqual(expected)
  })

  it("P02: 両方のジャンル ID に異なる名前があるとき attending_genre_id の名前を返し数値 0 も有効にする", () => {
    const genres = new Map<number, string>([
      [0, "受付"],
      [1, "ホール"],
      [2, "キッチン"],
    ])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 201,
              date: "2026-04-10",
              attending_genre_id: 2,
              belonging_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 13,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 202,
              date: "2026-04-10",
              attending_genre_id: 0,
              belonging_genre_id: 1,
              start_hour: 14,
              start_minute: 0,
              end_hour: 18,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, genres)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 201,
            position: "キッチン",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 13, minute: 0 },
            restTimes: [],
          },
          {
            id: 202,
            position: "受付",
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P03: attending_genre_id が null・明示的な undefined・省略のとき belonging_genre_id を使い数値 0 も有効にする", () => {
    const genres = new Map<number, string>([
      [0, "受付"],
      [1, "ホール"],
    ])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 301,
              date: "2026-04-10",
              attending_genre_id: null,
              belonging_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 11,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 302,
              date: "2026-04-10",
              attending_genre_id: undefined,
              belonging_genre_id: 1,
              start_hour: 12,
              start_minute: 0,
              end_hour: 14,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 303,
              date: "2026-04-10",
              belonging_genre_id: 0,
              start_hour: 15,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 304,
              date: "2026-04-10",
              attending_genre_id: null,
              belonging_genre_id: 0,
              start_hour: 18,
              start_minute: 0,
              end_hour: 20,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, genres)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 301,
            position: "ホール",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 11, minute: 0 },
            restTimes: [],
          },
          {
            id: 302,
            position: "ホール",
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
          {
            id: 303,
            position: "受付",
            startTime: { hour: 15, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
          {
            id: 304,
            position: "受付",
            startTime: { hour: 18, minute: 0 },
            endTime: { hour: 20, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P04: 両 ID が null・undefined または省略のときシフトを残し position を null にする", () => {
    const genres = new Map<number, string>([[1, "ホール"]])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 401,
              date: "2026-04-10",
              attending_genre_id: null,
              belonging_genre_id: null,
              start_hour: 9,
              start_minute: 0,
              end_hour: 11,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 402,
              date: "2026-04-10",
              attending_genre_id: undefined,
              belonging_genre_id: undefined,
              start_hour: 12,
              start_minute: 0,
              end_hour: 14,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 403,
              date: "2026-04-10",
              start_hour: 15,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, genres)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 401,
            position: null,
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 11, minute: 0 },
            restTimes: [],
          },
          {
            id: 402,
            position: null,
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
          {
            id: 403,
            position: null,
            startTime: { hour: 15, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P05: 選択した ID が未登録のとき position を null にし attending 未登録でも登録済み belonging に切り替えない", () => {
    const genres = new Map<number, string>([[1, "ホール"]])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 501,
              date: "2026-04-10",
              attending_genre_id: 999,
              belonging_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 11,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 502,
              date: "2026-04-10",
              attending_genre_id: 0,
              belonging_genre_id: 1,
              start_hour: 12,
              start_minute: 0,
              end_hour: 14,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 503,
              date: "2026-04-10",
              attending_genre_id: null,
              belonging_genre_id: 999,
              start_hour: 15,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, genres)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 501,
            position: null,
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 11, minute: 0 },
            restTimes: [],
          },
          {
            id: 502,
            position: null,
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
          {
            id: 503,
            position: null,
            startTime: { hour: 15, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P06: 選択した ID の名前が空文字のとき position を null にし別の ID で再検索しない", () => {
    const genres = new Map<number, string>([
      [1, "ホール"],
      [2, ""],
    ])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 601,
              date: "2026-04-10",
              attending_genre_id: 2,
              belonging_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 13,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 602,
              date: "2026-04-10",
              attending_genre_id: null,
              belonging_genre_id: 2,
              start_hour: 14,
              start_minute: 0,
              end_hour: 18,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, genres)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 601,
            position: null,
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 13, minute: 0 },
            restTimes: [],
          },
          {
            id: 602,
            position: null,
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P07: 名前が空白のみまたは前後に空白を含むとき空文字以外は加工せずそのまま返す", () => {
    const genres = new Map<number, string>([
      [1, "   "],
      [2, " ホール "],
      [3, "\u3000"],
    ])
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 701,
              date: "2026-04-10",
              attending_genre_id: 1,
              start_hour: 9,
              start_minute: 0,
              end_hour: 11,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 702,
              date: "2026-04-10",
              attending_genre_id: 2,
              start_hour: 12,
              start_minute: 0,
              end_hour: 14,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 703,
              date: "2026-04-10",
              belonging_genre_id: 3,
              start_hour: 15,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, genres)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 701,
            position: "   ",
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 11, minute: 0 },
            restTimes: [],
          },
          {
            id: 702,
            position: " ホール ",
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
          {
            id: 703,
            position: "\u3000",
            startTime: { hour: 15, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P08: off が true または deleted_at が日時文字列・空文字列のシフトを除き、除外分しかない日付は返さない", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 801,
              date: "2026-04-09",
              start_hour: 9,
              start_minute: 0,
              end_hour: 12,
              end_minute: 0,
              rest_times: [],
              off: true,
            },
            {
              id: 802,
              date: "2026-04-09",
              start_hour: 13,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              deleted_at: "2026-04-01T00:00:00+09:00",
            },
            {
              id: 803,
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 0,
              end_hour: 12,
              end_minute: 0,
              rest_times: [],
              deleted_at: "2026-04-01T10:00:00+09:00",
            },
            {
              id: 804,
              date: "2026-04-10",
              start_hour: 13,
              start_minute: 0,
              end_hour: 15,
              end_minute: 0,
              rest_times: [],
              deleted_at: "",
            },
            {
              id: 805,
              date: "2026-04-10",
              start_hour: 16,
              start_minute: 0,
              end_hour: 19,
              end_minute: 0,
              rest_times: [],
              deleted_at: null,
            },
            {
              id: 806,
              date: "2026-04-11",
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
    }

    expect(parseSchedules(data, EMPTY_GENRES)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 805,
            position: null,
            startTime: { hour: 16, minute: 0 },
            endTime: { hour: 19, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P09: off が false または省略かつ deleted_at が null・undefined・省略のシフトを残す", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 901,
              date: "2026-04-10",
              start_hour: 9,
              start_minute: 0,
              end_hour: 11,
              end_minute: 0,
              rest_times: [],
              off: false,
              deleted_at: null,
            },
            {
              id: 902,
              date: "2026-04-10",
              start_hour: 12,
              start_minute: 0,
              end_hour: 14,
              end_minute: 0,
              rest_times: [],
              off: false,
              deleted_at: undefined,
            },
            {
              id: 903,
              date: "2026-04-10",
              start_hour: 15,
              start_minute: 0,
              end_hour: 17,
              end_minute: 0,
              rest_times: [],
              deleted_at: null,
            },
            {
              id: 904,
              date: "2026-04-10",
              start_hour: 18,
              start_minute: 0,
              end_hour: 20,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 905,
              date: "2026-04-10",
              start_hour: 21,
              start_minute: 0,
              end_hour: 22,
              end_minute: 0,
              rest_times: [],
              off: true,
              deleted_at: null,
            },
          ],
        },
      ],
    }

    expect(parseSchedules(data, EMPTY_GENRES)).toEqual([
      {
        date: "2026-04-10",
        schedules: [
          {
            id: 901,
            position: null,
            startTime: { hour: 9, minute: 0 },
            endTime: { hour: 11, minute: 0 },
            restTimes: [],
          },
          {
            id: 902,
            position: null,
            startTime: { hour: 12, minute: 0 },
            endTime: { hour: 14, minute: 0 },
            restTimes: [],
          },
          {
            id: 903,
            position: null,
            startTime: { hour: 15, minute: 0 },
            endTime: { hour: 17, minute: 0 },
            restTimes: [],
          },
          {
            id: 904,
            position: null,
            startTime: { hour: 18, minute: 0 },
            endTime: { hour: 20, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ])
  })

  it("P10: 複数 term をまたぐ日付 B・A・B を日付初出順・勤務入力順でまとめ、除外行は初出順に影響しない", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 1000,
              date: "2026-04-05",
              start_hour: 8,
              start_minute: 0,
              end_hour: 9,
              end_minute: 0,
              rest_times: [],
              off: true,
            },
            {
              id: 1001,
              date: "2026-04-20",
              start_hour: 14,
              start_minute: 0,
              end_hour: 18,
              end_minute: 0,
              rest_times: [],
            },
            {
              id: 1002,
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
              id: 1003,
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
            id: 1001,
            position: null,
            startTime: { hour: 14, minute: 0 },
            endTime: { hour: 18, minute: 0 },
            restTimes: [],
          },
          {
            id: 1003,
            position: null,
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
            id: 1002,
            position: null,
            startTime: { hour: 10, minute: 0 },
            endTime: { hour: 15, minute: 0 },
            restTimes: [],
          },
        ],
      },
    ]

    expect(parseSchedules(data, EMPTY_GENRES)).toEqual(expected)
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
                id: 1101,
                date: "2026-04-10",
                start_hour: 9,
                start_minute: 0,
                end_hour: 17,
                end_minute: 0,
                rest_times: [],
                off: true,
              },
              {
                id: 1102,
                date: "2026-04-11",
                start_hour: 9,
                start_minute: 0,
                end_hour: 17,
                end_minute: 0,
                rest_times: [],
                deleted_at: "2026-04-01T00:00:00+09:00",
              },
              {
                id: 1103,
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
  ])("P11: $label のとき空配列を返す", ({ data }) => {
    expect(parseSchedules(data, EMPTY_GENRES)).toEqual([])
  })

  it("P12: 勤務と休憩の時刻を startTime と endTime に数値変換し、24時台・25時台も日付や時刻を繰り上げず保持する", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 1201,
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
              id: 1202,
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
            id: 1201,
            position: null,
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
            id: 1202,
            position: null,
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

    expect(parseSchedules(data, EMPTY_GENRES)).toEqual(expected)
  })

  it("P13: rest_times が複数件のとき各区間を勤務と同じ規則で変換し入力順で restTimes に入れる", () => {
    const data: ApiResponse = {
      user_submit_terms: [
        {
          schedules: [
            {
              id: 1301,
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
      id: 1301,
      position: null,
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

    expect(parseSchedules(data, EMPTY_GENRES)).toEqual([
      { date: "2026-04-15", schedules: [expectedWork] },
    ])
  })

  it.each([
    { label: "空配列", restTimes: [] },
    { label: "null", restTimes: null },
  ])(
    "P14: rest_times が $label のとき restTimes を空配列にする",
    ({ restTimes }) => {
      const data: ApiResponse = {
        user_submit_terms: [
          {
            schedules: [
              {
                id: 1401,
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

      expect(parseSchedules(data, EMPTY_GENRES)).toEqual([
        {
          date: "2026-04-15",
          schedules: [
            {
              id: 1401,
              position: null,
              startTime: { hour: 9, minute: 0 },
              endTime: { hour: 17, minute: 0 },
              restTimes: [],
            },
          ],
        },
      ])
    },
  )
})
