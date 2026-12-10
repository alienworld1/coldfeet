import type { CSSProperties, ReactNode } from "react";
import { LocalTime } from "./local-time";
export { LocalTime } from "./local-time";
import type { Asset, MarketAttempt, Side } from "@/lib/tickets";
import { money, shortAddress } from "@/lib/format";
import { Mascot } from "./mascot";

export function Attribution() {
  return (
    <a
      className="attribution"
      href="https://www.coingecko.com/en/api"
      rel="noreferrer"
    >
      Powered by CoinGecko API
    </a>
  );
}

export function MarketDetails({
  asset,
  observation,
}: {
  asset: Asset;
  observation: MarketAttempt;
}) {
  return (
    <details className="market-details">
      <summary>Tracked pool</summary>
      <dl className="measurements">
        <div>
          <dt>Mint</dt>
          <dd className="break-all">{asset.mint}</dd>
        </div>
        <div>
          <dt>Pool</dt>
          <dd className="break-all">{asset.pool}</dd>
        </div>
        {asset.venue && (
          <div>
            <dt>Venue</dt>
            <dd>{asset.venue}</dd>
          </div>
        )}
        <div>
          <dt>Pool side</dt>
          <dd className="capitalize">{asset.poolSide}</dd>
        </div>
        {asset.poolCreatedAt && (
          <div>
            <dt>Pool created</dt>
            <dd>
              <LocalTime value={asset.poolCreatedAt} />
            </dd>
          </div>
        )}
        <div>
          <dt>USD reserve</dt>
          <dd>{money(observation.reserve)}</dd>
        </div>
        <div>
          <dt>Past hour</dt>
          <dd>{activityLabel(observation.activity)}</dd>
        </div>
        {observation.fetchedAt && (
          <div>
            <dt>Fetched</dt>
            <dd>
              <LocalTime value={observation.fetchedAt} />
            </dd>
          </div>
        )}
        <div>
          <dt>Provider freshness</dt>
          <dd className="capitalize">{observation.freshness}</dd>
        </div>
        {observation.providerAt && (
          <div>
            <dt>Provider timestamp</dt>
            <dd>
              <LocalTime value={observation.providerAt} />
            </dd>
          </div>
        )}
      </dl>
    </details>
  );
}

export function activityLabel(activity: MarketAttempt["activity"]) {
  return {
    active: "Trades or volume reported",
    inactive: "No activity reported",
    unknown: "Activity unavailable",
  }[activity];
}

export function TicketPaper({
  asset,
  side,
  reason,
  note,
  amount,
  endedEarly,
  icebox = false,
  heat = null,
  stampText,
  state,
  children,
}: {
  asset: Asset;
  side?: Side;
  reason?: string;
  note?: string | null;
  amount?: string | null;
  endedEarly?: boolean;
  icebox?: boolean;
  heat?: number | null;
  stampText?: string;
  state: "draft" | "active" | "ready" | "opened" | "reflection" | "ended_early";
  children: ReactNode;
}) {
  const defaultStamp = endedEarly
    ? "Ended early"
    : {
        draft: "Draft",
        active: "On ice",
        ready: icebox ? "Settling" : "Ready to thaw",
        opened: icebox ? "Resolved" : "Opened",
        reflection: "Thawing",
        ended_early: "Ended early",
      }[state];
  const stamp = stampText ?? defaultStamp;
  const heated = state === "draft" && heat !== null;
  return (
    <div
      className="ticket-wrap"
      data-ticket={state}
      data-heated={heated ? "true" : undefined}
      style={
        heated
          ? ({ "--thermal-heat": String(heat) } as CSSProperties)
          : undefined
      }
    >
      <article
        className="ticket-paper"
        aria-label={icebox ? "ColdFeet Icebox" : "ColdFeet ticket"}
      >
        <header className="ticket-top">
          <span className="flex items-center gap-2">
            <Mascot small className="size-6" /> coldfeet /{" "}
            {icebox ? "Icebox" : "ticket"}
          </span>
          <span className="ticket-stamp">{stamp}</span>
        </header>
        <div className="ticket-intent">
          {side && (
            <span className="intent-label">
              {side === "buy" ? "Almost bought" : "Almost sold"}
            </span>
          )}
          <h2>
            {asset.name} <span>{asset.symbol}</span>
          </h2>
          <p className="mint">{shortAddress(asset.mint)}</p>
          {reason && <p className="ticket-reason">{reason}</p>}
          {amount && (
            <p className="time-detail mt-1">Intended amount {money(amount)}</p>
          )}
          {note && <p className="ticket-note">{note}</p>}
        </div>
        <div className="perforation" aria-hidden="true" />
        <div className="ticket-body">{children}</div>
      </article>
    </div>
  );
}
