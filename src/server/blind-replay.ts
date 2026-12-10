import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import Decimal from "decimal.js";
import { z } from "zod";
import type { ReplayReveal, ReplayStart } from "@/lib/blind-replay";
import type { Asset, Candle, CandleSeries, Side } from "@/lib/tickets";
import { candleExtrema } from "./chart-facts";
import { MarketError, sampleReplayCandles, searchAssets } from "./coingecko";
import { rateLimitSecret } from "./config";
import { RequestError } from "./errors";
import { address, priceChange, WRAPPED_SOL } from "./market-facts";

const REPLAY_MINTS = [
  WRAPPED_SOL, // SOL
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", // BONK
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", // JUP
  "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", // WIF
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", // RAY
  "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", // JTO
] as const;

const REPLAY_SLOTS: readonly {
  mint: (typeof REPLAY_MINTS)[number];
  duration: 900 | 3600;
  endOffsetMinutes: number;
}[] = [
  { mint: REPLAY_MINTS[0], duration: 900, endOffsetMinutes: 15 },
  { mint: REPLAY_MINTS[1], duration: 3600, endOffsetMinutes: 30 },
  { mint: REPLAY_MINTS[2], duration: 900, endOffsetMinutes: 45 },
  { mint: REPLAY_MINTS[3], duration: 3600, endOffsetMinutes: 60 },
  { mint: REPLAY_MINTS[4], duration: 900, endOffsetMinutes: 75 },
  { mint: REPLAY_MINTS[5], duration: 3600, endOffsetMinutes: 90 },
  { mint: REPLAY_MINTS[0], duration: 3600, endOffsetMinutes: 105 },
  { mint: REPLAY_MINTS[1], duration: 900, endOffsetMinutes: 120 },
  { mint: REPLAY_MINTS[2], duration: 3600, endOffsetMinutes: 135 },
  { mint: REPLAY_MINTS[3], duration: 900, endOffsetMinutes: 30 },
  { mint: REPLAY_MINTS[4], duration: 3600, endOffsetMinutes: 45 },
  { mint: REPLAY_MINTS[5], duration: 900, endOffsetMinutes: 60 },
];

const REPLAY_CACHE_TTL_MS = 5 * 60_000;
const REPLAY_CACHE_MAX = 12;
const REPLAY_TOKEN_TTL_MS = 30 * 60_000;

type CacheEntry = {
  asset: Asset;
  candles: Candle[];
  fetchedAt: string;
  expiresAt: number;
};

const replayCache = new Map<string, CacheEntry>();

function readReplayCache(key: string, nowMs: number) {
  const entry = replayCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    replayCache.delete(key);
    return null;
  }
  return entry;
}

function writeReplayCache(key: string, entry: CacheEntry, nowMs: number) {
  for (const [cachedKey, cached] of replayCache) {
    if (cached.expiresAt <= nowMs) replayCache.delete(cachedKey);
  }
  if (!replayCache.has(key) && replayCache.size >= REPLAY_CACHE_MAX) {
    const oldest = replayCache.keys().next().value;
    if (oldest !== undefined) replayCache.delete(oldest);
  }
  replayCache.set(key, entry);
}

const priceString = z
  .string()
  .max(160)
  .regex(/^\d+(?:\.\d+)?(?:[eE][+-]?\d{1,2})?$/)
  .refine((value) => new Decimal(value).gt(0));

