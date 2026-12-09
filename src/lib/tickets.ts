export const sides = ["buy", "sell"] as const;
export type Side = (typeof sides)[number];

export const reasons = {
  buy: [
    "It's pumping.",
    "Everyone's buying.",
    "I don't want to miss it.",
    "No idea what this does.",
  ],
  sell: [
    "It's tanking.",
    "Everyone's dumping.",
    "I'm sick of holding this.",
    "I need to rethink this.",
  ],
} satisfies Record<Side, readonly string[]>;

export const reflectionChoices = [
  "pass",
  "thinking",
  "proceed",
  "skip",
] as const;
export type Reflection = (typeof reflectionChoices)[number];

export const reflectionLabels = {
  buy: {
    pass: "Nah. I'm passing.",
    thinking: "Still thinking.",
    proceed: "Still want to buy.",
  },
  sell: {
    pass: "I'm keeping it.",
    thinking: "Still thinking.",
    proceed: "Still want to sell.",
  },
};

export const FIVE_MINUTES = 300;
export type PoolSide = "base" | "quote";
export type Freshness = "fresh" | "stale" | "unknown";
export type Timing = "on_time" | "late" | "missing" | "failed";
export type Activity = "active" | "inactive" | "unknown";

export type Scope = { mint: string; pool: string; poolSide: PoolSide };
export type Asset = Scope & {
  name: string;
  symbol: string;
  venue: string | null;
  poolCreatedAt: string | null;
};

export type MarketAttempt = {
  requestedAt: string;
  fetchedAt: string | null;
  providerAt: string | null;
  freshness: Freshness;
  price: string | null;
  reserve: string | null;
  activity: Activity;
  cacheControl: string | null;
  cacheAgeSeconds: number | null;
};

export type SearchAsset = Asset & { preview: MarketAttempt };
export type TicketSummary = {
  id: string;
  symbol: string;
  side: Side;
  deadline: string;
  revealed: boolean;
};

type MarketResult = {
  timing: Timing;
  expiry: MarketAttempt | null;
  change: string | null;
  reserveChange: string | null;
};

export type TicketView = Asset & {
  id: string;
  side: Side;
  reason: string;
  note: string | null;
  startsAt: string;
  deadline: string;
  serverNow: string;
  start: MarketAttempt;
} & (
    | { state: "active" | "ready" }
    | {
        state: "opened";
        reflection: Reflection;
        result: MarketResult | null;
      }
  );

export function countdownSeconds(deadline: string, now: number) {
  return Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
}
