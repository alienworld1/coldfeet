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
      <dl className="measurements">
        <div>
          <dt>Cooldown</dt>
          <dd>{durationLabels[ticket.duration]}</dd>
        </div>
        <div>
          <dt>Starting price</dt>
          <dd>{money(ticket.start.price)}</dd>
        </div>
        {ticket.start.fetchedAt && (
          <div>
            <dt>Start sample</dt>
            <dd>
              <LocalTime value={ticket.start.fetchedAt} />
            </dd>
          </div>
        )}
      </dl>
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
      <div>
        <h3 className="font-semibold">Participant’s decision</h3>
        <p>
          {ticket.final
            ? finalLabels[ticket.side][ticket.final]
            : "No decision recorded"}
        </p>
      </div>
      {(ticket.disclosed.address || ticket.disclosed.signature) && (
        <dl className="measurements">
          {ticket.disclosed.address && (
            <div>
              <dt>Monitored wallet address</dt>
              <dd className="break-all">{ticket.disclosed.address}</dd>
            </div>
          )}
          {ticket.disclosed.signature && (
            <div>
              <dt>Transaction signature</dt>
              <dd className="break-all">{ticket.disclosed.signature}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
