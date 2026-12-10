"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  replayReaction,
  type ReplayReveal,
  type ReplayStart,
} from "@/lib/blind-replay";
import { money, percent } from "@/lib/format";
import {
  durationLabels,
  movement,
  type Candle,
  type MarketAttempt,
} from "@/lib/tickets";
import { ClientError, responseJson } from "./http-client";
import { Rollercoaster } from "./rollercoaster";
import { Attribution, LocalTime, TicketPaper } from "./ticket-paper";

function LeadUpSparkline({ candles }: { candles: Candle[] }) {
  if (candles.length < 2) return null;
  const width = 320;
  const height = 76;
  const padX = 8;
  const padY = 10;
  const firstMs = candles[0].startsAtMs;
  const lastMs = candles[candles.length - 1].startsAtMs;
  const spanMs = Math.max(60_000, lastMs - firstMs);
  const closes = candles.map((candle) => Number(candle.close));
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min;

  const toX = (ms: number) =>
    padX + ((ms - firstMs) / spanMs) * (width - padX * 2);
  const toY = (value: number) =>
    range === 0
      ? height / 2
      : padY + ((max - value) / range) * (height - padY * 2);

  const runs: { x: string; y: string }[][] = [];
  for (let index = 0; index < candles.length; index++) {
    const candle = candles[index];
    const point = {
      x: toX(candle.startsAtMs).toFixed(1),
      y: toY(Number(candle.close)).toFixed(1),
    };
    const contiguous =
      index > 0 && candle.startsAtMs - candles[index - 1].startsAtMs === 60_000;
    if (!contiguous || runs.length === 0) {
      runs.push([point]);
    } else {
      runs[runs.length - 1].push(point);
    }
  }

  const refY = toY(closes[0]).toFixed(1);
  const endX = toX(lastMs).toFixed(1);
  const endY = toY(closes[closes.length - 1]).toFixed(1);

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      className="mt-2 h-[76px] w-full"
    >
      <line
        x1={padX}
        y1={refY}
        x2={width - padX}
        y2={refY}
        stroke="var(--control-border)"
        strokeDasharray="3 3"
        strokeWidth="1"
      />
      {runs.map((run, index) =>
        run.length >= 2 ? (
          <path
            key={index}
            d={run
              .map(
                (pt, ptIndex) => `${ptIndex === 0 ? "M" : "L"}${pt.x} ${pt.y}`,
              )
              .join(" ")}
            fill="none"
            stroke="var(--focus)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <circle
            key={index}
            cx={run[0].x}
            cy={run[0].y}
            r="2"
            fill="var(--focus)"
          />
        ),
      )}
      <circle
        cx={endX}
        cy={endY}
        r="3.5"
        fill="var(--surface)"
        stroke="var(--focus)"
        strokeWidth="2"
      />
    </svg>
  );
}

