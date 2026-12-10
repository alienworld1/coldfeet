import type { Asset, MarketAttempt, TicketView, Timing } from "./tickets";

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
