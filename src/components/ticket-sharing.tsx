"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { canExportReceipt, earlyTradeFacts } from "@/lib/sharing";
import type { TicketView } from "@/lib/tickets";
import type { DisclosureMask, PublicationState } from "@/server/sharing-input";
import { ConfirmAction } from "./confirm-action";
import { ClientError, responseJson } from "./http-client";
import { ReceiptPreview } from "./receipt-preview";
import { DisclosureOptions, readDisclosure } from "./disclosure-options";

export function TicketSharing({
  ticket,
  enabled,
  pilot,
  initialPublication,
}: {
  ticket: Extract<TicketView, { state: "opened" }>;
  enabled: boolean;
  pilot: boolean;
  initialPublication: PublicationState;
}) {
  const [sharing, setSharing] = useState(initialPublication);
  const publication = sharing.settings;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const { reported, match } = earlyTradeFacts(ticket);
  const fields: DisclosureMask = {
    note: !!ticket.note,
    amount: !!ticket.amount,
    address: ticket.evidence.status !== "unchecked",
    signature: !!match,
  };
  const path = `/api/tickets/${ticket.id}/publication`;
  const publicPath = publication ? `/open/${publication.slug}` : null;

  async function save(method: "POST" | "DELETE", data?: FormData) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const result = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: sharing.revision,
          ...(data && {
            fields: readDisclosure(data),
            blindConsent: data.has("blindConsent"),
          }),
        }),
      });
      setSharing(await responseJson<PublicationState>(result));
      setStatus(
        method === "DELETE"
          ? "Publication withdrawn."
          : publication
            ? "Publication updated."
            : "Ticket published.",
      );
    } catch (failure) {
      setError(
        failure instanceof ClientError
          ? failure.message
          : "Couldn't change publication. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save("POST", new FormData(event.currentTarget));
  }

  async function copyLink() {
    if (!publicPath) return;
    setStatus("");
    setError("");
    try {
      await navigator.clipboard.writeText(
        new URL(publicPath, location.origin).href,
      );
      setStatus("Link copied.");
    } catch {
      setError(
        "Couldn't copy the link. Open Record and copy it from the address bar.",
      );
    }
  }

  return (
    <section
      className="mt-5 space-y-3 border-t border-[var(--border)] pt-4"
      aria-labelledby="sharing-heading"
    >
      <h3 id="sharing-heading" className="font-semibold">
        Share ticket
      </h3>
      {canExportReceipt(ticket, enabled) && (
        <ReceiptPreview
          ticket={ticket}
          id={ticket.id}
          fields={fields}
          confess={reported || !!match}
          marketIncluded={enabled}
        />
      )}
      <Link
        className="text-action"
        href={`/iceboxes/new?token=${ticket.mint}&duration=${ticket.duration}`}
        prefetch={false}
      >
        Start an Icebox for {ticket.symbol}
      </Link>
      {(enabled || publication) && (
        <details className="market-details disclosure">
          <summary>
            <span className="flex items-center gap-2">
              <span>Open Record</span>
              {publication && (
                <span className="meta-chip meta-chip-ice">Published</span>
              )}
            </span>
            <ChevronDown
              size={15}
              className="disclosure-chevron"
              aria-hidden="true"
            />
          </summary>
          <div className="mt-2 space-y-2 pb-2">
            {enabled && (
              <form
                key={publication?.slug ?? "private"}
                aria-label="Publish ticket"
                method="post"
                onSubmit={publish}
                className="space-y-3"
              >
                <p className="time-detail">
                  Anyone with the link can see the token, original reason,
                  intended action, cooldown, market result and final decision.
                </p>
                <DisclosureOptions
                  available={fields}
                  defaults={publication?.fields}
                />
                {pilot && (
                  <label className="flex min-h-8 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="blindConsent"
                      defaultChecked={publication?.blindConsent ?? false}
                    />
                    Include in Blind Thaw
                  </label>
                )}
                <button
                  type="submit"
                  className="action action-secondary"
                  disabled={busy}
                >
                  {publication ? "Save publication" : "Publish ticket"}
                </button>
              </form>
            )}
            {publicPath && (
              <div className="flex flex-wrap items-center gap-x-3">
                {enabled && (
                  <>
                    <a
                      className="text-action"
                      href={publicPath}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open Record{" "}
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                    <button
                      type="button"
                      className="text-action"
                      disabled={busy}
                      onClick={() => void copyLink()}
                    >
                      Copy link
                    </button>
                  </>
                )}
                <ConfirmAction
                  label="Withdraw publication"
                  description="This removes the public link and any Blind Thaw entry. Downloaded images and other copies can’t be recalled."
                  disabled={busy}
                  onConfirm={() => void save("DELETE")}
                />
              </div>
            )}
            <p className="time-detail" role="status">
              {status}
            </p>
            {error && (
              <p className="notice" role="alert">
                {error}
              </p>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
