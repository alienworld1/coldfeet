import { clockLabel, money, percent } from "./format";
import {
  durationLabels,
  finalLabels,
  intentLabel,
  reflectionLabels,
  type Asset,
  type MarketAttempt,
  type TicketView,
  type Timing,
} from "./tickets";

export const disclosureFields = {
  note: "Personal note",
  amount: "Intended amount",
  address: "Monitored wallet address",
  signature: "Transaction signature",
} as const;

export type DisclosureField = keyof typeof disclosureFields;
export type Disclosure = Partial<Record<DisclosureField, string>>;

export const timingLabels: Record<Timing, string> = {
  on_time: "On-time sample",
  late: "Sampled after the deadline",
  missing: "Expiry price unavailable",
  failed: "Expiry request failed",
};

type OpenedTicket = Extract<TicketView, { state: "opened" }>;
export type PublishedStart = Asset &
  Pick<
    OpenedTicket,
    "side" | "reason" | "duration" | "startsAt" | "deadline"
  > & {
    start: MarketAttempt;
    disclosed: Pick<Disclosure, "note" | "amount">;
  };

export type PublishedTicket = PublishedStart &
  Pick<OpenedTicket, "chart" | "serverNow" | "result" | "final"> & {
    disclosed: Disclosure;
  };

export function canShareTicket(ticket: TicketView) {
  return (
    ticket.state === "opened" &&
    Date.parse(ticket.serverNow) >= Date.parse(ticket.deadline) &&
    ticket.result !== null
  );
}

export function canExportReceipt(ticket: TicketView, includeMarket: boolean) {
  return includeMarket ? canShareTicket(ticket) : ticket.state === "opened";
}

type OpenEvidence = Pick<
  OpenedTicket,
  | "side"
  | "adherence"
  | "reportedAction"
  | "reportedAt"
  | "start"
  | "icebox"
  | "startsAt"
  | "deadline"
  | "endedEarlyAt"
  | "evidence"
>;

export function earlyTradeFacts(ticket: OpenEvidence) {
  const startsAt = ticket.icebox?.joinedAt ?? ticket.startsAt;
  const endsAt = ticket.endedEarlyAt ?? ticket.deadline;
  const reported =
    ticket.adherence === "caved" ||
    (ticket.reportedAction === (ticket.side === "buy" ? "bought" : "sold") &&
      ticket.reportedAt !== null &&
      Date.parse(ticket.reportedAt) >= Date.parse(startsAt) &&
      Date.parse(ticket.reportedAt) < Date.parse(endsAt));
  const match =
    ticket.evidence.status === "found"
      ? ticket.evidence.history.findLast((check) => check.outcome === "found")
          ?.matches[0]
      : undefined;
  return { reported, match, startsAt };
}

/** Formats a compact plaintext ticket or confession summary respecting the user's disclosure mask. */
export function formatTextSummary(
  ticket: Extract<TicketView, { state: "opened" }>,
  options: {
    fields: Record<DisclosureField, boolean>;
    kind: "standard" | "confession";
    includeMarket: boolean;
  },
): string {
  const { fields, kind, includeMarket } = options;
  const { reported, match, startsAt } = earlyTradeFacts(ticket);
  const lines = [
    kind === "confession"
      ? `ColdFeet confession · ${ticket.symbol} (${durationLabels[ticket.duration]} cooldown)`
      : `ColdFeet ticket · ${ticket.symbol} (${durationLabels[ticket.duration]} cooldown)`,
    `${intentLabel(ticket.side)}: ${ticket.reason}`,
  ];
  if (kind === "confession") {
    if (match) {
      const elapsed = Math.floor(
        (Date.parse(match.blockAt) - Date.parse(startsAt)) / 1000,
      );
      if (Number.isFinite(elapsed) && elapsed >= 0) {
        lines.push(
          `Asked for ${durationLabels[ticket.duration]}. Lasted ${clockLabel(elapsed)}.`,
        );
      }
      lines.push(
        `${ticket.side === "buy" ? "Early purchase" : "Early sale"} found in monitored wallet`,
      );
      if (Number.isFinite(elapsed) && elapsed >= 0) {
        lines.push(`Trade observed ${clockLabel(elapsed)} after joining`);
      }
    }
    if (reported) lines.push("Reported an early trade");
    if (!match && ticket.endedEarlyAt) {
      const endedSecs = Math.floor(
        (Date.parse(ticket.endedEarlyAt) - Date.parse(startsAt)) / 1000,
      );
      if (Number.isFinite(endedSecs) && endedSecs >= 0) {
        lines.push(`Ended wait after ${clockLabel(endedSecs)}`);
      }
    }
  }
  if (ticket.reflection !== "skip") {
    lines.push(
      `Before opening: ${reflectionLabels[ticket.side][ticket.reflection]}`,
    );
  }
  lines.push(
    `Decision: ${ticket.final ? finalLabels[ticket.side][ticket.final] : "No decision recorded"}`,
  );
  if (includeMarket && ticket.result) {
    lines.push(
      `Tracked pool price: ${ticket.result.change !== null ? percent(ticket.result.change) : "Price change unavailable"} (CoinGecko API)`,
    );
  }
  if (fields.amount && ticket.amount) {
    lines.push(`Intended amount: ${money(ticket.amount)}`);
  }
  const cleanNote = ticket.note?.replace(/\s+/g, " ").trim();
  if (fields.note && cleanNote) {
    lines.push(`Note: ${cleanNote}`);
  }
  if (fields.address && ticket.evidence.status !== "unchecked") {
    lines.push(`Wallet: ${ticket.evidence.address}`);
  }
  if (fields.signature && match) {
    lines.push(`Transaction: ${match.signature}`);
  }
  return lines.join("\n");
}
