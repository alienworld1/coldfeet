import Decimal from "decimal.js";
import type { WalletEvidence } from "./wallet-evidence";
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

export const durations = [300, 900, 3600, 86400] as const;
export type Duration = (typeof durations)[number];
export const FIVE_MINUTES = durations[0];
export const durationLabels: Record<Duration, string> = {
  300: "5m",
  900: "15m",
  3600: "1h",
  86400: "24h",
};

export const finalChoices = ["pass", "thinking", "proceed"] as const;
export type FinalDecision = (typeof finalChoices)[number];
export const finalLabels = {
  buy: {
    pass: "Pass",
    thinking: "Still considering",
    proceed: "Intend to buy",
  },
  sell: {
    pass: "Keep",
    thinking: "Still considering",
    proceed: "Intend to sell",
  },
};
export const adherenceChoices = ["held", "caved"] as const;
export type Adherence = (typeof adherenceChoices)[number];
export const reportChoices = ["bought", "sold"] as const;
export type ReportedAction = (typeof reportChoices)[number];

export function validIntendedAmount(value: string) {
  return (
    /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(value) && /[1-9]/.test(value)
  );
}

export function intentLabel(side: Side) {
  return side === "buy" ? "Almost bought" : "Almost sold";
}

export function movement(change: string | null) {
  if (change === null) return "unavailable";
  if (/^-?0(?:\.0+)?$/.test(change)) return "unchanged";
  return change.startsWith("-") ? "lower" : "higher";
}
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

export type SearchAsset = Asset & {
  preview: MarketAttempt;
  change1h?: string;
  change24h?: string;
};
export type Candle = {
  startsAtMs: number;
  high: string;
  low: string;
  close: string;
};

export type CandleSeries = {
  intervalMinutes: 1 | 15;
  candles: Candle[];
  expected: number;
  fetchedAt: string;
  extrema: { high: Candle; low: Candle } | null;
};

export type ChartResult =
  { status: "pending" | "failed" } | { status: "ready"; series: CandleSeries };

export type MarketResult = {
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
  amount: string | null;
  duration: Duration;
  icebox?: { shareId: string; joinedAt: string; shareReason: boolean };
  startsAt: string;
  deadline: string;
  endedEarlyAt: string | null;
  serverNow: string;
  start: MarketAttempt;
  adherence: Adherence | null;
  reportedAction: ReportedAction | null;
  reportedAt: string | null;
} & (
    | { state: "active" | "ready" | "ended_early" }
    | {
        state: "opened";
        reflection: Reflection;
        final: FinalDecision | null;
        result: MarketResult | null;
        chart: ChartResult;
        evidence: WalletEvidence;
      }
  );

export function countdownSeconds(deadline: string, now: number) {
  return Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
}

/** Maps an observed 1h percent move to a purely visual 0..1 thermal warmth scale. */
export function thermalHeat(change1h?: string): number | null {
  if (!change1h) return null;
  const numeric = Number(change1h);
  if (!Number.isFinite(numeric)) return null;
  return Number(Math.min(1, Math.max(0, Math.abs(numeric) / 20)).toFixed(3));
}

const swingFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

/** Returns ColdFeet's factual dry-wit caption for a resolved market move when warranted. */
export function marketReaction(
  change: string | null,
  timing?: Timing,
): string | null {
  if (change === null) {
    return timing === "missing" || timing === "failed"
      ? "We missed this one. No made-up numbers."
      : null;
  }
  const value = new Decimal(change);
  if (value.gte(5)) return "Yeah, it mooned.";
  if (value.lte(-5)) return "Oof.";
  if (value.abs().lt("0.25")) return "All that fuss for this.";
  return null;
}

/** Summarizes the observed high-to-low price swing across a completed Rollercoaster series. */
export function summarizeRollercoaster(series: CandleSeries): string | null {
  if (series.candles.length < 2 || !series.extrema) return null;
  const low = new Decimal(series.extrema.low.low);
  const high = new Decimal(series.extrema.high.high);
  if (low.lte(0)) return null;
  const swing = high.minus(low).times(100).div(low);
  if (swing.lt("0.25")) {
    return "Stayed within 0.25% across the observed intervals.";
  }
  const formatted = swingFormat.format(swing.toDecimalPlaces(2).toNumber());
  if (series.extrema.high.startsAtMs < series.extrema.low.startsAtMs) {
    return `Swung ${formatted}% from its observed high down to its low.`;
  }
  if (series.extrema.high.startsAtMs > series.extrema.low.startsAtMs) {
    return `Swung ${formatted}% from its observed low up to its high.`;
  }
  return `Swung ${formatted}% within a single observed interval.`;
}
