import Decimal from "decimal.js";
import { z } from "zod";
import type { Candle, CandleSeries, Duration, Scope } from "@/lib/tickets";
import { address } from "./market-facts";

const positive = z.number().positive();
const candle = z.tuple([
  z.number().int().nonnegative(),
  positive,
  positive,
  positive,
  positive,
  z.number().nonnegative(),
]);
const candleEnvelope = z.object({
  data: z.object({
    attributes: z.object({ ohlcv_list: z.array(candle).max(100) }),
  }),
  // CoinGecko returns the selected asset as meta.base even when token=quote.
  meta: z.object({ base: z.object({ address }) }),
});

export type ChartWindow = Scope & {
  duration: Duration;
  startsAt: string;
  deadline: string;
};

export function chartQuery(window: ChartWindow) {
  const intervalMinutes = window.duration === 86400 ? 15 : 1;
  return {
    intervalMinutes,
    params: new URLSearchParams({
      currency: "usd",
      token: window.poolSide,
      aggregate: String(intervalMinutes),
      before_timestamp: String(Math.ceil(Date.parse(window.deadline) / 1000)),
      include_empty_intervals: "false",
      limit: String(Math.ceil(window.duration / (intervalMinutes * 60)) + 2),
    }),
  } as const;
}

function collectCandles(
  payload: unknown,
  mint: string,
  intervalMs: number,
  acceptStart?: (startsAtMs: number) => boolean,
): Candle[] | null {
  const parsed = candleEnvelope.safeParse(payload);
  if (!parsed.success || parsed.data.meta.base.address !== mint) return null;
  const rows = new Map<number, { candle: Candle; signature: string }>();
  for (const [timestamp, open, high, low, close, volume] of parsed.data.data
    .attributes.ohlcv_list) {
    const startsAtMs = timestamp * 1000;
    if (acceptStart && !acceptStart(startsAtMs)) continue;
    if (
      startsAtMs % intervalMs !== 0 ||
      high < Math.max(open, close, low) ||
      low > Math.min(open, close)
    )
      return null;
    if (volume === 0) continue;
    const signature = JSON.stringify([open, high, low, close, volume]);
    const duplicate = rows.get(startsAtMs);
    if (duplicate && duplicate.signature !== signature) return null;
    rows.set(startsAtMs, {
      signature,
      candle: {
        startsAtMs,
        high: String(high),
        low: String(low),
        close: String(close),
      },
    });
  }
  return [...rows.values()]
    .map((row) => row.candle)
    .sort((a, b) => a.startsAtMs - b.startsAtMs);
}

/** Parses and validates raw 1-minute CoinGecko OHLCV candles for a token mint. */
export function parseMinuteCandles(
  payload: unknown,
  mint: string,
): Candle[] | null {
  return collectCandles(payload, mint, 60_000);
}

export function normalizeChart(
  payload: unknown,
  window: ChartWindow,
  fetchedAt: string,
): CandleSeries | null {
  const { intervalMinutes } = chartQuery(window);
  const interval = intervalMinutes * 60_000;
  const start = Date.parse(window.startsAt);
  const end = Date.parse(window.deadline);
  const first = Math.ceil(start / interval) * interval;
  const expected = Math.max(0, Math.floor((end - first) / interval));
  const candles = collectCandles(
    payload,
    window.mint,
    interval,
    (startsAtMs) => startsAtMs >= first && startsAtMs + interval <= end,
  );
  if (!candles) return null;
  return {
    intervalMinutes,
    expected,
    fetchedAt,
    candles,
    extrema: candleExtrema(candles),
  };
}

export function candleExtrema(candles: Candle[]) {
  const first = candles[0];
  if (!first) return null;
  return candles.slice(1).reduce(
    (extrema, candle) => ({
      high: new Decimal(candle.high).gt(extrema.high.high)
        ? candle
        : extrema.high,
      low: new Decimal(candle.low).lt(extrema.low.low) ? candle : extrema.low,
    }),
    { high: first, low: first },
  );
}
