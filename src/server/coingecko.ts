import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "./db";
import {
  chartQuery,
  normalizeChart,
  parseMinuteCandles,
  type ChartWindow,
} from "./chart-facts";
import { marketKey } from "./config";
import {
  type FetchFacts,
  parsePools,
  poolEnvelope,
  selectAssets,
  WRAPPED_SOL,
} from "./market-facts";
import type { Scope } from "@/lib/tickets";
import { marketCache, providerBackoff } from "./schema";
import { takeRate } from "./rate-limit";

export class MarketError extends Error {
  constructor(
    readonly code:
      "budget" | "timeout" | "upstream" | "unauthorized" | "contract",
    readonly retryAfterMs: number | null = null,
  ) {
    super(code);
  }
  get retryable() {
    return (
      this.code === "budget" ||
      this.code === "timeout" ||
      this.code === "upstream"
    );
  }
}

export function retryAfter(header: string | null) {
  if (!header) return null;
  const delay = /^\d{1,9}$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : null;
}

const provider = "coingecko";

async function requireProviderReady() {
  const [pause] = await db()
    .select({
      remainingMs:
        sql<number>`ceil(extract(epoch from (${providerBackoff.resumeAt} - statement_timestamp())) * 1000)::bigint`.mapWith(
          Number,
        ),
    })
    .from(providerBackoff)
    .where(
      and(
        eq(providerBackoff.provider, provider),
        gt(providerBackoff.resumeAt, sql`statement_timestamp()`),
      ),
    );
  if (pause) throw new MarketError("budget", pause.remainingMs);
}

async function pauseProvider(delayMs: number) {
  const resumeAt = sql`statement_timestamp() + ${delayMs}::double precision * interval '1 millisecond'`;
  await db()
    .insert(providerBackoff)
    .values({ provider, resumeAt })
    .onConflictDoUpdate({
      target: providerBackoff.provider,
      set: {
        resumeAt: sql`greatest(${providerBackoff.resumeAt}, excluded.resume_at)`,
      },
    });
}

async function marketFetch(
  kind: "search" | "snapshot" | "chart" | "wallet" | "replay",
  url: URL,
  scheduled = false,
) {
  await requireProviderReady();
  // Limit charts within the scheduled budget so they leave capacity for expiry sampling.
  if (kind === "chart" && !(await takeRate("coingecko", "chart", 12)))
    throw new MarketError("budget", 60_000);
  if (kind === "wallet" && !(await takeRate("coingecko", "wallet", 12)))
    throw new MarketError("budget", 60_000);
  if (kind === "replay" && !(await takeRate("coingecko", "replay", 15)))
    throw new MarketError("budget", 60_000);
  const budget =
    scheduled || kind === "chart" || kind === "wallet"
      ? "expiry"
      : "interactive";
  if (!(await takeRate("coingecko", budget, 60)))
    throw new MarketError("budget", 60_000);
  let key: string;
  try {
    key = marketKey();
  } catch {
    throw new MarketError("unauthorized");
  }
  const requestedAt = new Date().toISOString();
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(
        kind === "search" || kind === "wallet" || kind === "replay"
          ? 8000
          : 5000,
      ),
      headers: { "x-cg-pro-api-key": key, Accept: "application/json" },
    });
    console.info(
      JSON.stringify({
        event: "coin_gecko_request",
        endpoint: kind,
        status: response.status,
        latencyMs: Date.now() - Date.parse(requestedAt),
      }),
    );
    if (response.status >= 500)
      throw new MarketError(
        "upstream",
        retryAfter(response.headers.get("retry-after")),
      );
    if ([401, 403].includes(response.status))
      throw new MarketError("unauthorized");
    if (response.status !== 429) {
      if (!response.ok) throw new MarketError("contract");
      payload = await response.json();
    }
  } catch (error) {
    if (error instanceof MarketError) throw error;
    if (error instanceof SyntaxError) throw new MarketError("contract");
    console.info(
      JSON.stringify({
        event: "coin_gecko_request",
        endpoint: kind,
        status: "network_error",
        latencyMs: Date.now() - Date.parse(requestedAt),
      }),
    );
    throw new MarketError("timeout");
  }
  if (response.status === 429) {
    const delayMs = retryAfter(response.headers.get("retry-after")) ?? 60_000;
    await pauseProvider(delayMs);
    throw new MarketError("budget", delayMs);
  }
  const age = response.headers.get("age");
  const rawAge = age && /^\d{1,9}$/.test(age) ? Number(age) : null;
  const fetchFacts: FetchFacts = {
    requestedAt,
    fetchedAt: new Date().toISOString(),
    cacheControl: response.headers.get("cache-control")?.slice(0, 160) ?? null,
    cacheAgeSeconds: rawAge,
  };
  return { payload, fetchFacts };
}

