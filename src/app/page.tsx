import Link from "next/link";
import { ArrowRight, Snowflake } from "lucide-react";
import { Mascot } from "@/components/mascot";
import { StartTicket } from "@/components/start-ticket";
import { actorId } from "@/server/session";
import { listTickets } from "@/server/ticket-service";
import { blindPilotOrder, sharingEnabled } from "@/server/config";
import { durations } from "@/lib/tickets";
import { address } from "@/server/market-facts";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; duration?: string }>;
}) {
  const [actor, params] = await Promise.all([actorId(), searchParams]);
  const token = address.safeParse(params.token);
  const duration = durations.find(
    (option) => String(option) === params.duration,
  );
  const tickets = actor ? await listTickets(actor) : [];
  const pilotMode = sharingEnabled() && blindPilotOrder().length > 0;
  return (
    <main className="shell home" id="main">
      <div className="hero">
        <div>
          <h1>
            Almost did something <span>stupid?</span>
          </h1>
          <p>Put that decision on ice. Give it a minute.</p>
          <section className="blind-card" aria-label="Blind Thaw">
            <div className="blind-card-head">
              <span className="font-mono text-xs font-semibold uppercase tracking-wide text-muted">
                BLIND THAW
              </span>
              <span className="text-xs text-muted">No wallet needed</span>
            </div>
            <p className="mt-2 text-sm text-foreground">
              {pilotMode
                ? "Try a real past ticket."
                : "See a recent Solana move with the outcome hidden. Call wait or act, then flip it over."}
            </p>
            <a className="action action-secondary mt-3" href="/blind">
              Try Blind Thaw <ArrowRight size={16} aria-hidden="true" />
            </a>
          </section>
        </div>
        <div className="hero-art" aria-hidden="true">
          <svg viewBox="0 0 300 220" fill="none">
            <path
              d="m16 117 89-68 165 22 14 67-86 64-164-27z"
              fill="var(--ice)"
              stroke="var(--ice-edge)"
            />
            <path
              d="m16 117 164 25 90-71-165-22zm164 25 18 60 86-64-14-67z"
              fill="var(--ice-edge)"
              opacity=".22"
            />
            <path
              d="m180 142 18 60m-18-60 90-71m-90 71L16 117m20 28 47 7m-36 5 27 4m160-10 33-26m-22 11 20-16"
              stroke="var(--ice-edge)"
              strokeLinecap="round"
            />
            <ellipse
              cx="148"
              cy="119"
              rx="52"
              ry="11"
              fill="var(--ice-edge)"
              opacity=".28"
            />
            <path
              d="m69 61 32-24 31 4m99 100 38-27M141 18v14m-7-7h14m98 22v18m-9-9h18M62 177v15m-8-8h16"
              stroke="var(--ice-edge)"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <Mascot className="hero-mascot" />
        </div>
      </div>
      <div id="freeze">
        <StartTicket
          initialToken={token.success ? token.data : undefined}
          initialDuration={duration}
        />
      </div>
      {tickets.length > 0 && (
        <section className="returning" aria-labelledby="returning-title">
          <h2 id="returning-title">Your tickets</h2>
          <ul>
            {tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link href={`/tickets/${ticket.id}`} prefetch={false}>
                  <Snowflake size={18} aria-hidden="true" />
                  <span>
                    <strong>{ticket.symbol}</strong> ·{" "}
                    {ticket.side === "buy" ? "Almost bought" : "Almost sold"}
                  </span>
                  <span className="returning-state">
                    {ticket.ready ? "Ready to thaw" : "On ice"}
                  </span>
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
