import { describe, expect, it } from "vitest";
import { countdownSeconds, type PoolSide } from "@/lib/tickets";
import {
  expiryFacts,
  normalizePool,
  parsePools,
  priceChange,
  selectAssets,
  usableStart,
  WRAPPED_SOL,
  type FetchFacts,
} from "@/server/market-facts";

const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const otherMint = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const pool = "11111111111111111111111111111111";
const otherPool = "ComputeBudget111111111111111111111111111111";
const deadline = Date.parse("2026-12-09T00:05:00Z");
const fetch: FetchFacts = {
  fetchedAt: new Date(deadline).toISOString(),
  requestedAt: new Date(deadline).toISOString(),
  cacheAgeSeconds: null,
  cacheControl: "s-maxage=10",
};

function poolRow({
  address = pool,
  target = mint,
  reserved = "900",
  buys = 3,
  network = "solana",
  timestamp,
}: {
  address?: string;
  target?: string;
  reserved?: string;
  buys?: number;
  network?: string;
  timestamp?: string;
} = {}) {
  return {
    id: `${network}_${address}`,
    type: "pool",
    attributes: {
      address,
      base_token_price_usd: "180",
      quote_token_price_usd: "0.990001",
      reserve_in_usd: reserved,
      volume_usd: { h1: "0", h24: "100" },
      transactions: { h1: { buys, sells: 0 } },
      last_updated_at: timestamp,
    },
    relationships: {
      base_token: { data: { id: `solana_${WRAPPED_SOL}` } },
      quote_token: { data: { id: `solana_${target}` } },
    },
  };
}

function token(address: string, name: string, symbol: string) {
  return {
    id: `solana_${address}`,
    type: "token",
    attributes: { address, name, symbol },
  };
}

function observation(side: PoolSide = "quote", timestamp?: string) {
  const row = parsePools([poolRow({ timestamp })])[0];
  const value = normalizePool(
    row,
    { pool, mint: side === "quote" ? mint : WRAPPED_SOL, poolSide: side },
    fetch,
  );
  if (!value) throw new Error("Fixture did not match");
  return value;
}

describe("pinned market selection", () => {
  const included = [
    token(mint, "USD Coin", "USDC"),
    token(otherMint, "Other USD Coin", "USDC"),
    token(WRAPPED_SOL, "Wrapped SOL", "WSOL"),
  ];

  it("distinguishes exact case-sensitive mints and ignores other networks", () => {
    const data = [
      poolRow(),
      poolRow({ address: otherPool, target: otherMint }),
      poolRow({ network: "ethereum" }),
    ];
    const page = { data, included, fetch };
    expect(parsePools(data)).toHaveLength(2);
    expect(selectAssets("USDC", [page]).map((asset) => asset.mint)).toEqual([
      mint,
      otherMint,
    ]);
    expect(selectAssets(mint, [page]).map((asset) => asset.mint)).toEqual([
      mint,
    ]);
    expect(selectAssets("Solana", [page])[0]).toMatchObject({
      mint: WRAPPED_SOL,
      name: "Solana",
      symbol: "SOL",
      poolSide: "base",
    });
  });

  it("prefers activity, then exact reserve, then a stable address tie-break", () => {
    const inactive = poolRow({
      address: otherPool,
      reserved: "500000",
      buys: 0,
    });
    const active = poolRow({ reserved: "20.000000000000000001" });
    expect(
      selectAssets(mint, [{ data: [inactive, active], included, fetch }])[0]
        .pool,
    ).toBe(pool);
    const lower = poolRow({
      address: otherPool,
      reserved: "20.000000000000000000",
    });
    expect(
      selectAssets(mint, [{ data: [lower, active], included, fetch }])[0].pool,
    ).toBe(pool);
    const tie = poolRow({
      address: otherPool,
      reserved: "20.000000000000000001",
    });
    expect(
      selectAssets(mint, [{ data: [tie, active], included, fetch }])[0].pool,
    ).toBe(pool);
  });

  it("uses the correct USD side and refuses a different pinned scope", () => {
    expect(observation().price).toBe("0.990001");
    expect(observation("base").price).toBe("180");
    const row = parsePools([poolRow()])[0];
    expect(
      normalizePool(row, { mint, pool, poolSide: "base" }, fetch),
    ).toBeNull();
    expect(
      normalizePool(row, { mint, pool: otherPool, poolSide: "quote" }, fetch),
    ).toBeNull();
  });
});

describe("snapshot and timer boundaries", () => {
  it("rejects a stale provider quote and uses the 15-second commit-age ceiling", () => {
    const snapshot = observation();
    expect(snapshot.freshness).toBe("unknown");
    expect(usableStart(snapshot, deadline + 15_000)).toBe(true);
    expect(usableStart(snapshot, deadline + 15_001)).toBe(false);
    const stale = observation(
      "quote",
      new Date(deadline - 60_001).toISOString(),
    );
    expect(stale.freshness).toBe("stale");
    expect(usableStart(stale, deadline)).toBe(false);
  });

  it("classifies actual timing independently of freshness", () => {
    const start = observation();
    const late = {
      ...start,
      fetchedAt: new Date(deadline + 60_001).toISOString(),
      price: "1",
    };
    expect(expiryFacts(start, late, deadline).timing).toBe("late");
    expect(
      expiryFacts(
        start,
        { ...late, fetchedAt: new Date(deadline + 60_000).toISOString() },
        deadline,
      ).timing,
    ).toBe("on_time");
    expect(
      expiryFacts(start, { ...late, freshness: "stale" }, deadline),
    ).toMatchObject({ timing: "late", change: null });
    expect(
      expiryFacts(start, { ...late, price: null }, deadline),
    ).toMatchObject({ timing: "missing", change: null });
    expect(
      expiryFacts(
        start,
        { ...late, fetchedAt: new Date(deadline - 1).toISOString() },
        deadline,
      ).change,
    ).toBeNull();
    expect(countdownSeconds(fetch.fetchedAt, deadline - 1)).toBe(1);
    expect(countdownSeconds(fetch.fetchedAt, deadline + 100_000)).toBe(0);
  });

  it("preserves nonzero moves below floating point and display precision", () => {
    expect(priceChange("1.000", "1")).toBe("0");
    expect(priceChange("1", "1.00000000000000000000000001")).toBe(
      "0.000000000000000000000001",
    );
    expect(priceChange("100", "90")).toBe("-10");
  });
});