const replayTokenPayload = z.object({
  asset: z.object({
    mint: address,
    pool: address,
    poolSide: z.enum(["base", "quote"]),
    name: z.string().trim().min(1).max(120),
    symbol: z.string().trim().min(1).max(32),
    venue: z.string().max(80).nullable(),
    poolCreatedAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  side: z.enum(["buy", "sell"]),
  duration: z.union([z.literal(900), z.literal(3600)]),
  startsAt: z.iso.datetime({ offset: true }),
  deadline: z.iso.datetime({ offset: true }),
  startPrice: priceString,
  startCandleAt: z.iso.datetime({ offset: true }),
  expires: z.number().int().positive(),
});

export type ReplayTokenData = {
  asset: Asset;
  side: Side;
  duration: 900 | 3600;
  startsAt: string;
  deadline: string;
  startPrice: string;
  startCandleAt: string;
};

function signReplay(body: string) {
  return createHmac("sha256", rateLimitSecret())
    .update(`blind-replay:${body}`)
    .digest();
}

export function issueReplayToken(
  payload: ReplayTokenData,
  nowMs = Date.now(),
): string {
  const body = Buffer.from(
    JSON.stringify(
      replayTokenPayload.parse({
        ...payload,
        expires: nowMs + REPLAY_TOKEN_TTL_MS,
      }),
    ),
  ).toString("base64url");
  return `${body}.${signReplay(body).toString("base64url")}`;
}

export function verifyReplayToken(
  token: string,
  nowMs = Date.now(),
): ReplayTokenData {
  const [body, signed, extra] = token.split(".");
  const rejected = new RequestError(
    409,
    "REPLAY_EXPIRED",
    "This replay expired. Load a fresh moment.",
  );
  if (
    !body ||
    !signed ||
    extra !== undefined ||
    !/^[A-Za-z0-9_-]{43}$/.test(signed)
  ) {
    throw rejected;
  }
  if (!timingSafeEqual(signReplay(body), Buffer.from(signed, "base64url"))) {
    throw rejected;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw rejected;
  }
  const parsed = replayTokenPayload.safeParse(raw);
  if (!parsed.success || nowMs >= parsed.data.expires) throw rejected;
  const { expires: _expires, ...data } = parsed.data;
  void _expires;
  return data;
}

function buildRevealFromCandles(params: {
  startPrice: string;
  startsAtMs: number;
  deadlineMs: number;
  duration: 900 | 3600;
  candles: Candle[];
  fetchedAt: string;
}): Omit<ReplayReveal, "serverNow"> {
  const { startPrice, startsAtMs, deadlineMs, duration, candles, fetchedAt } =
    params;
  const cooldownCandles = candles.filter(
    (candle) =>
      candle.startsAtMs >= startsAtMs &&
      candle.startsAtMs + 60_000 <= deadlineMs,
  );
  const series: CandleSeries = {
    intervalMinutes: 1,
    expected: duration / 60,
    fetchedAt,
    candles: cooldownCandles,
    extrema: candleExtrema(cooldownCandles),
  };
  const expiryCandle = cooldownCandles.at(-1);
  if (
    expiryCandle &&
    deadlineMs - (expiryCandle.startsAtMs + 60_000) <= 5 * 60_000
  ) {
    const expiryPrice = expiryCandle.close;
    return {
      timing: "on_time",
      expiryPrice,
      expiryCandleAt: new Date(expiryCandle.startsAtMs + 60_000).toISOString(),
      change: priceChange(startPrice, expiryPrice),
      chart: { status: "ready", series },
      fetchedAt,
    };
  }
  return {
    timing: "missing",
    expiryPrice: null,
    expiryCandleAt: null,
    change: null,
    chart: { status: "ready", series },
    fetchedAt,
  };
}

/** Assembles a concealed replay start and its matching reveal from 1-minute OHLCV candles. */
export function buildReplayFromCandles(params: {
  asset: Asset;
  duration: 900 | 3600;
  startsAtMs: number;
  deadlineMs: number;
  candles: Candle[];
  fetchedAt: string;
  next: number;
}): {
  start: Omit<ReplayStart, "token">;
  reveal: Omit<ReplayReveal, "serverNow">;
} | null {
  const { asset, duration, startsAtMs, deadlineMs, candles, fetchedAt, next } =
    params;
  const lookbackMs = duration === 900 ? 60 * 60_000 : 30 * 60_000;
  const context = candles.filter(
    (candle) =>
      candle.startsAtMs >= startsAtMs - lookbackMs &&
      candle.startsAtMs + 60_000 <= startsAtMs,
  );
  const anchor = context.at(-1);
  if (!anchor || startsAtMs - (anchor.startsAtMs + 60_000) > 10 * 60_000) {
    return null;
  }
  const startPrice = anchor.close;
  const startCandleAt = new Date(anchor.startsAtMs + 60_000).toISOString();
  const prior = context[0];
  const hasPrior = prior !== undefined && prior.startsAtMs < anchor.startsAtMs;
  const priorChange = hasPrior ? priceChange(prior.close, anchor.close) : null;
  const priorMinutes = hasPrior
    ? Math.round((anchor.startsAtMs - prior.startsAtMs) / 60_000)
    : null;
  // Derive side strictly from the prior move so outcomes are never cherry-picked.
  const delta = priorChange !== null ? new Decimal(priorChange) : null;
  const side: Side = delta?.lt("-0.25") ? "sell" : "buy";
  const prompt = delta?.lt("-0.25")
    ? "Sliding into the window."
    : delta?.gt("0.25")
      ? "Moving up into the window."
      : "Quiet heading into the window.";

  const startsAt = new Date(startsAtMs).toISOString();
  const deadline = new Date(deadlineMs).toISOString();
  return {
    start: {
      asset,
      side,
      duration,
      startsAt,
      deadline,
      startPrice,
      startCandleAt,
      priorChange,
      priorMinutes,
      priorCandles: context,
      prompt,
      next,
    },
    reveal: buildRevealFromCandles({
      startPrice,
      startsAtMs,
      deadlineMs,
      duration,
      candles,
      fetchedAt,
    }),
  };
}

export async function nextBlindReplay(
  position: number,
  nowMs = Date.now(),
): Promise<ReplayStart | null> {
  const count = REPLAY_SLOTS.length;
  const startIndex = Number.isFinite(position)
    ? ((Math.trunc(position) % count) + count) % count
    : 0;
  const anchorBoundary = Math.floor(nowMs / 900_000) * 900_000;

  for (let offset = 0; offset < 3; offset++) {
    const index = (startIndex + offset) % count;
    const slot = REPLAY_SLOTS[index];
    const deadlineMs = anchorBoundary - slot.endOffsetMinutes * 60_000;
    const startsAtMs = deadlineMs - slot.duration * 1000;
    const cacheKey = `${slot.mint}:${slot.duration}:${deadlineMs}`;

    let entry = readReplayCache(cacheKey, nowMs);
    if (!entry) {
      try {
        const assets = await searchAssets(slot.mint);
        const found = assets.find((item) => item.mint === slot.mint);
        if (!found) continue;
        const asset: Asset = {
          mint: found.mint,
          pool: found.pool,
          poolSide: found.poolSide,
          name: found.name,
          symbol: found.symbol,
          venue: found.venue,
          poolCreatedAt: found.poolCreatedAt,
        };
        const limit = slot.duration === 900 ? 80 : 95;
        const { candles, fetchedAt } = await sampleReplayCandles(
          asset,
          Math.ceil(deadlineMs / 1000),
          limit,
        );
        entry = {
          asset,
          candles,
          fetchedAt,
          expiresAt: nowMs + REPLAY_CACHE_TTL_MS,
        };
        writeReplayCache(cacheKey, entry, nowMs);
      } catch (error) {
        if (error instanceof MarketError) {
          if (error.code === "budget" || error.code === "unauthorized") {
            return null;
          }
          continue;
        }
        throw error;
      }
    }

    const built = buildReplayFromCandles({
      asset: entry.asset,
      duration: slot.duration,
      startsAtMs,
      deadlineMs,
      candles: entry.candles,
      fetchedAt: entry.fetchedAt,
      next: (index + 1) % count,
    });
    if (!built) continue;

    const token = issueReplayToken(
      {
        asset: built.start.asset,
        side: built.start.side,
        duration: built.start.duration,
        startsAt: built.start.startsAt,
        deadline: built.start.deadline,
        startPrice: built.start.startPrice,
        startCandleAt: built.start.startCandleAt,
      },
      nowMs,
    );
    return { token, ...built.start };
  }
  return null;
}

export async function revealBlindReplay(token: string): Promise<ReplayReveal> {
  const nowMs = Date.now();
  const payload = verifyReplayToken(token, nowMs);
  const startsAtMs = Date.parse(payload.startsAt);
  const deadlineMs = Date.parse(payload.deadline);
  const cacheKey = `${payload.asset.mint}:${payload.duration}:${deadlineMs}`;
  const cached = readReplayCache(cacheKey, nowMs);

  const { candles, fetchedAt } = cached
    ? { candles: cached.candles, fetchedAt: cached.fetchedAt }
    : await sampleReplayCandles(
        payload.asset,
        Math.ceil(deadlineMs / 1000),
        payload.duration === 900 ? 20 : 65,
      );

  return {
    serverNow: new Date().toISOString(),
    ...buildRevealFromCandles({
      startPrice: payload.startPrice,
      startsAtMs,
      deadlineMs,
      duration: payload.duration,
      candles,
      fetchedAt,
    }),
  };
}
