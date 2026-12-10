"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ExternalLink,
  Snowflake,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  adherenceChoices,
  countdownSeconds,
  durationLabels,
  finalChoices,
  finalLabels,
  reportChoices,
  reflectionLabels,
  type Reflection,
  type TicketView,
} from "@/lib/tickets";
import { clockLabel, money } from "@/lib/format";
import {
  Attribution,
  LocalTime,
  MarketDetails,
  TicketPaper,
} from "./ticket-paper";
import { Mascot } from "./mascot";
import { ClientError, responseJson } from "./http-client";
import type { TicketAction } from "@/server/ticket-service";
import { ConfirmAction } from "./confirm-action";
import { CurrentMarket, TicketResult } from "./ticket-market";
import { WalletEvidencePanel } from "./wallet-evidence";
import { canExportReceipt } from "@/lib/sharing";
import type { PublicationState } from "@/server/sharing-input";
import { TicketSharing } from "./ticket-sharing";

const pendingDelays = [5000, 10_000, 20_000, 30_000, 45_000, 60_000, 60_000];

function needsResultRefresh(ticket: TicketView) {
  if (ticket.state !== "opened") return false;
  const evidence = ticket.evidence;
  return (
    ticket.result === null ||
    ticket.chart.status === "pending" ||
    (evidence.status !== "unchecked" &&
      evidence.recheckAt !== null &&
      Date.parse(evidence.recheckAt) <= Date.parse(ticket.serverNow))
  );
}

