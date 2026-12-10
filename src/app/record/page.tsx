import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { z } from "zod";
import { Attribution, LocalTime } from "@/components/ticket-paper";
import { percent } from "@/lib/format";
import { durationLabels, finalLabels, intentLabel, sides } from "@/lib/tickets";
import { evidenceLabel } from "@/lib/wallet-evidence";
import { getRecord } from "@/server/record-service";
import { actorId } from "@/server/session";

export const dynamic = "force-dynamic";
const cursorParams = z.object({ before: z.iso.datetime(), id: z.uuid() });

export default async function RecordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [actor, params] = await Promise.all([actorId(), searchParams]);
  const cursor = cursorParams.safeParse(params);
  const record = actor
    ? await getRecord(
        actor,
        cursor.success
          ? { joinedAt: cursor.data.before, id: cursor.data.id }
          : undefined,
      )
    : null;
  const summary = record?.summary;
  const last = record?.tickets.at(-1);

  return (
    <main className="shell max-w-[760px] space-y-6 pt-8 pb-16" id="main">
      <h1 className="text-4xl font-bold tracking-tight">My Record</h1>
      {!record || !summary?.total ? (
        <div className="space-y-4">
          <p className="text-muted">
            Your tickets will show up here after you put them on ice.
          </p>
          <Link href="/" className="action action-primary">
            Start a ticket
          </Link>
        </div>
      ) : (
        <>
          <dl className="record-glance" aria-label="Record summary">
            <div className="record-stat">
              <dt>
                {summary.ready > 0 ||
                summary.active > 0 ||
                summary.endedEarly > 0
                  ? "Unopened"
                  : "Tickets"}
              </dt>
              <dd>
                {summary.ready > 0 ||
                summary.active > 0 ||
                summary.endedEarly > 0
                  ? [
                      summary.ready ? `${summary.ready} ready` : "",
                      summary.active ? `${summary.active} on ice` : "",
                      summary.endedEarly
                        ? `${summary.endedEarly} ended early`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : `${summary.total} opened`}
              </dd>
            </div>
            <div className="record-stat">
              <dt>Self-reported waits</dt>
              <dd>
                {summary.held} held · {summary.caved} caved
              </dd>
            </div>
            <div className="record-stat">
              <dt>Passed or kept</dt>
              <dd>
                {summary.decisions.buy.pass + summary.decisions.sell.pass} of{" "}
                {summary.total}
              </dd>
            </div>
          </dl>
          <details className="rounded-lg border border-[var(--control-border)] bg-surface px-4">
            <summary className="py-3 font-semibold">
              {summary.total} {summary.total === 1 ? "ticket" : "tickets"}
            </summary>
            <dl className="measurements pb-4">
              <div>
                <dt>Self-reported waits</dt>
                <dd>
                  {summary.held} held · {summary.caved} caved ·{" "}
                  {summary.noAdherence} unanswered out of {summary.total}
                </dd>
              </div>
              <div>
                <dt>Trade reports</dt>
                <dd>
                  {summary.reported} of {summary.total} tickets
                </dd>
              </div>
              {sides.map((side) => {
                const decision = summary.decisions[side];
                return (
                  <div key={side}>
                    <dt>
                      {intentLabel(side)} · {decision.total} tickets
                    </dt>
                    <dd>
                      {decision.pass} {side === "buy" ? "passed" : "kept"} ·{" "}
                      {decision.thinking} considering · {decision.proceed}{" "}
                      intend to proceed · {decision.unanswered} unanswered
                    </dd>
                  </div>
                );
              })}
              {sides
                .filter((side) => summary.decisions[side].total > 0)
                .map((side) => {
                  const wallet = summary.evidence[side];
                  const total = summary.decisions[side].total;
                  if (wallet.unchecked === total && !wallet.reportedOnly)
                    return null;
                  return (
                    <div key={side}>
                      <dt>Wallet checks · {intentLabel(side)}</dt>
                      <dd>
                        {wallet.found} with a match · {wallet.none_found} with
                        no match · {wallet.inconclusive} inconclusive ·{" "}
                        {wallet.checking} pending or unopened ·{" "}
                        {wallet.unchecked} unchecked out of {total}
                      </dd>
                      <dd>
                        {wallet.reportedOnly +
                          wallet.observedOnly +
                          wallet.both}{" "}
                        of {total} tickets with early activity (
                        {wallet.reportedOnly} reported only ·{" "}
                        {wallet.observedOnly} address match only · {wallet.both}{" "}
                        both)
                      </dd>
                    </div>
                  );
                })}
              <div>
                <dt>Observed prices · {summary.windowLabel}</dt>
                <dd>
                  {summary.market.higher} higher · {summary.market.lower} lower
                  · {summary.market.unchanged} unchanged ·{" "}
                  {summary.market.unavailable} unavailable ·{" "}
                  {summary.market.pending} pending · {summary.market.unopened}{" "}
                  unopened out of {summary.total}
                </dd>
              </div>
              {summary.reasons.length > 0 && (
                <div>
                  <dt>Reasons recorded</dt>
                  <dd className="space-y-1">
                    {summary.reasons.map((item) => {
                      const parts = [
                        item.pass > 0
                          ? `${item.pass} ${item.side === "buy" ? "passed" : "kept"}`
                          : "",
                        item.thinking > 0 ? `${item.thinking} considering` : "",
                        item.proceed > 0 ? `${item.proceed} proceed` : "",
                        item.unanswered > 0
                          ? `${item.unanswered} unanswered`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <div key={`${item.side}:${item.reason}`}>
                          “{item.reason}” ({item.side}) · {item.total}{" "}
                          {item.total === 1 ? "ticket" : "tickets"}
                          {parts ? ` · ${parts}` : ""}
                        </div>
                      );
                    })}
                  </dd>
                </div>
              )}
            </dl>
          </details>
          <ul className="grid gap-3">
            {record.tickets.map((ticket) => {
              const state = ticket.endedEarlyAt
                ? "Ended early"
                : ticket.opened
                  ? "Opened"
                  : ticket.ready
                    ? "Ready to thaw"
                    : "On ice";
              return (
                <li key={ticket.id}>
                  <Link
                    href={`/tickets/${ticket.id}`}
                    prefetch={false}
                    className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-[var(--control-border)] bg-surface p-4 hover:bg-[var(--surface-muted)] ${state === "On ice" ? "border-l-4 border-l-[var(--ice-edge)]" : ""}`}
                  >
                    <div className="min-w-0 break-words">
                      <strong>
                        {ticket.name}{" "}
                        <span className="text-sm text-muted">
                          {ticket.symbol}
                        </span>
                      </strong>
                      <p className="text-sm">
                        {intentLabel(ticket.side)} · {ticket.reason}
                      </p>
                      <p className="time-detail">
                        <LocalTime value={ticket.joinedAt} /> ·{" "}
                        {durationLabels[ticket.duration]}
                        {ticket.opened &&
                          (ticket.change !== null
                            ? ` · ${percent(ticket.change)}${ticket.timing === "late" ? " · Late sample" : ""}`
                            : ticket.market === "pending"
                              ? " · Price pending"
                              : " · Price unavailable")}
                        {ticket.opened &&
                          (ticket.final
                            ? ` · ${finalLabels[ticket.side][ticket.final]}`
                            : " · No final decision")}
                      </p>
                      {(ticket.opened || ticket.evidence !== "unchecked") && (
                        <p className="time-detail">
                          {ticket.opened
                            ? evidenceLabel(ticket.evidence, ticket.side)
                            : "Wallet check selected"}
                        </p>
                      )}
                    </div>
                    <span className="flex items-center gap-2">
                      <span className="ticket-stamp font-mono text-xs">
                        {state}
                      </span>
                      <ArrowRight
                        size={16}
                        aria-hidden="true"
                        className="hidden sm:block"
                      />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {record.tickets.length === 0 && (
            <p className="time-detail">No older tickets.</p>
          )}
          <nav className="flex flex-wrap gap-4" aria-label="Record pages">
            {cursor.success && (
              <Link href="/record" className="text-action">
                Newest tickets
              </Link>
            )}
            {record.hasMore && last && (
              <Link
                href={{
                  pathname: "/record",
                  query: {
                    before: new Date(last.joinedAt).toISOString(),
                    id: last.id,
                  },
                }}
                prefetch={false}
                className="text-action"
              >
                Older tickets
              </Link>
            )}
          </nav>
          <Attribution />
        </>
      )}
    </main>
  );
}
