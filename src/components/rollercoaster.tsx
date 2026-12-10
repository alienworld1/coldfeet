"use client";

import dynamic from "next/dynamic";
import { money } from "@/lib/format";
import {
  summarizeRollercoaster,
  type Candle,
  type TicketView,
} from "@/lib/tickets";
import { LocalTime } from "./ticket-paper";

const PriceChart = dynamic(
  () => import("./price-chart").then((module) => module.PriceChart),
  {
    loading: () => <p className="time-detail">Loading the chart…</p>,
  },
);

function CandleReading({
  candle,
  interval,
  price,
}: {
  candle: Candle;
  interval: number;
  price: string;
}) {
  return (
    <>
      <strong>{money(price)}</strong> ·{" "}
      <LocalTime value={new Date(candle.startsAtMs).toISOString()} />
      {" to "}
      <LocalTime
        value={new Date(candle.startsAtMs + interval * 60_000).toISOString()}
      />
    </>
  );
}

export function Rollercoaster({
  ticket,
}: {
  ticket: Pick<
    Extract<TicketView, { state: "opened" }>,
    "chart" | "serverNow" | "deadline" | "start" | "result" | "startsAt"
  >;
}) {
  const { chart } = ticket;
  const summary =
    chart.status === "ready" ? summarizeRollercoaster(chart.series) : null;
  return (
    <section
      className="mt-5 space-y-2 border-t border-[var(--border)] pt-4"
      aria-label="Rollercoaster"
    >
      <h3 className="font-semibold">Rollercoaster</h3>
      {summary && <p className="text-sm font-medium">{summary}</p>}
      {chart.status === "pending" && (
        <p className="time-detail" role="status">
          {Date.parse(ticket.serverNow) < Date.parse(ticket.deadline)
            ? "Chart due after the original deadline."
            : "Chart pending."}
        </p>
      )}
      {chart.status === "failed" && (
        <p className="time-detail">
          Couldn’t load chart. See the available observations above.
        </p>
      )}
      {chart.status === "ready" && (
        <>
          <p className="time-detail">
            {chart.series.candles.length} of {chart.series.expected} complete{" "}
            {chart.series.intervalMinutes}-minute intervals observed.
            {chart.series.candles.length < chart.series.expected &&
              " Gaps may reflect quiet trading or missing coverage."}
          </p>
          {chart.series.candles.length >= 2 ? (
            <PriceChart
              series={chart.series}
              start={ticket.start}
              expiry={ticket.result?.expiry ?? null}
              startsAt={ticket.startsAt}
              deadline={ticket.deadline}
            />
          ) : (
            <p className="time-detail">Too few candles to draw a price path.</p>
          )}
          {chart.series.extrema && (
            <dl className="measurements">
              <div>
                <dt>Observed high</dt>
                <dd>
                  <CandleReading
                    interval={chart.series.intervalMinutes}
                    candle={chart.series.extrema.high}
                    price={chart.series.extrema.high.high}
                  />
                </dd>
              </div>
              <div>
                <dt>Observed low</dt>
                <dd>
                  <CandleReading
                    interval={chart.series.intervalMinutes}
                    candle={chart.series.extrema.low}
                    price={chart.series.extrema.low.low}
                  />
                </dd>
              </div>
            </dl>
          )}
          <p className="time-detail">
            Candles fetched <LocalTime value={chart.series.fetchedAt} />
          </p>
        </>
      )}
    </section>
  );
}
