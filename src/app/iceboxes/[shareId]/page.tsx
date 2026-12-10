import { ArrowLeft, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  Attribution,
  LocalTime,
  MarketDetails,
  TicketPaper,
} from "@/components/ticket-paper";
import {
  CopyIceboxLink,
  IceboxCountdown,
  IceboxResult,
} from "@/components/icebox-status";
import { money } from "@/lib/format";
import { durationLabels } from "@/lib/tickets";
import { getIcebox, iceboxTicket } from "@/server/icebox-service";
import { actorId } from "@/server/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Icebox | ColdFeet" };

export default async function IceboxPage({
  params,
}: {
  params: Promise<{ shareId: string }>;
}) {
  const id = z.uuid().safeParse((await params).shareId);
  if (!id.success) notFound();
  const [icebox, actor] = await Promise.all([getIcebox(id.data), actorId()]);
  if (!icebox) notFound();
  const member = actor ? await iceboxTicket(actor, id.data) : null;
  const active = Date.parse(icebox.serverNow) < Date.parse(icebox.deadline);
  return (
    <main className="shell ticket-page icebox-page" id="main">
      <Link className="back-link" href="/iceboxes" prefetch={false}>
        <ArrowLeft size={17} aria-hidden="true" /> Iceboxes
      </Link>
      <h1 className="sr-only">Icebox for {icebox.name}</h1>
      <TicketPaper
        asset={icebox}
        icebox
        state={active ? "active" : icebox.result ? "opened" : "ready"}
      >
        <div className="meta-strip mb-3">
          <span className="meta-chip meta-chip-mono">
            {durationLabels[icebox.duration]} cooldown
          </span>
          <span className="meta-chip">
            <Users size={13} aria-hidden="true" />
            {icebox.participantCount} joined
          </span>
        </div>
        {active && (
          <IceboxCountdown
            key={icebox.serverNow}
            deadline={icebox.deadline}
            serverNow={icebox.serverNow}
          />
        )}
        <div className="observation-grid">
          <div className="observation">
            <p className="label mb-1">Started</p>
            <p className="text-sm">
              <LocalTime value={icebox.startsAt} />
            </p>
          </div>
          <div className="observation">
            <p className="label mb-1">Deadline</p>
            <p className="text-sm">
              <LocalTime value={icebox.deadline} />
            </p>
          </div>
        </div>
        <div className="my-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          {member ? (
            <Link
              className="action action-primary"
              href={`/tickets/${member}`}
              prefetch={false}
            >
              Open your ticket
            </Link>
          ) : (
            active && (
              <Link
                className="action action-primary"
                href={`/iceboxes/${icebox.shareId}/join`}
                prefetch={false}
              >
                Join the Icebox
              </Link>
            )
          )}
          <CopyIceboxLink />
        </div>
        {active ? (
          <>
            <div className="starting-price">
              <span>Starting price</span>
              <strong>{money(icebox.start.price)}</strong>
            </div>
            <MarketDetails asset={icebox} observation={icebox.start} />
          </>
        ) : (
          <IceboxResult icebox={icebox} />
        )}
        {icebox.reasonSummary && (
          <section
            className="mt-5 border-t border-[var(--border)] pt-4"
            aria-label="Shared reasons"
          >
            <h3 className="font-semibold">Shared reasons</h3>
            <ul className="mt-2 grid gap-2 text-sm">
              {icebox.reasonSummary.map(({ reason, count }) => (
                <li key={reason} className="flex items-center gap-2">
                  <span className="meta-chip meta-chip-mono">{count}</span>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Attribution />
      </TicketPaper>
    </main>
  );
}
