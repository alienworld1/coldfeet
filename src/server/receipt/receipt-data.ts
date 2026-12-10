import "server-only";
import {
  canExportReceipt,
  earlyTradeFacts,
  type Disclosure,
} from "@/lib/sharing";
import {
  summarizeRollercoaster,
  type CandleSeries,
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
  startsAt: string;
  endedEarlyAt: string | null;
  endedEarlySeconds: number | null;
  reflection: Extract<TicketView, { state: "opened" }>["reflection"];
  final: Extract<TicketView, { state: "opened" }>["final"];
  market: {
    start: Pick<MarketAttempt, "fetchedAt" | "freshness"> & {
      price: string | null;
    };
    timing: MarketResult["timing"];
    change: string | null;
    expiry:
      | (Pick<MarketAttempt, "fetchedAt" | "freshness"> & {
          price: string | null;
        })
      | null;
    chart: {
      startsAt: string;
      deadline: string;
      startPrice: string | null;
      expiryPrice: string | null;
      series: CandleSeries;
      summary: string | null;
    } | null;
  } | null;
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
  includeMarket = true,
): Receipt {
  if (!ticket) throw notFound();
  if (
    ticket.state !== "opened" ||
    !canExportReceipt(ticket, includeMarket) ||
    (includeMarket && !ticket.result)
  ) {
    throw new RequestError(
      409,
      "TICKET_UNFINISHED",
      includeMarket
        ? "Thaw the ticket after its cooldown and wait for the market result to settle."
        : "Thaw the ticket before exporting a receipt.",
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
  const endedSecs = ticket.endedEarlyAt
    ? Math.floor(
        (Date.parse(ticket.endedEarlyAt) - Date.parse(startsAt)) / 1000,
      )
    : NaN;

  return {
    name: ticket.name,
    symbol: ticket.symbol,
    mint: ticket.mint,
    side: ticket.side,
    reason: ticket.reason,
    duration: ticket.duration,
    startsAt,
    endedEarlyAt: ticket.endedEarlyAt,
    endedEarlySeconds:
      Number.isFinite(endedSecs) && endedSecs >= 0 ? endedSecs : null,
    reflection: ticket.reflection,
    final: ticket.final,
    deadline: ticket.deadline,
    market:
      includeMarket && ticket.result
        ? {
            timing: ticket.result.timing,
            change: ticket.result.change,
            start: {
              fetchedAt: ticket.start.fetchedAt,
              freshness: ticket.start.freshness,
              price: ticket.start.price,
            },
            expiry: ticket.result.expiry && {
              fetchedAt: ticket.result.expiry.fetchedAt,
              freshness: ticket.result.expiry.freshness,
              price: ticket.result.expiry.price,
            },
            chart:
              ticket.chart.status === "ready" &&
              ticket.chart.series.candles.length >= 2
                ? {
                    startsAt: ticket.startsAt,
                    deadline: ticket.deadline,
                    startPrice: ticket.start.price,
                    expiryPrice: ticket.result.expiry?.price ?? null,
                    series: ticket.chart.series,
                    summary: summarizeRollercoaster(ticket.chart.series),
                  }
                : null,
          }
        : null,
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
