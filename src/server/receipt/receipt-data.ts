import "server-only";
import {
  canShareTicket,
  earlyTradeFacts,
  type Disclosure,
} from "@/lib/sharing";
import {
  type MarketAttempt,
  type MarketResult,
  type TicketView,
} from "@/lib/tickets";
import { notFound, RequestError } from "../errors";
import type { ReceiptInput } from "../sharing-input";

export type Receipt = Pick<
  TicketView,
  "name" | "symbol" | "mint" | "side" | "reason" | "duration" | "deadline"
> & {
  final: Extract<TicketView, { state: "opened" }>["final"];
  start: Pick<MarketAttempt, "fetchedAt" | "freshness">;
  timing: MarketResult["timing"];
  change: string | null;
  expiry: Pick<MarketAttempt, "fetchedAt" | "freshness"> | null;
  disclosed: Disclosure;
  confession: {
    reported: boolean;
    walletMatch: boolean;
    elapsed: number | null;
  } | null;
};

export function receiptData(
  ticket: TicketView | null,
  input: ReceiptInput,
): Receipt {
  if (!ticket) throw notFound();
  if (ticket.state !== "opened" || !canShareTicket(ticket) || !ticket.result) {
    throw new RequestError(
      409,
      "TICKET_UNFINISHED",
      "Thaw the ticket after its cooldown and wait for the market result to settle.",
    );
  }
  const { fields, kind } = input;
  const { reported, match, startsAt } = earlyTradeFacts(ticket);
  if (kind === "confession" && !reported && !match) {
    throw new RequestError(
      409,
      "NO_EARLY_TRADE",
      "Confess is available after a reported or attributed early trade.",
    );
  }
  const seconds = match
    ? Math.floor((Date.parse(match.blockAt) - Date.parse(startsAt)) / 1000)
    : NaN;

  return {
    name: ticket.name,
    symbol: ticket.symbol,
    mint: ticket.mint,
    side: ticket.side,
    reason: ticket.reason,
    duration: ticket.duration,
    final: ticket.final,
    deadline: ticket.deadline,
    timing: ticket.result.timing,
    change: ticket.result.change,
    start: {
      fetchedAt: ticket.start.fetchedAt,
      freshness: ticket.start.freshness,
    },
    expiry: ticket.result.expiry && {
      fetchedAt: ticket.result.expiry.fetchedAt,
      freshness: ticket.result.expiry.freshness,
    },
    disclosed: {
      ...(fields.note && ticket.note && { note: ticket.note }),
      ...(fields.amount && ticket.amount && { amount: ticket.amount }),
      ...(fields.address &&
        ticket.evidence.status !== "unchecked" && {
          address: ticket.evidence.address,
        }),
      ...(fields.signature && match && { signature: match.signature }),
    },
    confession:
      kind === "confession"
        ? {
            reported,
            walletMatch: !!match,
            elapsed: Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
          }
        : null,
  };
}