export function TicketJourney({
  initial,
  publication,
  shareEnabled,
  pilot,
}: {
  initial: TicketView;
  publication: PublicationState;
  shareEnabled: boolean;
  pilot: boolean;
}) {
  const [ticket, setTicket] = useState(initial);
  const [seconds, setSeconds] = useState(() =>
    countdownSeconds(initial.deadline, Date.parse(initial.serverNow)),
  );
  const [reflecting, setReflecting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const deletedHeading = useRef<HTMLHeadingElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const savedTimer = useRef<number | null>(null);
  const sync = useRef<{ server: number; browser: number } | null>(null);
  const current = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const ticketPath = `/api/tickets/${initial.id}`;
  const opened = ticket.state === "opened";
  const pending = !deleted && needsResultRefresh(ticket);
  const walletDue =
    !deleted &&
    ticket.state === "opened" &&
    ticket.evidence.status !== "unchecked"
      ? ticket.evidence.recheckAt
      : null;
  const active = !deleted && ticket.state === "active";
  const awaitingThaw =
    ticket.state === "ready" || ticket.state === "ended_early";
  const endedEarly = ticket.endedEarlyAt !== null;
  const windowSeconds = Math.max(
    1,
    Math.round(
      (Date.parse(ticket.deadline) -
        Date.parse(ticket.icebox?.joinedAt ?? ticket.startsAt)) /
        1000,
    ),
  );
  const elapsedPct = Math.min(
    100,
    Math.max(0, ((windowSeconds - seconds) / windowSeconds) * 100),
  );

  const accept = useCallback((view: TicketView) => {
    sync.current = {
      server: Date.parse(view.serverNow),
      browser: performance.now(),
    };
    setTicket((previous) =>
      previous.state === "opened" && view.state !== "opened" ? previous : view,
    );
    setSeconds(countdownSeconds(view.deadline, Date.parse(view.serverNow)));
  }, []);

  const refresh = useCallback(
    async (manual = false) => {
      if (document.hidden || sending.current) return false;
      current.current?.abort();
      const abort = new AbortController();
      current.current = abort;
      if (manual) {
        setRefreshing(true);
        setError("");
      }
      try {
        const view = await responseJson<TicketView>(
          await fetch(ticketPath, {
            cache: "no-store",
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]),
          }),
        );
        if (!abort.signal.aborted) accept(view);
        return view.state === "opened" && !needsResultRefresh(view);
      } catch (err) {
        if (!abort.signal.aborted && manual)
          setError(
            err instanceof ClientError
              ? err.message
              : "Couldn't refresh this ticket. Try again.",
          );
        return false;
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    [accept, ticketPath],
  );

  useEffect(
    () => () => {
      current.current?.abort();
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!active) return;
    const expire = () => {
      sync.current ??= {
        server: Date.parse(initial.serverNow),
        browser: performance.now(),
      };
      const reference = sync.current;
      const next = countdownSeconds(
        initial.deadline,
        reference.server + performance.now() - reference.browser,
      );
      setSeconds(next);
      if (next === 0) {
        window.clearInterval(timer);
        void refresh(true);
      }
    };
    const timer = window.setInterval(expire, 250);
    const resume = () => {
      if (!document.hidden) void refresh();
    };
    const initialSync = window.setTimeout(resume, 0);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(initialSync);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
    };
  }, [active, initial.deadline, initial.serverNow, refresh]);

  useEffect(() => {
    if (!pending) return;
    let timer: number | undefined;
    let index = 0;
    let disposed = false;

    function queue() {
      if (disposed || document.hidden || index >= pendingDelays.length) return;
      timer = window.setTimeout(async () => {
        index++;
        const settled = await refresh();
        if (!settled) queue();
      }, pendingDelays[index]);
    }
    function onVisibility() {
      window.clearTimeout(timer);
      queue();
    }
    queue();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pending, refresh]);

  useEffect(() => {
    if (!walletDue || pending) return;
    const checkOnReturn = () => {
      if (!document.hidden && Date.now() >= Date.parse(walletDue))
        void refresh();
    };
    const timer = window.setTimeout(
      checkOnReturn,
      Math.max(0, Date.parse(walletDue) - Date.now() + 10_000),
    );
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkOnReturn);
    };
  }, [walletDue, pending, refresh]);

  useEffect(() => {
    if (reflecting) heading.current?.focus();
  }, [reflecting, opened]);

  useEffect(() => {
    if (deleted) deletedHeading.current?.focus();
  }, [deleted]);

  async function mutate(
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    data?: object,
  ) {
    if (sending.current) return;
    sending.current = true;
    current.current?.abort();
    setSubmitting(true);
    setError("");
    setSaved("");
    try {
      const response = await fetch(`${ticketPath}${path}`, {
        method,
        ...(data && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (method === "DELETE") {
        if (!response.ok) await responseJson(response);
        setDeleted(true);
      } else {
        const view = await responseJson<TicketView>(response);
        accept(view);
        if (method === "PATCH") {
          const message =
            data && "action" in data && data.action === "endEarly"
              ? view.endedEarlyAt
                ? "Wait ended early."
                : "Your wait is already over."
              : "Saved.";
          setSaved(message);
          if (savedTimer.current !== null)
            window.clearTimeout(savedTimer.current);
          savedTimer.current = window.setTimeout(() => setSaved(""), 2500);
        }
      }
    } catch (err) {
      setError(
        err instanceof ClientError
          ? err.message
          : "Couldn't confirm the change. Try again.",
      );
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  function reveal(reflection: Reflection) {
    void mutate("/thaw", "POST", { reflection });
  }

  function update(input: TicketAction) {
    void mutate("", "PATCH", input);
  }

  if (deleted)
    return (
      <main className="shell message-page" id="main">
        <h1 ref={deletedHeading} tabIndex={-1}>
          Ticket deleted
        </h1>
        <Link className="action action-primary" href="/record">
          My Record
        </Link>
      </main>
    );

  return (
    <main className="shell ticket-page" id="main">
      <Link className="back-link" href="/" prefetch={false}>
        <ArrowLeft size={17} aria-hidden="true" /> Home
      </Link>
      <h1 className="sr-only">Your ColdFeet ticket</h1>
      <TicketPaper
        asset={ticket}
        side={ticket.side}
        reason={ticket.reason}
        note={ticket.note}
        amount={ticket.amount}
        endedEarly={endedEarly}
        state={reflecting && !opened ? "reflection" : ticket.state}
      >
        {ticket.icebox && (
          <div className="mb-4 space-y-1 rounded-lg bg-[var(--surface-muted)] p-3">
            <p className="label mb-0.5">Your Icebox wait</p>
            <p className="time-detail">
              <LocalTime value={ticket.icebox.joinedAt} /> to{" "}
              <LocalTime value={ticket.endedEarlyAt ?? ticket.deadline} />
            </p>
            <p className="time-detail">
              Market observations cover the full Icebox window.
            </p>
            <Link
              className="text-action"
              href={`/iceboxes/${ticket.icebox.shareId}`}
              prefetch={false}
            >
              View shared Icebox
            </Link>
          </div>
        )}
        {active && (
          <>
            <p className="label">{durationLabels[ticket.duration]} cooldown</p>
            <p
              role="timer"
              aria-label="Time left"
              className="countdown"
              data-hours={ticket.duration >= 3600}
            >
              {clockLabel(seconds, ticket.duration >= 3600)}
            </p>
            <div className="frost-progress" aria-hidden="true">
              <div
                className="frost-progress-fill"
                style={{ width: `${elapsedPct.toFixed(1)}%` }}
              />
            </div>
            <p className="time-detail mt-3">
              Ready at <LocalTime value={ticket.deadline} />
            </p>
            {seconds > 0 ? (
              <div className="waiting-copy flex items-center gap-3">
                <Mascot pose="waiting" className="size-14 shrink-0" />
                <div>
                  <strong>Go touch grass.</strong>
                  <p>You can close this. Your ticket will be here.</p>
                </div>
              </div>
            ) : (
              <button
                className="text-action"
                type="button"
                onClick={() => refresh(true)}
                disabled={refreshing}
              >
                {refreshing ? "Checking time…" : "Check ticket"}
              </button>
            )}
          </>
        )}
        {awaitingThaw && !reflecting && (
          <>
            <div className="flex items-center gap-3">
              <Mascot pose="ready" className="size-14 shrink-0" />
              <div>
                <h3 className="section-heading">
                  {endedEarly
                    ? "You ended this wait early."
                    : "Your wait is over."}
                </h3>
                <p className="time-detail">
                  Ended{" "}
                  <LocalTime value={ticket.endedEarlyAt ?? ticket.deadline} />
                </p>
              </div>
            </div>
            <button
              type="button"
              className="action action-primary mt-4 w-full"
              onClick={() => setReflecting(true)}
            >
              <Snowflake size={18} aria-hidden="true" /> Thaw
            </button>
          </>
        )}
        {awaitingThaw && reflecting && (
          <div className="reveal-enter">
            <h3 ref={heading} tabIndex={-1} className="section-heading">
              Well? Still want it?
            </h3>
            <div className="reflection-choices">
              {(["pass", "thinking", "proceed"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className="action action-secondary"
                  disabled={submitting}
                  onClick={() => reveal(choice)}
                >
                  {reflectionLabels[ticket.side][choice]}
                </button>
              ))}
              <button
                type="button"
                className="text-action"
                disabled={submitting}
                onClick={() => reveal("skip")}
              >
                Skip to market result{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        {ticket.state === "opened" && (
          <div className="reveal-enter">
            <h3 ref={heading} tabIndex={-1} className="section-heading">
              Market result
            </h3>
            <div className="meta-pair mt-3">
              <span className="text-muted">Before opening</span>
              <span className="font-medium">
                {ticket.reflection === "skip"
                  ? "Skipped"
                  : reflectionLabels[ticket.side][ticket.reflection]}
              </span>
            </div>
            <TicketResult
              ticket={ticket}
              refresh={() => refresh(true)}
              refreshing={refreshing}
            />
            <WalletEvidencePanel
              ticket={ticket}
              refresh={() => refresh(true)}
              refreshing={refreshing}
            />
            <section className="mt-5 space-y-2.5 border-t border-[var(--border)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">What will you do?</h3>
                {saved && (
                  <span className="saved-pill" aria-hidden="true">
                    <Check size={13} /> {saved}
                  </span>
                )}
              </div>
              <div
                aria-label="Final decision"
                className="flex flex-wrap gap-2"
                role="group"
              >
                {finalChoices.map((choice) => {
                  const selected = ticket.final === choice;
                  return (
                    <button
                      key={choice}
                      className="action action-secondary text-sm"
                      type="button"
                      disabled={submitting}
                      aria-pressed={selected}
                      onClick={() => update({ action: "final", value: choice })}
                    >
                      {selected && <Check size={15} aria-hidden="true" />}
                      {finalLabels[ticket.side][choice]}
                    </button>
                  );
                })}
              </div>
              {ticket.final === "proceed" && (
                <a
                  className="action action-secondary mt-1 text-sm"
                  href="https://jup.ag/swap"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in Jupiter <ExternalLink size={15} aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              )}
            </section>
          </div>
        )}
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        {ticket.state !== "opened" && (
          <>
            <div className="starting-price">
              <span>Starting price</span>
              <strong>{money(ticket.start.price)}</strong>
            </div>
            <MarketDetails asset={ticket} observation={ticket.start} />
          </>
        )}
        {active && <CurrentMarket path={ticketPath} />}
        {ticket.icebox?.shareReason && (
          <section
            className="mt-4 border-t border-[var(--border)] pt-4"
            aria-label="Group sharing"
          >
            <p className="time-detail">
              Removing consent also removes any published reason summary. People
              may already have seen it.
            </p>
            <button
              className="text-action"
              type="button"
              disabled={submitting}
              onClick={() => update({ action: "withdrawReason" })}
            >
              Withdraw reason sharing
            </button>
          </section>
        )}
        <section className="self-report-grid" aria-label="Self-report">
          <label className="grid gap-1.5 text-sm font-semibold">
            <span>Did you stick with it?</span>
            <div className="select-wrap">
              <select
                className="select-control"
                value={ticket.adherence ?? ""}
                disabled={submitting}
                onChange={(event) =>
                  update({
                    action: "adherence",
                    value:
                      adherenceChoices.find(
                        (choice) => choice === event.target.value,
                      ) ?? null,
                  })
                }
              >
                <option value="">No answer</option>
                {adherenceChoices.map((choice) => (
                  <option
                    key={choice}
                    value={choice}
                    disabled={active && choice === "held"}
                  >
                    {choice === "held" ? "Held" : "Caved"}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                className="select-chevron"
                aria-hidden="true"
              />
            </div>
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            <span>{active ? "Report an early trade" : "Report a trade"}</span>
            <div className="select-wrap">
              <select
                className="select-control"
                value={ticket.reportedAction ?? ""}
                disabled={submitting}
                onChange={(event) =>
                  update({
                    action: "report",
                    value:
                      reportChoices.find(
                        (choice) => choice === event.target.value,
                      ) ?? null,
                  })
                }
              >
                <option value="">No report</option>
                {reportChoices.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice === "bought" ? "I bought" : "I sold"}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                className="select-chevron"
                aria-hidden="true"
              />
            </div>
          </label>
          {ticket.reportedAt && (
            <p className="time-detail sm:col-span-2">
              Reported <LocalTime value={ticket.reportedAt} />
            </p>
          )}
          {saved && !opened && (
            <div className="sm:col-span-2" aria-hidden="true">
              <span className="saved-pill">
                <Check size={13} /> {saved}
              </span>
            </div>
          )}
        </section>
        <p className="sr-only" role="status">
          {saved}
        </p>
        {ticket.state === "opened" &&
          (canExportReceipt(ticket, shareEnabled) || publication.settings) && (
            <TicketSharing
              ticket={ticket}
              enabled={shareEnabled}
              pilot={pilot}
              initialPublication={publication}
            />
          )}
        <Attribution />
      </TicketPaper>
      <div
        className={`mx-auto mt-4 flex w-full flex-wrap items-center justify-between gap-x-4 ${opened ? "max-w-[600px]" : "max-w-[440px]"}`}
      >
        {active && seconds > 0 && (
          <ConfirmAction
            label="End wait early"
            description="The wait and any wallet monitoring will end now. Your ticket stays in My Record, and market data still uses the original deadline."
            disabled={submitting}
            onConfirm={() => update({ action: "endEarly" })}
          />
        )}
        <ConfirmAction
          label="Delete ticket"
          destructive
          description="This permanently removes the ticket from My Record and any public link. Downloaded images and other copies can’t be recalled."
          disabled={submitting}
          onConfirm={() => void mutate("", "DELETE")}
        />
      </div>
    </main>
  );
}
