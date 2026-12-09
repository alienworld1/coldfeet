import { describe, expect, it } from "vitest";
import {
  chartQuery,
  normalizeChart,
  type ChartWindow,
} from "@/server/chart-facts";
import { summarizeRecord } from "@/lib/record";
import { countdownSeconds, movement } from "@/lib/tickets";
import { clockLabel, percent } from "@/lib/format";

const mint = "So11111111111111111111111111111111111111112";
const other = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const date = (seconds: number) => new Date(seconds * 1000).toISOString();
const window: ChartWindow = {
  mint,
  pool: other,
  poolSide: "quote",
  duration: 300,
  startsAt: date(5),
  deadline: date(305),
};
const candle = (timestamp: number, close = 10, volume = 1) => [
  timestamp,
  10,
  12,
  9,
  close,
  volume,
];
function envelope(rows: number[][], target = mint) {
  return {
    data: { attributes: { ohlcv_list: rows } },
    meta: { base: { address: target } },
  };
}

describe("Rollercoaster", () => {
  it("bounds the quote-side USD request to the original deadline", () => {
    expect(Object.fromEntries(chartQuery(window).params)).toEqual({
      currency: "usd",
      token: "quote",
      aggregate: "1",
      before_timestamp: "305",
      include_empty_intervals: "false",
      limit: "7",
    });
    const long = chartQuery({
      ...window,
      duration: 86400,
      startsAt: date(1),
      deadline: date(86401),
    });
    expect(long.intervalMinutes).toBe(15);
    expect(long.params.get("limit")).toBe("98");
  });

  it("drops overlapping, zero-volume and later candles and retains internal gaps", () => {
    const chart = normalizeChart(
      envelope([
        candle(300),
        candle(240, 11),
        candle(120, 10, 0),
        candle(60),
        candle(0),
        candle(240, 11),
      ]),
      window,
      date(330),
    );
    expect(chart).toMatchObject({
      expected: 4,
      fetchedAt: date(330),
      intervalMinutes: 1,
    });
    expect(chart?.candles.map((item) => item.startsAtMs)).toEqual([
      60_000, 240_000,
    ]);
    expect(chart?.extrema).toMatchObject({
      high: { high: "12" },
      low: { low: "9" },
    });
  });

  it("includes exact boundary candles and applies 15-minute alignment", () => {
    const chart = normalizeChart(
      envelope([candle(0), candle(85500), candle(86400)]),
      {
        ...window,
        duration: 86400,
        startsAt: date(0),
        deadline: date(86400),
      },
      date(86420),
    );
    expect(chart?.expected).toBe(96);
    expect(chart?.candles.map((item) => item.startsAtMs)).toEqual([
      0, 85_500_000,
    ]);
  });

  it("rejects the wrong asset, conflicting duplicates, unordered bounds, and unaligned buckets", () => {
    for (const payload of [
      envelope([candle(60)], other),
      envelope([candle(60), candle(60, 11)]),
      envelope([candle(60, 40)]),
      envelope([candle(61)]),
    ])
      expect(normalizeChart(payload, window, date(330))).toBeNull();
  });
});

it("keeps precise directions and clamps elapsed timers", () => {
  expect(movement("0.00000000000000000001")).toBe("higher");
  expect(movement("-0.00000000000000000001")).toBe("lower");
  expect(movement("0")).toBe("unchanged");
  expect(movement(null)).toBe("unavailable");
  expect(percent("0.00000000000000000001")).toBe("Up <0.01%");
  expect(countdownSeconds(date(5), 5001)).toBe(0);
  expect(clockLabel(5, true)).toBe("00:00:05");
});

it("keeps denominators, unanswered outcomes and buy/sell labels independent", () => {
  const summary = summarizeRecord([
    {
      side: "buy",
      duration: 300,
      final: "proceed",
      adherence: "held",
      market: "lower",
      reported: false,
      reportedEarly: false,
      evidence: "unchecked",
      count: 3,
    },
    {
      side: "sell",
      duration: 86400,
      final: null,
      adherence: "caved",
      market: "unavailable",
      reported: true,
      reportedEarly: true,
      evidence: "found",
      count: 2,
    },
    {
      side: "buy",
      duration: 900,
      final: null,
      adherence: null,
      market: "unopened",
      reported: false,
      reportedEarly: false,
      evidence: "checking",
      count: 1,
    },
  ]);
  expect(summary).toMatchObject({
    total: 6,
    windowLabel: "Mixed durations",
    held: 3,
    caved: 2,
    reported: 2,
    noAdherence: 1,
    decisions: {
      buy: { total: 4, proceed: 3, unanswered: 1 },
      sell: { total: 2, unanswered: 2 },
    },
    market: { lower: 3, unavailable: 2, unopened: 1 },
    evidence: {
      buy: { unchecked: 3, checking: 1 },
      sell: { found: 2, both: 2, observedOnly: 0, reportedOnly: 0 },
    },
  });
});
