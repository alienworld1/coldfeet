import Decimal from "decimal.js";
import type { Asset, CandleSeries, Duration, Side, Timing } from "./tickets";

export type ReplayStart = {
  token: string;
  asset: Asset;
  side: Side;
  duration: Extract<Duration, 900 | 3600>;
  startsAt: string;
  deadline: string;
  startPrice: string;
  startCandleAt: string;
  priorChange: string | null;
  priorMinutes: number | null;
  prompt: string;
  next: number;
};

export type ReplayReveal = {
  serverNow: string;
  timing: Extract<Timing, "on_time" | "missing">;
  change: string | null;
  expiryPrice: string | null;
  expiryCandleAt: string | null;
  chart: { status: "ready"; series: CandleSeries } | { status: "failed" };
  fetchedAt: string;
};

/** Returns a short factual caption for a revealed replay move without scoring the choice. */
export function replayReaction(change: string | null): string | null {
  if (change === null) return null;
  const value = new Decimal(change);
  if (value.gte(5)) return "It kept running.";
  if (value.lte(-5)) return "Sharp drop from there.";
  if (value.abs().lt("0.25")) return "Barely moved.";
  if (value.gt(0)) return "Edged higher.";
  if (value.lt(0)) return "Drifted lower.";
  return null;
}
