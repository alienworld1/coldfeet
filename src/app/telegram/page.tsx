import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ExternalLink, Users } from "lucide-react";
import { Mascot } from "@/components/mascot";
import { ConnectTelegram } from "@/components/telegram-link";
import { Attribution } from "@/components/ticket-paper";
import { telegramBotUsername, telegramConfig } from "@/server/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Slush on Telegram | ColdFeet",
  description:
    "Put a Solana trade on ice in a Telegram group or DM with @coldfeet_slush_bot.",
};

const commands = [
  {
    syntax: "/cool <token or mint> [5m|15m|1h|24h]",
    scopes: ["Group", "DM"],
    summary:
      "In a group, starts a shared Icebox (default 15m). In a DM, sends a private link to freeze a personal ticket prefilled with that token and timer. If multiple Solana tokens match a ticker or name, Slush lists up to 8 candidates with their exact mints so you pick the right one.",
    examples: ["/cool SOL 15m", "/cool DezXAZ8z... 1h"],
  },
  {
    syntax: "/record",
    scopes: ["DM"],
    summary: "Sends a private link to open My Record in your browser.",
    examples: [],
  },
  {
    syntax: "/start",
    scopes: ["DM"],
    summary: "Shows a quick command reminder.",
    examples: [],
  },
] as const;

const groupSteps = [
  {
    title: "Run /cool in the group",
    body: "Slush pins one Solana pool from CoinGecko, locks the starting price and deadline, and posts one Icebox card.",
  },
  {
    title: "Tap Join the Icebox",
    body: "Slush sends a 5-minute private link in DM so you can pick buy or sell, your reason, and an optional wallet address to monitor.",
  },
  {
    title: "Wait out the window",
    body: "When time runs out, Slush updates the group card once with the observed move and participant count. Your Thaw, wallet check, and final choice stay private.",
  },
] as const;

const privacyNotes = [
  "Group cards never show your buy or sell side, personal note, intended amount, monitored address, early trades, or final choice.",
  "Shared reasons are opt-in and only appear when at least 5 people opt in and a category has at least 3 answers.",
  "Private links from Slush work once and expire after 5 minutes.",
  "Slush runs with Telegram privacy mode on, so it only reads commands sent to it and taps on its own buttons. It never locks funds or connects a wallet.",
] as const;

export default function TelegramPage() {
  const botUsername = telegramBotUsername();
  const botUrl = `https://t.me/${botUsername}`;
  const addGroupUrl = `https://t.me/${botUsername}?startgroup=true`;
  const connectEnabled = Boolean(telegramConfig());

  return (
    <main className="shell max-w-[760px] space-y-8 pt-8 pb-16" id="main">
      <section className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-4xl font-bold tracking-tight">Meet Slush</h1>
              <span className="meta-chip meta-chip-mono meta-chip-ice">
                @{botUsername}
              </span>
            </div>
            <p className="max-w-[58ch] text-muted">
              ColdFeet&apos;s Telegram bot. Drop it in a group chat when
              everyone is yelling about a chart, or message it privately to
              freeze a ticket.
            </p>
          </div>
          <Mascot pose="default" className="size-16 shrink-0 sm:size-20" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a
            className="action action-primary"
            href={botUrl}
            rel="noreferrer"
            target="_blank"
          >
            <span>Open @{botUsername}</span>
            <ExternalLink size={16} aria-hidden="true" />
          </a>
          <a
            className="action action-secondary"
            href={addGroupUrl}
            rel="noreferrer"
            target="_blank"
          >
            <Users size={16} aria-hidden="true" />
            <span>Add Slush to a group</span>
          </a>
        </div>
      </section>

      <section aria-labelledby="slush-commands" className="space-y-3">
        <h2 id="slush-commands" className="text-2xl font-bold tracking-tight">
          Commands
        </h2>
        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-surface px-5">
          {commands.map((command) => (
            <div key={command.syntax} className="space-y-2 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="break-words font-mono text-sm font-semibold text-foreground">
                  {command.syntax}
                </code>
                <div className="flex flex-wrap gap-1.5">
                  {command.scopes.map((scope) => (
                    <span key={scope} className="meta-chip">
                      {scope}
                    </span>
                  ))}
                </div>
              </div>
              <p className="max-w-[62ch] text-sm text-muted">
                {command.summary}
              </p>
              {command.examples.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <span className="text-xs font-medium text-muted">
                    Examples:
                  </span>
                  {command.examples.map((example) => (
                    <code key={example} className="meta-chip meta-chip-mono">
                      {example}
                    </code>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="slush-groups" className="space-y-3">
        <h2 id="slush-groups" className="text-2xl font-bold tracking-tight">
          How group Iceboxes work
        </h2>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)] md:items-start">
          <ol className="space-y-3">
            {groupSteps.map((step, index) => (
              <li
                key={step.title}
                className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-surface p-4"
              >
                <span className="meta-chip meta-chip-mono meta-chip-ice mt-0.5 shrink-0">
                  {index + 1}
                </span>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-base font-semibold">{step.title}</h3>
                  <p className="text-sm text-muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <figure className="telegram-preview">
            <figcaption className="flex items-center justify-between gap-2 text-xs text-muted">
              <span className="font-semibold text-foreground">
                Group Icebox card
              </span>
              <span className="meta-chip">Example</span>
            </figcaption>
            <div className="telegram-preview-card space-y-1">
              <p className="font-mono text-xs font-semibold uppercase tracking-wide">
                <span aria-hidden="true">🧊 </span>COLDFEET / ICEBOX
              </p>
              <p className="font-semibold">SOL · 15m cooldown</p>
              <p className="text-xs text-muted">Ends 18:45 UTC · 11 joined</p>
              <p className="font-mono text-xs">Starting price: $145.20</p>
              <p className="pt-1 text-xs text-muted">
                Powered by CoinGecko API
              </p>
            </div>
            <div className="telegram-preview-buttons" aria-hidden="true">
              <span className="telegram-preview-button">Join the Icebox</span>
              <span className="telegram-preview-button">View ticket</span>
            </div>
          </figure>
        </div>
      </section>

      <section aria-labelledby="slush-privacy" className="space-y-3">
        <h2 id="slush-privacy" className="text-2xl font-bold tracking-tight">
          What stays private
        </h2>
        <ul className="space-y-2.5 rounded-xl border border-[var(--border)] bg-surface p-5 text-sm text-muted">
          {privacyNotes.map((note) => (
            <li key={note} className="flex items-start gap-2.5">
              <span
                className="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--ice-edge)]"
                aria-hidden="true"
              />
              <span className="max-w-[64ch]">{note}</span>
            </li>
          ))}
        </ul>
      </section>

      {connectEnabled && <ConnectTelegram />}

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-4">
        <Link className="text-action" href="/iceboxes" prefetch={false}>
          <span>Create a web Icebox</span>
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
        <Attribution />
      </footer>
    </main>
  );
}
