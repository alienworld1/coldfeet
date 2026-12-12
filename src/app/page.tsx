import Link from "next/link";
import { ArrowRight, ExternalLink, Snowflake } from "lucide-react";
import { Mascot } from "@/components/mascot";
import { StartTicket } from "@/components/start-ticket";
import { actorId } from "@/server/session";
import { listTickets } from "@/server/ticket-service";
import {
  blindPilotOrder,
  sharingEnabled,
  telegramBotUsername,
} from "@/server/config";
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
  const botUsername = telegramBotUsername();
  return (
    <main className="shell home" id="main">
      <div className="home-top">
        <div className="hero-copy">
          <h1>
            Almost did something <span>stupid?</span>
          </h1>
          <p>Put that decision on ice. Give it a minute.</p>
        </div>
        <StartTicket
          lookupId="freeze"
          initialToken={token.success ? token.data : undefined}
          initialDuration={duration}
        />
        <aside className="hero-aside">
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
          <section className="blind-card" aria-label="Blind Thaw">
            <div className="blind-card-head">
              <h2 className="font-display text-base font-bold">Blind Thaw</h2>
              <span className="meta-chip">No wallet needed</span>
            </div>
            <p className="mt-2 text-sm text-muted">
              {pilotMode
                ? "Try a real past ticket before starting your own."
                : "Test your gut on a real Solana move with the outcome hidden."}
            </p>
            <a className="action action-secondary mt-3 w-full" href="/blind">
              Try a Blind Thaw <ArrowRight size={16} aria-hidden="true" />
            </a>
          </section>
        </aside>
      </div>
      {tickets.length > 0 && (
        <section className="returning" aria-labelledby="returning-title">
          <h2 id="returning-title">Your tickets</h2>
          <ul>
            {tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link
                  href={`/tickets/${ticket.id}`}
                  prefetch={false}
                  className={`stub-row ${ticket.ready ? "stub-row-ready" : "stub-row-ice"}`}
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <Snowflake
                      size={16}
                      className="shrink-0 text-muted"
                      aria-hidden="true"
                    />
                    <span className="meta-chip meta-chip-mono">
                      {ticket.symbol}
                    </span>
                    <span className="font-medium">
                      {ticket.side === "buy" ? "Almost bought" : "Almost sold"}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span
                      className={
                        ticket.ready ? "meta-chip meta-chip-ice" : "meta-chip"
                      }
                    >
                      {ticket.ready ? "Ready to thaw" : "On ice"}
                    </span>
                    <ArrowRight
                      size={16}
                      className="arrow-nudge text-muted"
                      aria-hidden="true"
                    />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="slush-card" aria-labelledby="slush-home-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="slush-home-title"
              className="font-display text-base font-bold"
            >
              Slush on Telegram
            </h2>
            <span className="meta-chip meta-chip-mono">@{botUsername}</span>
          </div>
          <span className="meta-chip">Group &amp; DM</span>
        </div>
        <p className="mt-2 text-sm text-muted">
          Add Slush to a group chat and run{" "}
          <code className="font-mono text-foreground">/cool SOL 15m</code> to
          put the whole chat on ice, or message it privately.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link
            href="/telegram"
            prefetch={false}
            className="action action-secondary text-sm"
          >
            How Slush works <ArrowRight size={16} aria-hidden="true" />
          </Link>
          <a
            href={`https://t.me/${botUsername}`}
            target="_blank"
            rel="noreferrer"
            className="text-action"
          >
            Open in Telegram <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      </section>
    </main>
  );
}
