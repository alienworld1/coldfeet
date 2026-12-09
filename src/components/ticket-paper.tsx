import { useSyncExternalStore, type ReactNode } from "react";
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

const subscribeToClock = () => () => {};

export function LocalTime({ value }: { value: string }) {
  const localized = useSyncExternalStore(
    subscribeToClock,
    () => true,
    () => false,
  );
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
        timeZone: localized ? undefined : "UTC",
      }).format(new Date(value))}
    </time>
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
  state,
  children,
}: {
  asset: Asset;
  side: Side;
  reason?: string;
  note?: string | null;
  state: "draft" | "active" | "ready" | "opened" | "reflection";
  children: ReactNode;
}) {
  const stamp = {
    draft: "Draft",
    active: "On ice",
    ready: "Ready to thaw",
    opened: "Opened",
    reflection: "Thawing",
  }[state];
  return (
    <div className="ticket-wrap" data-ticket={state}>
      <article className="ticket-paper" aria-label="ColdFeet ticket">
        <header className="ticket-top">
          <span className="flex items-center gap-2">
            <Mascot small className="size-6" /> coldfeet / ticket
          </span>
          <span className="ticket-stamp">{stamp}</span>
        </header>
        <div className="ticket-intent">
          <span className="intent-label">
            {side === "buy" ? "Almost bought" : "Almost sold"}
          </span>
          <h2>
            {asset.name} <span>{asset.symbol}</span>
          </h2>
          <p className="mint">{shortAddress(asset.mint)}</p>
          {reason && <p className="ticket-reason">{reason}</p>}
          {note && <p className="ticket-note">{note}</p>}
        </div>
        <div className="perforation" aria-hidden="true" />
        <div className="ticket-body">{children}</div>
      </article>
    </div>
  );
}
