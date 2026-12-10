"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  replayReaction,
  type ReplayReveal,
  type ReplayStart,
} from "@/lib/blind-replay";
import { money, percent } from "@/lib/format";
import { durationLabels, movement, type MarketAttempt } from "@/lib/tickets";
import { ClientError, responseJson } from "./http-client";
import { Rollercoaster } from "./rollercoaster";
import { Attribution, LocalTime, TicketPaper } from "./ticket-paper";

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
      state={revealed ? "opened" : "reflection"}
    >
      <dl className="measurements">
        <div>
          <dt>Type</dt>
          <dd>Market replay</dd>
        </div>
        <div>
          <dt>Cooldown</dt>
          <dd>{durationLabels[replay.duration]}</dd>
        </div>
        <div>
          <dt>Starting price</dt>
          <dd>{money(replay.startPrice)}</dd>
        </div>
        <div>
          <dt>Start candle</dt>
          <dd>
            <LocalTime value={replay.startCandleAt} />
          </dd>
        </div>
        {replay.priorChange !== null && replay.priorMinutes !== null && (
          <div>
            <dt>Prior {replay.priorMinutes}m</dt>
            <dd>{percent(replay.priorChange)}</dd>
          </div>
        )}
      </dl>
      {revealed ? (
        <section className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          <h3 ref={heading} tabIndex={-1} className="section-heading">
            Market result
          </h3>
          <div className="market-result">
            <p className="result-reading" role="status">
              {revealed.data.change !== null
                ? percent(revealed.data.change)
                : "Price change unavailable"}
            </p>
            <p className="time-detail mt-1">
              {direction && direction !== "unavailable" && (
                <span className="capitalize">{direction} · </span>
              )}
              OHLCV candle close
              {reaction && ` · ${reaction}`}
            </p>
            <div className="observation-grid">
              <section className="observation">
                <h4 className="label">Start candle</h4>
                <p className="reading">{money(replay.startPrice)}</p>
                <p className="time-detail mt-2">
                  <LocalTime value={replay.startCandleAt} />
                </p>
              </section>
              <section className="observation">
                <h4 className="label">Expiry candle</h4>
                <p className="reading">{money(revealed.data.expiryPrice)}</p>
                <p className="time-detail mt-2">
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
            <details className="market-details">
              <summary>Tracked pool</summary>
              <dl className="measurements">
                <div>
                  <dt>Mint</dt>
                  <dd className="break-all">{replay.asset.mint}</dd>
                </div>
                <div>
                  <dt>Pool</dt>
                  <dd className="break-all">{replay.asset.pool}</dd>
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
          <p className="time-detail mt-3">Your choice · {revealed.choice}</p>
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
          <div className="flex flex-wrap gap-2">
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
