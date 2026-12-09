import {
  durationLabels,
  type Adherence,
  type Duration,
  type FinalDecision,
  type Side,
} from "./tickets";

export const recordMarkets = [
  "higher",
  "lower",
  "unchanged",
  "unavailable",
  "pending",
  "unopened",
] as const;
export type RecordMarket = (typeof recordMarkets)[number];

export type RecordCount = {
  side: Side;
  duration: Duration;
  final: FinalDecision | null;
  adherence: Adherence | null;
  market: RecordMarket;
  reported: boolean;
  count: number;
};

export function summarizeRecord(counts: RecordCount[]) {
  const decisions = {
    buy: { pass: 0, thinking: 0, proceed: 0, unanswered: 0, total: 0 },
    sell: { pass: 0, thinking: 0, proceed: 0, unanswered: 0, total: 0 },
  };
  const market = {
    higher: 0,
    lower: 0,
    unchanged: 0,
    unavailable: 0,
    pending: 0,
    unopened: 0,
  };
  let total = 0;
  let held = 0;
  let caved = 0;
  let reported = 0;
  const durations = new Set<Duration>();
  for (const row of counts) {
    total += row.count;
    decisions[row.side].total += row.count;
    decisions[row.side][row.final ?? "unanswered"] += row.count;
    market[row.market] += row.count;
    if (row.adherence === "held") held += row.count;
    if (row.adherence === "caved") caved += row.count;
    if (row.reported) reported += row.count;
    durations.add(row.duration);
  }
  const [single] = durations;
  return {
    total,
    decisions,
    market,
    held,
    caved,
    reported,
    noAdherence: total - held - caved,
    windowLabel:
      single === undefined
        ? ""
        : durations.size > 1
          ? "Mixed durations"
          : durationLabels[single],
  };
}
