import { isAddress } from "@solana/kit";
import Decimal from "decimal.js";
import { z } from "zod";
import type {
  Activity,
  MarketAttempt,
  PoolSide,
  Scope,
  SearchAsset,
  Timing,
} from "@/lib/tickets";

export const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
export const address = z.string().refine(isAddress);
const amount = z
  .string()
  .max(160)
  .regex(/^\d+(?:\.\d+)?(?:[eE][+-]?\d{1,2})?$/)
  .refine(
    (value) => new Decimal(value).e >= -100 && new Decimal(value).e <= 100,
  )
  .transform((value) => new Decimal(value).toFixed());
const percentAmount = z
  .string()
  .max(32)
  .regex(/^-?\d+(?:\.\d+)?$/);
const date = z.iso.datetime({ offset: true });
const relation = z.object({ data: z.object({ id: z.string().max(90) }) });
const activityCount = z.number().int().nonnegative();
const tokenId = z
  .string()
  .transform((value) => (value.startsWith("solana_") ? value.slice(7) : ""))
  .pipe(address);

const poolSchema = z
  .object({
    type: z.literal("pool"),
    id: z.string(),
    attributes: z.object({
      address,
      base_token_price_usd: amount.nullish().catch(null),
      quote_token_price_usd: amount.nullish().catch(null),
      reserve_in_usd: amount.nullish().catch(null),
      pool_created_at: date.nullish().catch(null),
      last_updated_at: date.nullish(),
      price_change_percentage: z
        .object({
          h1: percentAmount.optional().catch(undefined),
          h24: percentAmount.optional().catch(undefined),
        })
        .nullish()
        .catch(null),
      transactions: z
        .object({ h1: z.object({ buys: activityCount, sells: activityCount }) })
        .nullish()
        .catch(null),
      volume_usd: z
        .object({ h1: amount.nullish(), h24: amount.nullish() })
        .nullish()
        .catch(null),
    }),
    relationships: z.object({
      base_token: relation,
      quote_token: relation,
      dex: relation.optional(),
    }),
  })
  .refine((pool) => pool.id === `solana_${pool.attributes.address}`);

const tokenSchema = z.object({
  type: z.literal("token"),
  id: z.string(),
  attributes: z.object({
    address,
    name: z.string().trim().min(1).max(120),
    symbol: z.string().trim().min(1).max(32),
  }),
});
const dexSchema = z.object({
  type: z.literal("dex"),
  id: z.string(),
  attributes: z.object({ name: z.string().trim().min(1).max(80) }),
});

export const poolEnvelope = z.object({
  data: z.array(z.unknown()).max(100),
  included: z.array(z.unknown()).max(300).optional(),
});
export type Pool = z.infer<typeof poolSchema>;

export type FetchFacts = {
  requestedAt: string;
  fetchedAt: string;
  cacheControl: string | null;
  cacheAgeSeconds: number | null;
};

export function parsePools(rows: unknown[]) {
  return rows.flatMap((row) => {
    const parsed = poolSchema.safeParse(row);
    if (!parsed.success) return [];
    const { base_token, quote_token } = parsed.data.relationships;
    const base = tokenId.safeParse(base_token.data.id);
    const quote = tokenId.safeParse(quote_token.data.id);
    return base.success && quote.success && base.data !== quote.data
      ? [parsed.data]
      : [];
  });
}

function poolActivity(pool: Pool): Activity {
  const trades = pool.attributes.transactions?.h1;
  const volume = pool.attributes.volume_usd?.h1;
  if (
    (trades && trades.buys + trades.sells > 0) ||
    (volume && new Decimal(volume).gt(0))
  )
    return "active";
  return trades || volume ? "inactive" : "unknown";
}

export function normalizePool(
  pool: Pool,
  scope: Scope,
  fetch: FetchFacts,
): MarketAttempt | null {
  const { attributes, relationships } = pool;
  const relationship =
    scope.poolSide === "base"
      ? relationships.base_token
      : relationships.quote_token;
  if (
    attributes.address !== scope.pool ||
    relationship.data.id !== `solana_${scope.mint}`
  )
    return null;
  const usd =
    scope.poolSide === "base"
      ? attributes.base_token_price_usd
      : attributes.quote_token_price_usd;
  const providerAt = attributes.last_updated_at ?? null;
  const elapsed = providerAt
    ? Date.parse(fetch.fetchedAt) - Date.parse(providerAt)
    : null;
  const freshness =
    (fetch.cacheAgeSeconds !== null && fetch.cacheAgeSeconds > 60) ||
    (elapsed !== null && elapsed > 60_000)
      ? "stale"
      : elapsed !== null && elapsed >= 0
        ? "fresh"
        : "unknown";
  return {
    ...fetch,
    providerAt,
    freshness,
    price: usd && new Decimal(usd).gt(0) ? usd : null,
    reserve: attributes.reserve_in_usd ?? null,
    activity: poolActivity(pool),
  };
}

