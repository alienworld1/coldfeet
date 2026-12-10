import { describe, expect, it } from "vitest";
import {
  chartQuery,
  normalizeChart,
  type ChartWindow,
} from "@/server/chart-facts";
import { summarizeRecord } from "@/lib/record";
import {
  countdownSeconds,
  marketReaction,
  movement,
  summarizeRollercoaster,
  thermalHeat,
} from "@/lib/tickets";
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

it("computes thermal heat, dry-wit reactions, Rollercoaster summaries, and reason breakdowns", () => {
  expect(thermalHeat(undefined)).toBeNull();
  expect(thermalHeat("not-a-number")).toBeNull();
  expect(thermalHeat("0")).toBe(0);
  expect(thermalHeat("-10")).toBe(0.5);
  expect(thermalHeat("35")).toBe(1);

  expect(marketReaction("5")).toBe("Yeah, it mooned.");
  expect(marketReaction("-5.5")).toBe("Oof.");
  expect(marketReaction("0.1")).toBe("All that fuss for this.");
  expect(marketReaction("1.5")).toBeNull();
  expect(marketReaction(null, "missing")).toBe(
    "We missed this one. No made-up numbers.",
  );
  expect(marketReaction(null, "failed")).toBe(
    "We missed this one. No made-up numbers.",
  );

  expect(
    summarizeRollercoaster({
      intervalMinutes: 1,
      expected: 5,
      fetchedAt: date(330),
      candles: [{ startsAtMs: 60_000, high: "10", low: "9", close: "9.5" }],
      extrema: {
        high: { startsAtMs: 60_000, high: "10", low: "9", close: "9.5" },
        low: { startsAtMs: 60_000, high: "10", low: "9", close: "9.5" },
      },
    }),
  ).toBeNull();

  expect(
    summarizeRollercoaster({
      intervalMinutes: 1,
      expected: 5,
      fetchedAt: date(330),
      candles: [
        { startsAtMs: 60_000, high: "12", low: "10", close: "11" },
        { startsAtMs: 180_000, high: "11", low: "10", close: "10.5" },
      ],
      extrema: {
        high: { startsAtMs: 60_000, high: "12", low: "10", close: "11" },
        low: { startsAtMs: 180_000, high: "11", low: "10", close: "10.5" },
      },
    }),
  ).toBe("Swung 20% from its observed high down to its low.");

  expect(
    summarizeRollercoaster({
      intervalMinutes: 1,
      expected: 5,
      fetchedAt: date(330),
      candles: [
        { startsAtMs: 60_000, high: "10.01", low: "10", close: "10" },
        { startsAtMs: 120_000, high: "10.02", low: "10", close: "10.01" },
      ],
      extrema: {
        high: { startsAtMs: 120_000, high: "10.02", low: "10", close: "10.01" },
        low: { startsAtMs: 60_000, high: "10.01", low: "10", close: "10" },
      },
    }),
  ).toBe("Stayed within 0.25% across the observed intervals.");

  const withReasons = summarizeRecord([
    {
      side: "buy",
      duration: 900,
      final: "pass",
      adherence: "held",
      market: "lower",
      reported: false,
      reportedEarly: false,
      evidence: "unchecked",
      reason: "It's pumping.",
      pendingState: null,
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
      evidence: "unchecked",
      reason: "It's pumping.",
      pendingState: "ready",
      count: 1,
    },
  ]);
  expect(withReasons.ready).toBe(1);
  expect(withReasons.reasons).toEqual([
    {
      side: "buy",
      reason: "It's pumping.",
      total: 3,
      pass: 2,
      thinking: 0,
      proceed: 0,
      unanswered: 1,
    },
  ]);
});
