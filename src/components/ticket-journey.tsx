"use client";

import { ArrowLeft, ArrowRight, Snowflake } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  countdownSeconds,
  reflectionLabels,
  type MarketAttempt,
  type Reflection,
  type TicketView,
} from "@/lib/tickets";
import { clockLabel, money, percent } from "@/lib/format";
import {
  Attribution,
  LocalTime,
  MarketDetails,
  TicketPaper,
  activityLabel,
} from "./ticket-paper";
import { ClientError, responseJson } from "./http-client";

const pendingDelays = [5000, 10_000, 20_000];

export function TicketJourney({ initial }: { initial: TicketView }) {
  const [ticket, setTicket] = useState(initial);
  const [seconds, setSeconds] = useState(() =>
    countdownSeconds(initial.deadline, Date.parse(initial.serverNow)),
  );
  const [reflecting, setReflecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const sync = useRef<{ server: number; browser: number } | null>(null);
  const current = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const ticketPath = `/api/tickets/${initial.id}`;
  const opened = ticket.state === "opened";
  const pending = opened && ticket.result === null;
  const active = ticket.state === "active";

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
        return view.state === "opened" && view.result !== null;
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

  useEffect(() => () => current.current?.abort(), []);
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
    if (reflecting) heading.current?.focus();
  }, [reflecting, opened]);

  async function reveal(reflection: Reflection) {
    if (sending.current) return;
    sending.current = true;
    current.current?.abort();
    setSubmitting(true);
    setError("");
    try {
      const view = await responseJson<TicketView>(
        await fetch(`${ticketPath}/thaw`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reflection }),
          signal: AbortSignal.timeout(10_000),
        }),
      );
      accept(view);
    } catch (err) {
      setError(
        err instanceof ClientError
          ? err.message
          : "Couldn't open this ticket. Try again.",
      );
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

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
        note={active ? null : ticket.note}
        state={reflecting && !opened ? "reflection" : ticket.state}
      >
        {active && (
          <>
            <p className="label">Time left</p>
            <p role="timer" className="countdown">
              {clockLabel(seconds)}
            </p>
            <p className="time-detail">
              Ready at <LocalTime value={ticket.deadline} />
            </p>
            {seconds > 0 ? (
              <div className="waiting-copy">
                <strong>Go touch grass.</strong>
                <p>You can close this. Your ticket will be here.</p>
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
        {ticket.state === "ready" && !reflecting && (
          <>
            <h3 className="section-heading">Your wait is over.</h3>
            <p className="time-detail">
              Ended <LocalTime value={ticket.deadline} />
            </p>
            <button
              type="button"
              className="action action-primary mt-4 w-full"
              onClick={() => setReflecting(true)}
            >
              <Snowflake size={18} aria-hidden="true" /> Thaw
            </button>
          </>
        )}
        {ticket.state === "ready" && reflecting && (
          <>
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
          </>
        )}
        {ticket.state === "opened" && (
          <>
            <h3 ref={heading} tabIndex={-1} className="section-heading">
              Market result
            </h3>
            {ticket.reflection !== "skip" && (
              <p className="time-detail">
                Before opening:{" "}
                {reflectionLabels[ticket.side][ticket.reflection]}
              </p>
            )}
            <Result
              ticket={ticket}
              refresh={() => refresh(true)}
              refreshing={refreshing}
            />
          </>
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
        <Attribution />
      </TicketPaper>
    </main>
  );
}

function Result({
  ticket,
  refresh,
  refreshing,
}: {
  ticket: Extract<TicketView, { state: "opened" }>;
  refresh: () => void;
  refreshing: boolean;
}) {
  const result = ticket.result;
  const expiry = result?.expiry;
  const timingLabel =
    result &&
    {
      on_time: "On-time sample",
      late: "Sampled after the deadline",
      missing: "Expiry price unavailable",
      failed: "Expiry request failed",
    }[result.timing];
  let headline =
    result?.change != null
      ? percent(result.change)
      : "Price change unavailable";
  if (!result) headline = "Expiry sample pending";

  return (
    <div className="market-result">
      <p className="result-reading" role="status">
        {headline}
      </p>
      {result && (
        <p className="result-quality">
          {timingLabel}
          {expiry?.freshness === "stale" && " · Stale provider data"}
        </p>
      )}
      {!result && (
        <button
          type="button"
          className="text-action"
          onClick={refresh}
          disabled={refreshing}
        >
          {refreshing ? "Checking sample…" : "Refresh result"}
        </button>
      )}
      <dl className="measurements deadline">
        <div>
          <dt>Scheduled expiry</dt>
          <dd>
            <LocalTime value={ticket.deadline} />
          </dd>
        </div>
      </dl>
      <div className="observation-grid">
        <Observation heading="Start" observation={ticket.start} />
        <Observation
          heading="Expiry"
          observation={expiry ?? null}
          pending={!result}
        />
      </div>
      {result?.reserveChange != null && (
        <p className="time-detail">
          Change in tracked USD reserve{" "}
          <strong>{money(result.reserveChange)}</strong>
        </p>
      )}
      <MarketDetails asset={ticket} observation={ticket.start} />
    </div>
  );
}

function Observation({
  heading,
  observation,
  pending = false,
}: {
  heading: string;
  observation: MarketAttempt | null;
  pending?: boolean;
}) {
  return (
    <section className="observation">
      <h4 className="label">{heading}</h4>
      <p className="reading">
        {pending ? "Pending" : money(observation?.price ?? null)}
      </p>
      <dl className="measurements">
        <div>
          <dt>Fetched</dt>
          <dd>
            {observation?.fetchedAt ? (
              <LocalTime value={observation.fetchedAt} />
            ) : (
              "Unavailable"
            )}
          </dd>
        </div>
        <div>
          <dt>Provider freshness</dt>
          <dd className="capitalize">
            {observation?.freshness ?? "Unavailable"}
          </dd>
        </div>
        {observation?.providerAt && (
          <div>
            <dt>Provider timestamp</dt>
            <dd>
              <LocalTime value={observation.providerAt} />
            </dd>
          </div>
        )}
        <div>
          <dt>USD reserve</dt>
          <dd>{money(observation?.reserve ?? null)}</dd>
        </div>
        <div>
          <dt>Past hour</dt>
          <dd>{activityLabel(observation?.activity ?? "unknown")}</dd>
        </div>
      </dl>
    </section>
  );
}
