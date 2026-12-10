import { ArrowRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { z } from "zod";
import { Mascot } from "@/components/mascot";
import { Attribution, LocalTime } from "@/components/ticket-paper";
import { percent } from "@/lib/format";
import { durationLabels, finalLabels, intentLabel, sides } from "@/lib/tickets";
import { evidenceLabel } from "@/lib/wallet-evidence";
import { getRecord } from "@/server/record-service";
import { actorId } from "@/server/session";

export const dynamic = "force-dynamic";
const cursorParams = z.object({ before: z.iso.datetime(), id: z.uuid() });

function BreakdownStat({ count, label }: { count: number; label: string }) {
  return (
    <div className="breakdown-item">
      <span className="font-mono text-sm font-semibold text-foreground">
        {count} {label}
      </span>
    </div>
  );
}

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
        <div className="max-w-md space-y-4 rounded-xl border border-[var(--border)] bg-surface p-6">
          <Mascot pose="default" className="size-16" />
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
                summary.endedEarly > 0 ? (
                  <div className="flex flex-wrap gap-1.5 font-sans">
                    {summary.ready > 0 && (
                      <span className="meta-chip meta-chip-ice font-mono font-semibold">
                        {summary.ready} ready
                      </span>
                    )}
                    {summary.active > 0 && (
                      <span className="meta-chip font-mono font-semibold">
                        {summary.active} on ice
                      </span>
                    )}
                    {summary.endedEarly > 0 && (
                      <span className="meta-chip font-mono font-semibold">
                        {summary.endedEarly} ended early
                      </span>
                    )}
                  </div>
                ) : (
                  `${summary.total} opened`
                )}
              </dd>
            </div>
            <div className="record-stat">
              <dt>Self-reported waits</dt>
              <dd className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span>{summary.held} held</span>
                <span className="text-muted">{summary.caved} caved</span>
              </dd>
            </div>
            <div className="record-stat">
              <dt>Passed or kept</dt>
              <dd>
                {summary.decisions.buy.pass + summary.decisions.sell.pass}{" "}
                <span className="font-sans text-sm font-normal text-muted">
                  of {summary.total}
                </span>
              </dd>
            </div>
          </dl>
          <details className="disclosure rounded-xl border border-[var(--border)] bg-surface px-4">
            <summary className="py-3">
              <span className="flex items-center gap-2">
                <span>
                  {summary.total} {summary.total === 1 ? "ticket" : "tickets"}
                </span>
                <span className="text-xs font-normal text-muted">
                  Full breakdown
                </span>
              </span>
              <ChevronDown
                size={16}
                className="disclosure-chevron"
                aria-hidden="true"
              />
            </summary>
            <div className="space-y-4 border-t border-[var(--border)] py-4 text-sm">
              <section aria-label="Self-reported waits">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold text-foreground">
                    Self-reported waits
                  </h2>
                  <span className="text-xs text-muted">
                    out of {summary.total}
                  </span>
                </div>
                <div className="breakdown-grid">
                  <BreakdownStat count={summary.held} label="held" />
                  <BreakdownStat count={summary.caved} label="caved" />
                  <BreakdownStat
                    count={summary.noAdherence}
                    label="unanswered"
                  />
                </div>
              </section>
              <div className="meta-pair">
                <span className="font-semibold text-foreground">
                  Trade reports
                </span>
                <span className="font-mono font-semibold">
                  {summary.reported} of {summary.total} tickets
                </span>
              </div>
              {sides.map((side) => {
                const decision = summary.decisions[side];
                return (
                  <section key={side} aria-label={intentLabel(side)}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="font-semibold text-foreground">
                        {intentLabel(side)}
                      </h2>
                      <span className="text-xs text-muted">
                        {decision.total} tickets
                      </span>
                    </div>
                    <div className="breakdown-grid">
                      <BreakdownStat
                        count={decision.pass}
                        label={side === "buy" ? "passed" : "kept"}
                      />
                      <BreakdownStat
                        count={decision.thinking}
                        label="considering"
                      />
                      <BreakdownStat
                        count={decision.proceed}
                        label="intend to proceed"
                      />
                      <BreakdownStat
                        count={decision.unanswered}
                        label="unanswered"
                      />
                    </div>
                  </section>
                );
              })}
              {sides
                .filter((side) => summary.decisions[side].total > 0)
                .map((side) => {
                  const wallet = summary.evidence[side];
                  const total = summary.decisions[side].total;
                  if (wallet.unchecked === total && !wallet.reportedOnly)
                    return null;
                  const earlyCount =
                    wallet.reportedOnly + wallet.observedOnly + wallet.both;
                  return (
                    <section
                      key={side}
                      aria-label={`Wallet checks for ${intentLabel(side)}`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="font-semibold text-foreground">
                          Wallet checks ({intentLabel(side)})
                        </h2>
                        <span className="text-xs text-muted">
                          out of {total}
                        </span>
                      </div>
                      <div className="breakdown-grid">
                        <BreakdownStat
                          count={wallet.found}
                          label="with a match"
                        />
                        <BreakdownStat
                          count={wallet.none_found}
                          label="with no match"
                        />
                        <BreakdownStat
                          count={wallet.inconclusive}
                          label="inconclusive"
                        />
                        <BreakdownStat
                          count={wallet.checking}
                          label="pending or unopened"
                        />
                        <BreakdownStat
                          count={wallet.unchecked}
                          label="unchecked"
                        />
                      </div>
                      <p className="time-detail mt-2">
                        {earlyCount} of {total} tickets with early activity:{" "}
                        {wallet.reportedOnly} reported only,{" "}
                        {wallet.observedOnly} address match only, {wallet.both}{" "}
                        both.
                      </p>
                    </section>
                  );
                })}
              <section aria-label="Observed prices">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold text-foreground">
                    Observed prices ({summary.windowLabel})
                  </h2>
                  <span className="text-xs text-muted">
                    out of {summary.total}
                  </span>
                </div>
                <div className="breakdown-grid">
                  <BreakdownStat count={summary.market.higher} label="higher" />
                  <BreakdownStat count={summary.market.lower} label="lower" />
                  <BreakdownStat
                    count={summary.market.unchanged}
                    label="unchanged"
                  />
                  <BreakdownStat
                    count={summary.market.unavailable}
                    label="unavailable"
                  />
                  <BreakdownStat
                    count={summary.market.pending}
                    label="pending"
                  />
                  <BreakdownStat
                    count={summary.market.unopened}
                    label="unopened"
                  />
                </div>
              </section>
              {summary.reasons.length > 0 && (
                <section aria-label="Reasons recorded">
                  <h2 className="font-semibold text-foreground">
                    Reasons recorded
                  </h2>
                  <ul className="mt-2 space-y-2">
                    {summary.reasons.map((item) => (
                      <li
                        key={`${item.side}:${item.reason}`}
                        className="rounded-lg bg-[var(--surface-muted)] p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="meta-chip meta-chip-heat">
                              {item.side === "buy" ? "Buy" : "Sell"}
                            </span>
                            <span className="font-medium">“{item.reason}”</span>
                          </span>
                          <span className="font-mono text-xs font-semibold text-muted">
                            {item.total}{" "}
                            {item.total === 1 ? "ticket" : "tickets"}
                          </span>
                        </div>
                        <div className="meta-strip mt-2">
                          {item.pass > 0 && (
                            <span className="meta-chip bg-surface">
                              {item.pass}{" "}
                              {item.side === "buy" ? "passed" : "kept"}
                            </span>
                          )}
                          {item.thinking > 0 && (
                            <span className="meta-chip bg-surface">
                              {item.thinking} considering
                            </span>
                          )}
                          {item.proceed > 0 && (
                            <span className="meta-chip bg-surface">
                              {item.proceed} proceed
                            </span>
                          )}
                          {item.unanswered > 0 && (
                            <span className="meta-chip bg-surface">
                              {item.unanswered} unanswered
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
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
              const rowClass =
                state === "Ready to thaw"
                  ? "stub-row stub-row-ready"
                  : state === "On ice"
                    ? "stub-row stub-row-ice"
                    : "stub-row";
              return (
                <li key={ticket.id}>
                  <Link
                    href={`/tickets/${ticket.id}`}
                    prefetch={false}
                    className={rowClass}
                  >
                    <div className="min-w-0 space-y-1.5 break-words">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <strong>{ticket.name}</strong>
                        <span className="meta-chip meta-chip-mono">
                          {ticket.symbol}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="meta-chip meta-chip-heat">
                          {intentLabel(ticket.side)}
                        </span>
                        <span>{ticket.reason}</span>
                      </div>
                      <div className="meta-strip">
                        {ticket.opened &&
                          (ticket.change !== null ? (
                            <span className="meta-chip meta-chip-mono">
                              {percent(ticket.change)}
                            </span>
                          ) : (
                            <span>
                              {ticket.market === "pending"
                                ? "Price pending"
                                : "Price unavailable"}
                            </span>
                          ))}
                        {ticket.opened &&
                          ticket.change !== null &&
                          ticket.timing === "late" && (
                            <span className="meta-chip meta-chip-warn">
                              Late sample
                            </span>
                          )}
                        {ticket.opened && (
                          <span className="meta-chip">
                            {ticket.final
                              ? finalLabels[ticket.side][ticket.final]
                              : "No final decision"}
                          </span>
                        )}
                        <span className="meta-chip meta-chip-mono">
                          {durationLabels[ticket.duration]}
                        </span>
                        <span>
                          <LocalTime value={ticket.joinedAt} />
                        </span>
                        {(ticket.opened || ticket.evidence !== "unchecked") && (
                          <span className="meta-chip">
                            {ticket.opened
                              ? evidenceLabel(ticket.evidence, ticket.side)
                              : "Wallet check selected"}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="flex shrink-0 items-center gap-2">
                      <span
                        className={
                          state === "Ready to thaw" || state === "On ice"
                            ? "ticket-stamp bg-[var(--ice)]"
                            : "ticket-stamp"
                        }
                      >
                        {state}
                      </span>
                      <ArrowRight
                        size={16}
                        aria-hidden="true"
                        className="arrow-nudge hidden text-muted sm:block"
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