export function usableStart(observation: MarketAttempt, now: number) {
  if (
    !observation.fetchedAt ||
    !observation.price ||
    observation.reserve === null ||
    observation.freshness === "stale"
  )
    return false;
  const elapsed = now - Date.parse(observation.fetchedAt);
  if (elapsed < -1000 || elapsed > 15_000) return false;
  const providerAge = observation.providerAt
    ? now - Date.parse(observation.providerAt)
    : 0;
  return (
    providerAge <= 60_000 &&
    (observation.cacheAgeSeconds ?? 0) * 1000 + elapsed <= 60_000
  );
}

type Candidate = { asset: SearchAsset; volume: string | null };

function comparePools(a: Candidate, b: Candidate) {
  const activity =
    Number(b.asset.preview.activity === "active") -
    Number(a.asset.preview.activity === "active");
  return (
    activity ||
    new Decimal(b.asset.preview.reserve ?? 0).cmp(
      a.asset.preview.reserve ?? 0,
    ) ||
    new Decimal(b.volume ?? 0).cmp(a.volume ?? 0) ||
    (a.asset.pool < b.asset.pool ? -1 : Number(a.asset.pool > b.asset.pool))
  );
}

export function selectAssets(
  query: string,
  pages: { data: unknown[]; included?: unknown[]; fetch: FetchFacts }[],
) {
  const exactMint = isAddress(query);
  const term = query.toLowerCase();
  const solAlias = [
    "sol",
    "solana",
    "wsol",
    "wrapped sol",
    "wrapped solana",
  ].includes(term);
  const choices = new Map<string, Candidate>();
  let remaining = 30;
  for (const page of pages) {
    const tokens = new Map<string, z.infer<typeof tokenSchema>["attributes"]>();
    const venues = new Map<string, string>();
    for (const item of page.included ?? []) {
      const token = tokenSchema.safeParse(item);
      if (
        token.success &&
        token.data.id === `solana_${token.data.attributes.address}`
      ) {
        tokens.set(token.data.id, token.data.attributes);
      }
      const dex = dexSchema.safeParse(item);
      if (dex.success) venues.set(dex.data.id, dex.data.attributes.name);
    }
    for (const pool of parsePools(page.data.slice(0, remaining))) {
      for (const poolSide of ["base", "quote"] satisfies PoolSide[]) {
        const id = (
          poolSide === "base"
            ? pool.relationships.base_token
            : pool.relationships.quote_token
        ).data.id;
        const token = tokens.get(id);
        if (!token) continue;
        const mint = token.address;
        const wrapped = mint === WRAPPED_SOL;
        const matches = exactMint
          ? mint === query
          : (solAlias && wrapped) ||
            token.symbol.toLowerCase().includes(term) ||
            token.name.toLowerCase().includes(term);
        if (!matches) continue;
        const scope = { mint, pool: pool.attributes.address, poolSide };
        const preview = normalizePool(pool, scope, page.fetch);
        if (
          !preview ||
          !preview.price ||
          preview.reserve === null ||
          preview.freshness === "stale"
        )
          continue;
        const asset: SearchAsset = {
          ...scope,
          name: wrapped ? "Solana" : token.name,
          symbol: wrapped ? "SOL" : token.symbol,
          venue: venues.get(pool.relationships.dex?.data.id ?? "") ?? null,
          poolCreatedAt: pool.attributes.pool_created_at ?? null,
          preview,
          ...(poolSide === "base" && {
            change1h: pool.attributes.price_change_percentage?.h1,
            change24h: pool.attributes.price_change_percentage?.h24,
          }),
        };
        const candidate = {
          asset,
          volume: pool.attributes.volume_usd?.h24 ?? null,
        };
        const previous = choices.get(mint);
        if (!previous || comparePools(candidate, previous) < 0)
          choices.set(mint, candidate);
      }
    }
    remaining = Math.max(0, remaining - page.data.length);
  }
  return [...choices.values()]
    .sort((a, b) => {
      const relevance = (asset: SearchAsset) =>
        (solAlias && asset.mint === WRAPPED_SOL ? 2 : 0) +
        Number(
          asset.symbol.toLowerCase() === term ||
            asset.name.toLowerCase() === term,
        );
      return relevance(b.asset) - relevance(a.asset) || comparePools(a, b);
    })
    .slice(0, 10)
    .map(({ asset }) => asset);
}

// Prices can have substantially more than Decimal's default 20 significant digits.
const MarketDecimal = Decimal.clone({ precision: 420 });

export function priceChange(start: string, expiry: string) {
  const first = new MarketDecimal(start);
  return new MarketDecimal(expiry).minus(first).times(100).div(first).toFixed();
}

export function expiryFacts(
  start: MarketAttempt,
  expiry: MarketAttempt,
  deadline: number,
) {
  const elapsed = expiry.fetchedAt
    ? Date.parse(expiry.fetchedAt) - deadline
    : null;
  const timing: Timing =
    elapsed === null || elapsed < 0 || !expiry.price
      ? "missing"
      : elapsed <= 60_000
        ? "on_time"
        : "late";
  const comparable =
    elapsed !== null && elapsed >= 0 && expiry.freshness !== "stale";
  return {
    timing,
    change:
      comparable && start.price && expiry.price
        ? priceChange(start.price, expiry.price)
        : null,
    reserveChange:
      comparable && start.reserve !== null && expiry.reserve !== null
        ? new MarketDecimal(expiry.reserve).minus(start.reserve).toFixed()
        : null,
  };
}
