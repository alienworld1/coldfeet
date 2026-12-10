import type { ReactNode } from "react";
import { money } from "@/lib/format";
import { durationLabels, finalLabels } from "@/lib/tickets";
import type { PublishedStart, PublishedTicket } from "@/lib/sharing";
import { TicketResult } from "./ticket-market";
import { Attribution, LocalTime, TicketPaper } from "./ticket-paper";

export function PublishedPaper({
  ticket,
  revealed,
  children,
}: {
  ticket: PublishedStart;
  revealed: boolean;
  children: ReactNode;
}) {
  return (
    <TicketPaper
      asset={ticket}
      side={ticket.side}
      reason={ticket.reason}
      note={ticket.disclosed.note}
      amount={ticket.disclosed.amount}
      state={revealed ? "opened" : "reflection"}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="label mb-1">Starting price</p>
          <p className="reading">{money(ticket.start.price)}</p>
          {ticket.start.fetchedAt && (
            <p className="time-detail mt-1">
              <LocalTime value={ticket.start.fetchedAt} />
            </p>
          )}
        </div>
        <span className="meta-chip meta-chip-mono">
          {durationLabels[ticket.duration]} cooldown
        </span>
      </div>
      {children}
      <Attribution />
    </TicketPaper>
  );
}

export function PublishedResult({
  ticket,
  heading,
}: {
  ticket: PublishedTicket;
  heading: ReactNode;
}) {
  return (
    <section className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
      {heading}
      <TicketResult ticket={ticket} />
      <div className="meta-pair">
        <span className="text-muted">Participant’s decision</span>
        <span className="font-semibold">
          {ticket.final
            ? finalLabels[ticket.side][ticket.final]
            : "No decision recorded"}
        </span>
      </div>
      {(ticket.disclosed.address || ticket.disclosed.signature) && (
        <dl className="measurements">
          {ticket.disclosed.address && (
            <div>
              <dt>Monitored wallet address</dt>
              <dd className="break-all font-mono text-xs">
                {ticket.disclosed.address}
              </dd>
            </div>
          )}
          {ticket.disclosed.signature && (
            <div>
              <dt>Transaction signature</dt>
              <dd className="break-all font-mono text-xs">
                {ticket.disclosed.signature}
              </dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
