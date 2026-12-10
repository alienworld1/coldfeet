"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { isAddress } from "@solana/kit";
import { ArrowRight, Check, ChevronDown, Copy, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { money, percent, shortAddress } from "@/lib/format";
import {
  durationLabels,
  durations,
  reasons,
  sides,
  thermalHeat,
  validIntendedAmount,
  type Duration,
  type SearchAsset,
  type Side,
} from "@/lib/tickets";
import { Attribution, MarketDetails, TicketPaper } from "./ticket-paper";
import { HoldButton } from "./hold-button";
import { ClientError, responseJson } from "./http-client";

const QUICK_TOKENS = [
  { label: "SOL", query: "So11111111111111111111111111111111111111112" },
  { label: "JUP", query: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "BONK", query: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { label: "WIF", query: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  { label: "RAY", query: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R" },
] as const;

type SearchChoice = SearchAsset & { offer: string };
type Mode = { kind: "personal" | "create" } | { kind: "join"; shareId: string };
type SearchState = { query: string; assets?: SearchChoice[]; error?: string };

export function StartTicket({
  shared = false,
  lookupId,
  initialToken = "",
  initialDuration = 900,
}: {
  shared?: boolean;
  lookupId?: string;
  initialToken?: string;
  initialDuration?: Duration;
}) {
  const [query, setQuery] = useState(initialToken);
  const autoSelect = useRef(Boolean(initialToken));
  const [search, setSearch] = useState<SearchState>({ query: "" });
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<SearchChoice | null>(null);
  const [choosing, setChoosing] = useState(true);
  const [copiedMint, setCopiedMint] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim();
  const searching = choosing && term.length >= 2 && search.query !== term;
  const assets = search.query === term ? search.assets : undefined;
  const error = search.query === term ? search.error : undefined;

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!choosing || term.length < 2) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await responseJson<{ assets: SearchChoice[] }>(
          await fetch(`/api/tokens/search?q=${encodeURIComponent(term)}`, {
            signal: abort.signal,
          }),
        );
        if (abort.signal.aborted) return;
        setSearch({ query: term, assets: result.assets });
        if (autoSelect.current && term === initialToken) {
          const exact = result.assets.find(
            (asset) => asset.mint === initialToken,
          );
          if (exact) {
            autoSelect.current = false;
            setSelected(exact);
            setChoosing(false);
          }
        }
      } catch (error) {
        if (!abort.signal.aborted)
          setSearch({
            query: term,
            error:
              error instanceof ClientError
                ? error.message
                : "Couldn't load market data. Try again.",
          });
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [choosing, initialToken, retry, term]);

  useEffect(() => {
    if (selected && !choosing) heading.current?.focus();
  }, [selected, choosing]);

  function repeat() {
    setSearch({ query: "" });
    setRetry((value) => value + 1);
  }

  async function copyMint(mint: string) {
    try {
      await navigator.clipboard.writeText(mint);
      setCopiedMint(mint);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedMint(null), 2000);
    } catch {
      setCopiedMint(null);
    }
  }

  return (
    <>
      <section
        id={lookupId}
        className="lookup"
        aria-label="Find a Solana token"
      >
        <search>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (error || !assets) repeat();
            }}
          >
            <label className="label" htmlFor="token-query">
              Find a Solana token
            </label>
            <div className="search-field">
              <Search size={20} aria-hidden="true" />
              <input
                ref={input}
                id="token-query"
                type="search"
                name="q"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Token name, ticker or mint"
                minLength={2}
                maxLength={64}
                value={query}
                onChange={(event) => {
                  setChoosing(true);
                  setSearch({ query: "" });
                  setQuery(event.target.value);
                }}
              />
            </div>
          </form>
        </search>
        {choosing && (
          <>
            {!term && (
              <div
                className="quick-tokens"
                role="group"
                aria-label="Quick lookup"
              >
                <span className="text-xs font-semibold text-muted">
                  Quick lookup
                </span>
                {QUICK_TOKENS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="quick-token-chip"
                    onClick={() => {
                      setChoosing(true);
                      setSearch({ query: "" });
                      setQuery(item.query);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
            <div className="search-message" role="status">
              {searching && "Looking up pools…"}
              {!searching &&
                assets?.length === 0 &&
                "No token found with an active pool. Try pasting the mint address."}
              {!searching &&
                assets &&
                assets.length > 1 &&
                "Multiple matches found. Check the mint before choosing."}
            </div>
            {error && (
              <div className="notice" role="alert">
                <p>{error}</p>
                <button className="text-action" onClick={repeat}>
                  Try again
                </button>
              </div>
            )}
            {assets && assets.length > 0 && (
              <>
                <ul className="token-results">
                  {assets.map((asset) => (
                    <li key={asset.mint}>
                      <button
                        type="button"
                        className="token-select"
                        onClick={() => {
                          setSelected(asset);
                          setChoosing(false);
                        }}
                      >
                        <span className="token-mark" aria-hidden="true">
                          {asset.symbol.slice(0, 2)}
                        </span>
                        <span className="min-w-0">
                          <strong className="flex flex-wrap items-baseline gap-x-2">
                            <span>{asset.name}</span>{" "}
                            <span className="font-mono text-xs text-muted">
                              {asset.symbol}
                            </span>
                          </strong>
                          <span className="meta-strip mt-1">
                            <span className="font-mono">
                              {shortAddress(asset.mint)}
                            </span>
                            {asset.venue && (
                              <span className="meta-chip">{asset.venue}</span>
                            )}
                            <span>
                              {money(asset.preview.reserve)} liquidity
                            </span>
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="text-right">
                            <span className="quote block">
                              {money(asset.preview.price)}
                            </span>
                            {asset.change1h !== undefined && (
                              <span className="block font-mono text-xs text-muted">
                                1h {percent(asset.change1h)}
                              </span>
                            )}
                          </span>
                          <ArrowRight
                            size={16}
                            className="arrow-nudge text-muted"
                            aria-hidden="true"
                          />
                        </span>
                      </button>
                      <details className="token-address disclosure">
                        <summary>
                          <span>Full mint and pool</span>
                          <ChevronDown
                            size={15}
                            className="disclosure-chevron"
                            aria-hidden="true"
                          />
                        </summary>
                        <p>
                          Mint <code>{asset.mint}</code>{" "}
                          <button
                            type="button"
                            className="text-action ml-2"
                            onClick={() => void copyMint(asset.mint)}
                          >
                            {copiedMint === asset.mint ? (
                              <>
                                <Check size={14} aria-hidden="true" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy size={14} aria-hidden="true" /> Copy mint
                              </>
                            )}
                          </button>
                        </p>
                        <p>
                          Pool <code>{asset.pool}</code>
                        </p>
                        <p>Pool reserve {money(asset.preview.reserve)}</p>
                      </details>
                    </li>
                  ))}
                </ul>
                <Attribution />
              </>
            )}
          </>
        )}
      </section>
      {selected && (
        <Compose
          mode={{ kind: shared ? "create" : "personal" }}
          initialDuration={initialDuration}
          asset={selected}
          heading={heading}
          reselect={() => {
            setChoosing(true);
            repeat();
            input.current?.focus();
          }}
        />
      )}
    </>
  );
}

export function Compose({
  asset,
  heading,
  reselect,
  mode,
  initialDuration,
}: {
  asset: SearchAsset & { offer?: string };
  heading?: React.RefObject<HTMLHeadingElement | null>;
  reselect?: () => void;
  mode: Mode;
  initialDuration: Duration;
}) {
  const router = useRouter();
  const [side, setSide] = useState<Side>("buy");
  const [chosen, setChosen] = useState<Partial<Record<Side, string>>>({});
  const [reasonError, setReasonError] = useState(false);
  const firstReasonInput = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [monitoredAddress, setMonitoredAddress] = useState("");
  const walletInput = useRef<HTMLInputElement>(null);
  const [walletError, setWalletError] = useState(false);
  const [duration, setDuration] = useState<Duration>(initialDuration);
  const [busy, setBusy] = useState(false);
  const [shareReason, setShareReason] = useState(false);
  const [error, setError] = useState<{
    message: string;
    reselect: boolean;
  } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const context = useRef<HTMLDetailsElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const [amountError, setAmountError] = useState(false);
  const request = useRef<{ input: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const reason = chosen[side];
  const shared = mode.kind !== "personal";
  const joining = mode.kind === "join";

  async function freeze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!reason) {
      setReasonError(true);
      firstReasonInput.current?.focus();
      return;
    }
    if (amount.trim() && !validIntendedAmount(amount.trim())) {
      if (context.current) context.current.open = true;
      amountInput.current?.focus();
      setAmountError(true);
      return;
    }
    if (monitoredAddress.trim() && !isAddress(monitoredAddress.trim())) {
      if (context.current) context.current.open = true;
      walletInput.current?.focus();
      setWalletError(true);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const details = {
      side,
      reason,
      note,
      amount: amount.trim() || null,
      monitoredAddress: monitoredAddress.trim() || null,
      ...(shared && { shareReason }),
      ...(!joining && {
        offer: asset.offer,
        duration,
        ...(shared && { icebox: true }),
      }),
    };
    const input = JSON.stringify(details);
    if (request.current?.input !== input)
      request.current = { input, key: crypto.randomUUID() };
    try {
      const session = await fetch("/api/session", {
        method: "POST",
        signal: AbortSignal.timeout(8000),
      });
      if (!session.ok) await responseJson(session);
      const ticket = await responseJson<{ id: string }>(
        await fetch(
          joining ? `/api/iceboxes/${mode.shareId}/join` : "/api/cooldowns",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              joining ? details : { ...details, key: request.current.key },
            ),
            signal: AbortSignal.timeout(15_000),
          },
        ),
      );
      router.push(`/tickets/${ticket.id}`);
    } catch (err) {
      setError({
        message:
          err instanceof ClientError
            ? err.message
            : "Couldn't confirm your ticket. Your details are still here. Try again.",
        reselect: err instanceof ClientError && err.code === "RESELECT_POOL",
      });
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="compose">
      <form
        ref={form}
        onSubmit={freeze}
        className="compose-form"
        aria-labelledby="compose-title"
        noValidate
      >
        <h2 id="compose-title" tabIndex={-1} ref={heading}>
          What were you about to do?
        </h2>
        <fieldset disabled={busy}>
          <legend className="label">Intention</legend>
          <div className="segmented">
            {sides.map((option) => (
              <label className="choice" key={option}>
                <input
                  type="radio"
                  name="side"
                  checked={option === side}
                  value={option}
                  onChange={() => {
                    setSide(option);
                    setReasonError(false);
                  }}
                />
                {option === "buy" ? "Almost bought" : "Almost sold"}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend className="label">
            {side === "buy" ? "What's the rush?" : "Had enough?"}
          </legend>
          <div className="reason-choices">
            {reasons[side].map((option, index) => (
              <label className="choice" key={option}>
                <input
                  ref={index === 0 ? firstReasonInput : undefined}
                  type="radio"
                  name="reason"
                  value={option}
                  checked={option === reason}
                  aria-describedby={reasonError ? "reason-error" : undefined}
                  onChange={() => {
                    setChosen({ ...chosen, [side]: option });
                    setReasonError(false);
                  }}
                />
                {option}
              </label>
            ))}
          </div>
          {reasonError && (
            <p id="reason-error" className="notice" role="alert">
              Pick a reason first.
            </p>
          )}
        </fieldset>
        {!joining && (
          <fieldset disabled={busy}>
            <legend className="label">Cooldown</legend>
            <div className="duration-grid">
              {durations.map((option) => (
                <label className="choice" key={option}>
                  <input
                    type="radio"
                    name="duration"
                    value={option}
                    checked={duration === option}
                    onChange={() => setDuration(option)}
                  />
                  {durationLabels[option]}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {shared && (
          <fieldset disabled={busy}>
            <legend className="label">Group sharing</legend>
            <label className="choice">
              <input
                type="checkbox"
                checked={shareReason}
                aria-describedby="reason-sharing-help"
                onChange={(event) => setShareReason(event.target.checked)}
              />
              Include my reason in the group summary
            </label>
            <p id="reason-sharing-help" className="micro mt-2">
              Reasons appear together at expiry if enough people opt in. You can
              withdraw later. People may already have seen the summary.
            </p>
          </fieldset>
        )}
        <details ref={context} className="context disclosure">
          <summary>
            <span>Private context</span>
            <ChevronDown
              size={16}
              className="disclosure-chevron"
              aria-hidden="true"
            />
          </summary>
          <div className="pb-4">
            <label className="label" htmlFor="note">
              Note (optional)
            </label>
            <textarea
              id="note"
              name="note"
              rows={3}
              maxLength={500}
              placeholder="Why are you thinking about this?"
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
            <label className="label" htmlFor="amount">
              Approximate amount in USD (optional)
            </label>
            <input
              id="amount"
              name="amount"
              className="w-full rounded-lg border border-[var(--control-border)] bg-surface p-3"
              type="text"
              inputMode="decimal"
              maxLength={12}
              placeholder="e.g. 250"
              ref={amountInput}
              aria-invalid={amountError}
              aria-describedby={
                amountError ? "amount-help amount-error" : "amount-help"
              }
              value={amount}
              disabled={busy}
              onChange={(event) => {
                setAmount(event.target.value);
                setAmountError(false);
              }}
            />
            <p className="micro mt-1" id="amount-help">
              For your own context. Use up to two decimal places.
            </p>
            {amountError && (
              <p id="amount-error" className="notice" role="alert">
                Enter an amount from $0.01 to $999,999,999.99.
              </p>
            )}
            <label className="label" htmlFor="monitored-address">
              Public Solana address (optional)
            </label>
            <p className="micro mb-1" id="wallet-help">
              We’ll check this public address for early swaps. We can’t tell
              what you do elsewhere.
            </p>
            <input
              id="monitored-address"
              name="monitoredAddress"
              className="w-full rounded-lg border border-[var(--control-border)] bg-surface p-3 font-mono"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={48}
              placeholder="Paste a public Solana address"
              ref={walletInput}
              aria-invalid={walletError}
              aria-describedby={
                walletError ? "wallet-help wallet-error" : "wallet-help"
              }
              value={monitoredAddress}
              disabled={busy}
              onChange={(event) => {
                setMonitoredAddress(event.target.value);
                setWalletError(false);
              }}
            />
            {walletError && (
              <p id="wallet-error" className="notice" role="alert">
                Enter a valid public Solana address.
              </p>
            )}
          </div>
        </details>
        <div className="freeze-controls">
          <HoldButton
            disabled={busy}
            busy={busy}
            submit={() => form.current?.requestSubmit()}
          />
          <p id="hold-instructions" className="micro">
            Hold for one second or use{" "}
            {joining ? "Join Icebox" : "Freeze ticket"}.
          </p>
          <button type="submit" className="text-action" disabled={busy}>
            {busy
              ? "Putting it on ice…"
              : joining
                ? "Join Icebox"
                : "Freeze ticket"}
          </button>
          <p role="status" className="sr-only">
            {busy ? "Putting it on ice…" : ""}
          </p>
          {error && (
            <div className="notice" role="alert">
              <p>{error.message}</p>
              {error.reselect && reselect && (
                <button
                  type="button"
                  className="text-action"
                  onClick={reselect}
                >
                  Reselect token
                </button>
              )}
            </div>
          )}
        </div>
      </form>
      <TicketPaper
        asset={asset}
        side={side}
        reason={reason}
        note={note.trim()}
        amount={validIntendedAmount(amount.trim()) ? amount.trim() : null}
        heat={thermalHeat(asset.change1h)}
        state="draft"
      >
        <p className="label">
          {joining ? "Shared starting price" : "Reference price"}
        </p>
        <p className="reading">{money(asset.preview.price)}</p>
        {(asset.change1h ?? asset.change24h) !== undefined && (
          <div className="meta-strip mt-2">
            {asset.change1h !== undefined && (
              <span className="meta-chip meta-chip-mono">
                <span className="font-sans font-normal text-muted">1h</span>{" "}
                {percent(asset.change1h)}
              </span>
            )}
            {asset.change24h !== undefined && (
              <span className="meta-chip meta-chip-mono">
                <span className="font-sans font-normal text-muted">24h</span>{" "}
                {percent(asset.change24h)}
              </span>
            )}
          </div>
        )}
        <MarketDetails asset={asset} observation={asset.preview} />
        <Attribution />
      </TicketPaper>
    </section>
  );
}
