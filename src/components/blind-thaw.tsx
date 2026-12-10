"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PublishedStart, PublishedTicket } from "@/lib/sharing";
import { ClientError, responseJson } from "./http-client";
import { PublishedPaper, PublishedResult } from "./published-ticket";

export function BlindThaw({
  ticket,
  slug,
  next,
}: {
  ticket: PublishedStart;
  slug: string;
  next: number | null;
}) {
  const [revealed, setRevealed] = useState<{
    ticket: PublishedTicket;
    choice: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [withdrawn, setWithdrawn] = useState(false);
  const loading = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => loading.current?.abort(), []);
  useEffect(() => {
    if (revealed || withdrawn) heading.current?.focus();
  }, [revealed, withdrawn]);

  async function reveal(choice: string) {
    if (loading.current) return;
    const request = new AbortController();
    loading.current = request;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/blind/${slug}/reveal`, {
        method: "POST",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      });
      if (response.status === 404) {
        setWithdrawn(true);
        return;
      }
      setRevealed({
        ticket: await responseJson<PublishedTicket>(response),
        choice,
      });
    } catch (failure) {
      if (!request.signal.aborted) {
        setError(
          failure instanceof ClientError
            ? failure.message
            : "Couldn't open this ticket. Try again.",
        );
      }
    } finally {
      loading.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  if (withdrawn)
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <h2 ref={heading} tabIndex={-1} className="section-heading">
          This ticket is no longer public.
        </h2>
        <a href="/blind" className="action action-secondary">
          Back to Blind Thaw
        </a>
      </div>
    );
  const proceed =
    ticket.side === "buy" ? "Proceed with buying" : "Proceed with selling";
  return (
    <PublishedPaper ticket={revealed?.ticket ?? ticket} revealed={!!revealed}>
      {revealed ? (
        <div className="reveal-enter">
          <PublishedResult
            ticket={revealed.ticket}
            heading={
              <h3 ref={heading} tabIndex={-1} className="section-heading">
                Market result
              </h3>
            }
          />
          <div className="meta-pair mt-3">
            <span className="text-muted">Your choice</span>
            <span className="font-medium">{revealed.choice}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {next !== null && (
              <a
                className="action action-primary"
                href={`/blind?after=${next}`}
              >
                Another ticket
              </a>
            )}
            <Link
              className="action action-secondary"
              href="/#freeze"
              prefetch={false}
            >
              Put your own decision on ice
            </Link>
            <a className="text-action" href={`/open/${slug}`}>
              Open Record
            </a>
          </div>
        </div>
      ) : (
        <section className="mt-4 space-y-3" aria-labelledby="blind-choice">
          <h3 id="blind-choice" className="section-heading">
            What would you have done?
          </h3>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              className="action action-primary"
              disabled={busy}
              onClick={() => void reveal("Wait")}
            >
              Wait
            </button>
            <button
              type="button"
              className="action action-secondary"
              disabled={busy}
              onClick={() => void reveal(proceed)}
            >
              {proceed}
            </button>
          </div>
          {busy && (
            <p className="time-detail" role="status">
              Opening ticket…
            </p>
          )}
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
    </PublishedPaper>
  );
}