const marketOrigin = "https://pro-api.coingecko.com";
async function fetchPools(
  kind: "search" | "snapshot",
  reference: string,
  scheduled = false,
  page = 1,
) {
  const url = new URL(
    kind === "search"
      ? "/api/v3/onchain/search/pools"
      : `/api/v3/onchain/networks/solana/pools/multi/${reference}`,
    marketOrigin,
  );
  if (kind === "search") {
    url.search = new URLSearchParams({
      network: "solana",
      query: reference,
      include: "base_token,quote_token,dex",
      page: String(page),
    }).toString();
  }
  const { payload, fetchFacts } = await marketFetch(kind, url, scheduled);
  const parsed = poolEnvelope.safeParse(payload);
  if (!parsed.success) throw new MarketError("contract");
  if (
    parsed.data.data.length > 0 &&
    parsePools(parsed.data.data).length === 0
  ) {
    throw new MarketError("contract");
  }
  return { ...parsed.data, fetch: fetchFacts };
}

export async function searchAssets(query: string) {
  const key = query;
  const [cached] = await db()
    .select({ assets: marketCache.assets })
    .from(marketCache)
    .where(
      and(
        eq(marketCache.key, key),
        gt(marketCache.expiresAt, sql`clock_timestamp()`),
      ),
    );
  if (cached) return cached.assets;

  const term = query.toLowerCase();
  const reference = [
    "solana",
    "wsol",
    "wrapped sol",
    "wrapped solana",
  ].includes(term)
    ? WRAPPED_SOL
    : query;
  const first = await fetchPools("search", reference);
  const pages = [first];
  if (first.data.length >= 20) {
    try {
      pages.push(await fetchPools("search", reference, false, 2));
    } catch (error) {
      if (!(error instanceof MarketError) || !error.retryable) throw error;
    }
  }
  const assets = selectAssets(query, pages);
  await db()
    .insert(marketCache)
    .values({
      key,
      assets,
      expiresAt: sql`clock_timestamp() + interval '60 seconds'`,
    })
    .onConflictDoUpdate({
      target: marketCache.key,
      set: {
        assets,
        expiresAt: sql`clock_timestamp() + interval '60 seconds'`,
      },
    });
  return assets;
}

export async function samplePools(addresses: string[], scheduled: boolean) {
  const response = await fetchPools(
    "snapshot",
    [...new Set(addresses)].join(","),
    scheduled,
  );
  const pools = parsePools(response.data);
  return {
    pools: new Map<string, (typeof pools)[number]>(
      pools.map((pool) => [pool.attributes.address, pool]),
    ),
    fetch: response.fetch,
  };
}

export async function sampleChart(window: ChartWindow) {
  const url = new URL(
    `/api/v3/onchain/networks/solana/pools/${window.pool}/ohlcv/minute`,
    marketOrigin,
  );
  url.search = chartQuery(window).params.toString();
  const { payload, fetchFacts } = await marketFetch("chart", url);
  const series = normalizeChart(payload, window, fetchFacts.fetchedAt);
  if (!series) throw new MarketError("contract");
  return series;
}

export async function sampleWalletPage(
  address: string,
  params: URLSearchParams,
) {
  const url = new URL(
    `/api/v3/onchain/networks/solana/wallets/${address}/trades`,
    marketOrigin,
  );
  url.search = params.toString();
  return marketFetch("wallet", url);
}

/** Fetches recent 1-minute OHLCV candles for Blind Thaw live replays using the interactive lane. */
export async function sampleReplayCandles(
  scope: Scope,
  beforeSeconds: number,
  limit: number,
) {
  const url = new URL(
    `/api/v3/onchain/networks/solana/pools/${scope.pool}/ohlcv/minute`,
    marketOrigin,
  );
  url.search = new URLSearchParams({
    currency: "usd",
    token: scope.poolSide,
    aggregate: "1",
    before_timestamp: String(beforeSeconds),
    include_empty_intervals: "false",
    limit: String(limit),
  }).toString();
  const { payload, fetchFacts } = await marketFetch("replay", url);
  const candles = parseMinuteCandles(payload, scope.mint);
  if (!candles) throw new MarketError("contract");
  return { candles, fetchedAt: fetchFacts.fetchedAt };
}
