"use client";

import { AlertTriangle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { money, percent } from "@/lib/format";
import { timingLabels } from "@/lib/sharing";
import {
  marketReaction,
  movement,
  type MarketAttempt,
  type TicketView,
} from "@/lib/tickets";
import { ClientError, responseJson } from "./http-client";
import { Mascot } from "./mascot";
import { Rollercoaster } from "./rollercoaster";
import { LocalTime, MarketDetails } from "./ticket-paper";

export function TicketResult({
  ticket,
  refresh,
  refreshing,
}: {
  ticket: Pick<
    Extract<TicketView, { state: "opened" }>,
    | "chart"
    | "serverNow"
    | "deadline"
    | "start"
    | "result"
    | "startsAt"
    | "mint"
    | "pool"
    | "poolSide"
    | "name"
    | "symbol"
    | "venue"
    | "poolCreatedAt"
  > & { endedEarlyAt?: string | null };
  refresh?: () => void;
  refreshing?: boolean;
}) {
  const result = ticket.result;
  const expiry = result?.expiry;
  const timingLabel = result && timingLabels[result.timing];
  const direction = result && movement(result.change);
  const wit = result ? marketReaction(result.change, result.timing) : null;
  const missingResult =
    result !== null &&
    (result.timing === "missing" || result.timing === "failed") &&
    result.change === null;
  const headline = !result
    ? "Checking expiry price…"
    : result.change === null
      ? "Price change unavailable"
      : percent(result.change);

  return (
    <div className="market-result">
      <div className={missingResult ? "flex items-start gap-3" : undefined}>
        {missingResult && (
          <Mascot pose="missing" className="mt-2 size-12 shrink-0" />
        )}
        <div className="min-w-0">
          <p className="result-reading" role="status">
            {headline}
          </p>
          {wit && <p className="result-wit">{wit}</p>}
          {result && (
            <div className="meta-strip mt-2">
              {direction !== "unavailable" && (
                <span className="meta-chip capitalize">{direction}</span>
              )}
              <span
                className={
                  result.timing === "on_time"
                    ? "meta-chip"
                    : "meta-chip meta-chip-warn"
                }
              >
                {result.timing !== "on_time" && (
                  <AlertTriangle size={12} aria-hidden="true" />
                )}
                {timingLabel}
              </span>
              {expiry?.freshness === "stale" && (
                <span className="meta-chip meta-chip-warn">
                  <AlertTriangle size={12} aria-hidden="true" />
                  Stale data
                </span>
              )}
            </div>
          )}
        </div>
      </div>
      {refresh && (!result || ticket.chart.status === "pending") && (
        <button
          type="button"
          className="text-action mt-1"
          onClick={refresh}
          disabled={refreshing}
        >
          {refreshing ? "Checking…" : "Refresh result"}
        </button>
      )}
      <dl className="measurements deadline">
        {ticket.endedEarlyAt && (
          <div>
            <dt>Wait ended early</dt>
            <dd>
              <LocalTime value={ticket.endedEarlyAt} />
            </dd>
          </div>
        )}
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
          Pool liquidity change{" "}
          <strong className="font-mono text-foreground">
            {money(result.reserveChange)}
          </strong>
        </p>
      )}
      {expiry?.activity === "inactive" && (
        <p className="time-detail mt-1">
          No activity was reported for the tracked pool in the hour before the
          expiry sample.
        </p>
      )}
      {result?.timing === "missing" && !expiry?.price && (
        <p className="time-detail mt-1">
          Any chart still shows the pool you selected.
        </p>
      )}
      <Rollercoaster ticket={ticket} />
      <MarketDetails
        asset={ticket}
        observation={ticket.start}
        expiry={expiry ?? null}
        label="Pool & sample details"
      />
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
      <h4 className="label mb-1">{heading}</h4>
      <p className="reading">
        {pending ? "Pending" : money(observation?.price ?? null)}
      </p>
      <p className="time-detail mt-1.5">
        {observation?.fetchedAt ? (
          <LocalTime value={observation.fetchedAt} />
        ) : pending ? (
          "Scheduled"
        ) : (
          "Time unavailable"
        )}
      </p>
      {(observation?.freshness === "stale" ||
        observation?.activity === "inactive") && (
        <div className="meta-strip mt-2">
          {observation.freshness === "stale" && (
            <span className="meta-chip meta-chip-warn">Stale data</span>
          )}
          {observation.activity === "inactive" && (
            <span className="meta-chip">No recent trades</span>
          )}
        </div>
      )}
    </section>
  );
}

export function CurrentMarket({ path }: { path: string }) {
  const [observation, setObservation] = useState<MarketAttempt | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function load() {
    if (request.current) return;
    const control = new AbortController();
    request.current = control;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${path}/market`, {
        method: "POST",
        signal: AbortSignal.any([control.signal, AbortSignal.timeout(8000)]),
      });
      const data = await responseJson<MarketAttempt>(response);
      if (!control.signal.aborted) setObservation(data);
    } catch (error) {
      if (!control.signal.aborted)
        setError(
          error instanceof ClientError
            ? error.message
            : "Couldn't load market data. Try again.",
        );
    } finally {
      request.current = null;
      if (!control.signal.aborted) setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="text-action"
        onClick={load}
        disabled={loading}
      >
        {loading
          ? "Checking market…"
          : observation
            ? "Refresh current market"
            : "View current market"}
      </button>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {observation && (
        <div aria-live="polite">
          <Observation heading="Current market" observation={observation} />
        </div>
      )}
    </>
  );
}