export function BlindReplay({ replay }: { replay: ReplayStart }) {
  const [revealed, setRevealed] = useState<{
    data: ReplayReveal;
    choice: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const loading = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => loading.current?.abort(), []);
  useEffect(() => {
    if (revealed || expired) heading.current?.focus();
  }, [revealed, expired]);

  async function reveal(choice: string) {
    if (loading.current) return;
    const request = new AbortController();
    loading.current = request;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/blind/replay/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: replay.token }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      });
      setRevealed({
        data: await responseJson<ReplayReveal>(response),
        choice,
      });
    } catch (failure) {
      if (request.signal.aborted) return;
      if (failure instanceof ClientError && failure.code === "REPLAY_EXPIRED") {
        setExpired(true);
        return;
      }
      setError(
        failure instanceof ClientError
          ? failure.message
          : "Couldn't open this replay. Try again.",
      );
    } finally {
      loading.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  if (expired) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <h2 ref={heading} tabIndex={-1} className="section-heading">
          This replay expired.
        </h2>
        <a href="/blind" className="action action-secondary">
          Load a fresh moment
        </a>
      </div>
    );
  }

  const actionChoice = replay.side === "buy" ? "Buy now" : "Sell now";
  const direction = revealed ? movement(revealed.data.change) : null;
  const reaction = revealed ? replayReaction(revealed.data.change) : null;
  const startAttempt: MarketAttempt = {
    requestedAt: replay.startCandleAt,
    fetchedAt: replay.startCandleAt,
    providerAt: null,
    freshness: "unknown",
    price: replay.startPrice,
    reserve: null,
    activity: "unknown",
    cacheControl: null,
    cacheAgeSeconds: null,
  };
  const expiryAttempt: MarketAttempt | null =
    revealed?.data.expiryPrice && revealed.data.expiryCandleAt
      ? {
          requestedAt: revealed.data.expiryCandleAt,
          fetchedAt: revealed.data.expiryCandleAt,
          providerAt: null,
          freshness: "unknown",
          price: revealed.data.expiryPrice,
          reserve: null,
          activity: "unknown",
          cacheControl: null,
          cacheAgeSeconds: null,
        }
      : null;

  return (
    <TicketPaper
      asset={replay.asset}
      side={replay.side}
      reason={replay.prompt}
      stampText={revealed ? "Opened" : "Market replay"}
      state={revealed ? "opened" : "reflection"}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="label mb-1">Starting price</p>
          <p className="reading">{money(replay.startPrice)}</p>
          <p className="time-detail mt-1">
            <LocalTime value={replay.startCandleAt} />
          </p>
        </div>
        <span className="meta-chip meta-chip-mono">
          {durationLabels[replay.duration]} cooldown
        </span>
      </div>
      {replay.priorCandles.length >= 2 && (
        <div className="mt-4 rounded-lg bg-[var(--surface-muted)] p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs font-semibold text-muted">
            <span>Before the pause</span>
            {replay.priorChange !== null && replay.priorMinutes !== null && (
              <span className="font-mono text-foreground">
                Prior {replay.priorMinutes}m: {percent(replay.priorChange)}
              </span>
            )}
          </div>
          <LeadUpSparkline candles={replay.priorCandles} />
        </div>
      )}
      {revealed ? (
        <section className="reveal-enter mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          <h3 ref={heading} tabIndex={-1} className="section-heading">
            Market result
          </h3>
          <div className="market-result">
            <p className="result-reading" role="status">
              {revealed.data.change !== null
                ? percent(revealed.data.change)
                : "Price change unavailable"}
            </p>
            {reaction && <p className="result-wit">{reaction}</p>}
            <div className="meta-strip mt-2">
              {direction && direction !== "unavailable" && (
                <span className="meta-chip capitalize">{direction}</span>
              )}
              <span className="meta-chip">Candle close</span>
            </div>
            <div className="observation-grid">
              <section className="observation">
                <h4 className="label mb-1">Start candle</h4>
                <p className="reading">{money(replay.startPrice)}</p>
                <p className="time-detail mt-1.5">
                  <LocalTime value={replay.startCandleAt} />
                </p>
              </section>
              <section className="observation">
                <h4 className="label mb-1">Expiry candle</h4>
                <p className="reading">{money(revealed.data.expiryPrice)}</p>
                <p className="time-detail mt-1.5">
                  {revealed.data.expiryCandleAt ? (
                    <LocalTime value={revealed.data.expiryCandleAt} />
                  ) : (
                    "Unavailable"
                  )}
                </p>
              </section>
            </div>
            <Rollercoaster
              ticket={{
                chart: revealed.data.chart,
                serverNow: revealed.data.serverNow,
                deadline: replay.deadline,
                startsAt: replay.startsAt,
                start: startAttempt,
                result: {
                  timing: revealed.data.timing,
                  expiry: expiryAttempt,
                  change: revealed.data.change,
                  reserveChange: null,
                },
              }}
            />
            <details className="market-details disclosure">
              <summary>
                <span>Tracked pool</span>
                <ChevronDown
                  size={15}
                  className="disclosure-chevron"
                  aria-hidden="true"
                />
              </summary>
              <dl className="measurements pb-2">
                <div>
                  <dt>Mint</dt>
                  <dd className="break-all font-mono text-xs">
                    {replay.asset.mint}
                  </dd>
                </div>
                <div>
                  <dt>Pool</dt>
                  <dd className="break-all font-mono text-xs">
                    {replay.asset.pool}
                  </dd>
                </div>
                {replay.asset.venue && (
                  <div>
                    <dt>Venue</dt>
                    <dd>{replay.asset.venue}</dd>
                  </div>
                )}
                <div>
                  <dt>Pool side</dt>
                  <dd className="capitalize">{replay.asset.poolSide}</dd>
                </div>
                <div>
                  <dt>Source</dt>
                  <dd>CoinGecko Solana pool OHLCV</dd>
                </div>
              </dl>
            </details>
          </div>
          <div className="meta-pair mt-3">
            <span className="text-muted">Your choice</span>
            <span className="font-medium">{revealed.choice}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              className="action action-primary"
              href={`/blind?after=${replay.next}`}
            >
              Another moment
            </a>
            <Link
              className="action action-secondary"
              href={`/?token=${replay.asset.mint}&duration=${replay.duration}#freeze`}
              prefetch={false}
            >
              Put {replay.asset.symbol} on ice
            </Link>
            <Link className="text-action" href="/#freeze" prefetch={false}>
              Pick another token
            </Link>
          </div>
        </section>
      ) : (
        <section className="mt-4 space-y-3" aria-labelledby="blind-choice">
          <h3 id="blind-choice" className="section-heading">
            What would you do right here?
          </h3>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              className="action action-primary"
              disabled={busy}
              onClick={() =>
                void reveal(`Wait ${durationLabels[replay.duration]}`)
              }
            >
              Wait {durationLabels[replay.duration]}
            </button>
            <button
              type="button"
              className="action action-secondary"
              disabled={busy}
              onClick={() => void reveal(actionChoice)}
            >
              {actionChoice}
            </button>
          </div>
          {busy && (
            <p className="time-detail" role="status">
              Opening replay…
            </p>
          )}
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      <Attribution />
    </TicketPaper>
  );
}
