import { afterEach, describe, expect, it, vi } from "vitest";
import { replayReaction } from "@/lib/blind-replay";
import type { Asset, Candle } from "@/lib/tickets";
import {
  buildReplayFromCandles,
  issueReplayToken,
  verifyReplayToken,
} from "@/server/blind-replay";
import { parseMinuteCandles } from "@/server/chart-facts";
import { WRAPPED_SOL } from "@/server/market-facts";

const otherMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const pool = "11111111111111111111111111111111";
const asset: Asset = {
  mint: WRAPPED_SOL,
  pool,
  poolSide: "base",
  name: "Solana",
  symbol: "SOL",
  venue: "Raydium",
  poolCreatedAt: null,
};

function ohlcv(
  timestampSec: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 10,
) {
  return [timestampSec, open, high, low, close, volume];
}

function envelope(rows: number[][], target = WRAPPED_SOL) {
  return {
    data: { attributes: { ohlcv_list: rows } },
    meta: { base: { address: target } },
  };
}

function candle(startsAtMs: number, close: string): Candle {
  return { startsAtMs, high: close, low: close, close };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Blind Thaw live market replay", () => {
  it("parses valid 1-minute candles sorted ascending and rejects invalid inputs", () => {
    const parsed = parseMinuteCandles(
      envelope([
        ohlcv(180, 10, 12, 9, 11, 5),
        ohlcv(120, 10, 11, 9, 10, 0),
        ohlcv(60, 10, 11, 9, 10.5, 2),
        ohlcv(60, 10, 11, 9, 10.5, 2),
      ]),
      WRAPPED_SOL,
    );
    expect(parsed).toEqual([
      { startsAtMs: 60_000, high: "11", low: "9", close: "10.5" },
      { startsAtMs: 180_000, high: "12", low: "9", close: "11" },
    ]);

    for (const bad of [
      envelope([ohlcv(60, 10, 11, 9, 10)], otherMint),
      envelope([ohlcv(60, 10, 11, 9, 15)]),
      envelope([ohlcv(61, 10, 11, 9, 10)]),
      envelope([ohlcv(60, 10, 11, 9, 10), ohlcv(60, 10, 11, 9, 10.2)]),
    ]) {
      expect(parseMinuteCandles(bad, WRAPPED_SOL)).toBeNull();
    }
  });

  it("derives side strictly from prior move and computes exact Decimal changes", () => {
    const startsAtMs = Date.parse("2026-12-10T12:00:00Z");
    const deadlineMs = startsAtMs + 900_000;
    const fetchedAt = "2026-12-10T12:20:00Z";

    // Negative prior (-10%) but positive outcome (+25%) still frames as a sell urge.
    const sellUrge = buildReplayFromCandles({
      asset,
      duration: 900,
      startsAtMs,
      deadlineMs,
      fetchedAt,
      next: 1,
      candles: [
        candle(startsAtMs - 30 * 60_000, "100"),
        candle(startsAtMs - 60_000, "90"),
        candle(startsAtMs, "95"),
        candle(deadlineMs - 60_000, "112.5"),
      ],
    });
    expect(sellUrge?.start.side).toBe("sell");
    expect(sellUrge?.start.prompt).toBe("Sliding into the window.");
    expect(sellUrge?.start.priorChange).toBe("-10");
    expect(sellUrge?.start.priorMinutes).toBe(29);
    expect(sellUrge?.start.priorCandles).toHaveLength(2);
    expect(
      sellUrge?.start.priorCandles.every(
        (item) => item.startsAtMs + 60_000 <= startsAtMs,
      ),
    ).toBe(true);
    expect(sellUrge?.reveal.timing).toBe("on_time");
    expect(sellUrge?.reveal.change).toBe("25");
    expect(sellUrge?.reveal.chart.status).toBe("ready");
    if (sellUrge?.reveal.chart.status === "ready") {
      expect(sellUrge.reveal.chart.series.candles).toHaveLength(2);
    }

    // Concealed start object must never leak outcome fields.
    const serialized = JSON.stringify(sellUrge?.start);
    expect(serialized).not.toContain("112.5");
    expect(serialized).not.toContain('"change"');
    expect(serialized).not.toContain("expiryPrice");

    // Positive prior (+5%) with negative outcome (-10%) frames as a buy urge.
    const buyUrge = buildReplayFromCandles({
      asset,
      duration: 3600,
      startsAtMs,
      deadlineMs: startsAtMs + 3_600_000,
      fetchedAt,
      next: 2,
      candles: [
        candle(startsAtMs - 20 * 60_000, "100"),
        candle(startsAtMs - 60_000, "105"),
        candle(startsAtMs + 3_600_000 - 60_000, "94.5"),
      ],
    });
    expect(buyUrge?.start.side).toBe("buy");
    expect(buyUrge?.start.prompt).toBe("Moving up into the window.");
    expect(buyUrge?.reveal.change).toBe("-10");
  });

  it("handles missing expiry or anchor candles honestly", () => {
    const startsAtMs = Date.parse("2026-12-10T12:00:00Z");
    const deadlineMs = startsAtMs + 900_000;
    const fetchedAt = "2026-12-10T12:20:00Z";

    // Expiry candle more than 5 minutes before deadline -> timing missing, change null.
    const gapped = buildReplayFromCandles({
      asset,
      duration: 900,
      startsAtMs,
      deadlineMs,
      fetchedAt,
      next: 1,
      candles: [
        candle(startsAtMs - 5 * 60_000, "100"),
        candle(startsAtMs - 60_000, "100"),
        candle(startsAtMs + 60_000, "108"),
      ],
    });
    expect(gapped?.start.side).toBe("buy");
    expect(gapped?.start.prompt).toBe("Quiet heading into the window.");
    expect(gapped?.reveal.timing).toBe("missing");
    expect(gapped?.reveal.change).toBeNull();
    expect(gapped?.reveal.expiryPrice).toBeNull();

    // Missing anchor within 10 minutes of startsAt -> null.
    const noAnchor = buildReplayFromCandles({
      asset,
      duration: 900,
      startsAtMs,
      deadlineMs,
      fetchedAt,
      next: 1,
      candles: [
        candle(startsAtMs - 15 * 60_000, "100"),
        candle(deadlineMs - 60_000, "102"),
      ],
    });
    expect(noAnchor).toBeNull();
  });

  it("signs, verifies, and rejects tampered or expired replay tokens", () => {
    vi.stubEnv("RATE_LIMIT_HASH_SECRET", "a".repeat(64));
    const issuedAt = Date.parse("2026-12-10T12:00:00Z");
    const payload = {
      asset,
      side: "buy" as const,
      duration: 900 as const,
      startsAt: "2026-12-10T11:30:00.000Z",
      deadline: "2026-12-10T11:45:00.000Z",
      startPrice: "1.23e-6",
      startCandleAt: "2026-12-10T11:30:00.000Z",
    };

    const token = issueReplayToken(payload, issuedAt);
    expect(verifyReplayToken(token, issuedAt + 60_000)).toEqual(payload);

    const [body, sig] = token.split(".");
    const tamperedSig = `${body}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    const tamperedBody = `${body.slice(0, -1)}${body.endsWith("A") ? "B" : "A"}.${sig}`;

    for (const bad of ["invalid", tamperedSig, tamperedBody]) {
      expect(() => verifyReplayToken(bad, issuedAt + 1000)).toThrowError(
        expect.objectContaining({ code: "REPLAY_EXPIRED" }),
      );
    }

    expect(() => verifyReplayToken(token, issuedAt + 30 * 60_000)).toThrowError(
      expect.objectContaining({ code: "REPLAY_EXPIRED" }),
    );
  });

  it("produces factual, non-preachy captions", () => {
    expect(replayReaction(null)).toBeNull();
    expect(replayReaction("5")).toBe("Yeah, it mooned.");
    expect(replayReaction("-6.5")).toBe("Oof.");
    expect(replayReaction("0.1")).toBe("All that fuss for this.");
    expect(replayReaction("1.2")).toBe("Edged higher.");
    expect(replayReaction("-1.2")).toBe("Drifted lower.");
  });
});
