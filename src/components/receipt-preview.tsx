"use client";

import { Check, ChevronDown, Copy, Download, Eye } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatTextSummary } from "@/lib/sharing";
import type { TicketView } from "@/lib/tickets";
import type { DisclosureMask } from "@/server/sharing-input";
import { ClientError, responseJson } from "./http-client";
import { DisclosureOptions, readDisclosure } from "./disclosure-options";

export function ReceiptPreview({
  ticket,
  id,
  fields,
  confess,
  marketIncluded,
}: {
  ticket: Extract<TicketView, { state: "opened" }>;
  id: string;
  fields: DisclosureMask;
  confess: boolean;
  marketIncluded: boolean;
}) {
  const [preview, setPreview] = useState<{
    url: string;
    confession: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [copiedKind, setCopiedKind] = useState<
    "standard" | "confession" | null
  >(null);
  const [error, setError] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const request = useRef<AbortController | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      request.current?.abort();
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const submitter =
      event.nativeEvent instanceof SubmitEvent
        ? event.nativeEvent.submitter
        : null;
    const confession =
      submitter instanceof HTMLButtonElement &&
      submitter.value === "confession";
    const data = new FormData(event.currentTarget);
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setPreview(null);
    setStatus("");
    setError("");
    try {
      const response = await fetch(`/api/tickets/${id}/receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: readDisclosure(data),
          kind: confession ? "confession" : "standard",
        }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12_000),
        ]),
      });
      if (!response.ok) await responseJson<never>(response);
      const blob = await response.blob();
      if (blob.type !== "image/png") throw new Error("Expected a PNG receipt");
      if (!controller.signal.aborted)
        setPreview({ url: URL.createObjectURL(blob), confession });
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(
          failure instanceof ClientError
            ? failure.message
            : "Couldn't render the receipt. Try again.",
        );
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function copySummary(kind: "standard" | "confession") {
    if (!formRef.current) return;
    setStatus("");
    setError("");
    try {
      const text = formatTextSummary(ticket, {
        fields: readDisclosure(new FormData(formRef.current)),
        kind,
        includeMarket: marketIncluded,
      });
      await navigator.clipboard.writeText(text);
      setStatus(
        kind === "confession" ? "Confession copied." : "Summary copied.",
      );
      setCopiedKind(kind);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedKind(null), 2000);
    } catch {
      setError("Couldn't copy the summary. Try again.");
    }
  }

  return (
    <details
      className="market-details disclosure"
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          request.current?.abort();
          setBusy(false);
          setPreview(null);
          setStatus("");
        }
      }}
    >
      <summary>
        <span>Receipt</span>
        <ChevronDown
          size={15}
          className="disclosure-chevron"
          aria-hidden="true"
        />
      </summary>
      <div className="mt-2 space-y-3 pb-2">
        {!marketIncluded && (
          <p className="time-detail">
            Exports your decision record without market prices.
          </p>
        )}
        <form
          ref={formRef}
          aria-label="Receipt preview options"
          method="post"
          onChange={() => {
            setPreview(null);
            setStatus("");
            setCopiedKind(null);
            setError("");
          }}
          onSubmit={(event) => void generate(event)}
        >
          <fieldset
            disabled={busy}
            className="space-y-3"
            aria-label="Receipt options"
          >
            <DisclosureOptions available={fields} />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="action action-secondary text-sm">
                <Eye size={16} aria-hidden="true" />
                Preview receipt
              </button>
              <button
                type="button"
                className="action action-secondary text-sm"
                onClick={() => void copySummary("standard")}
              >
                {copiedKind === "standard" ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <Copy size={16} aria-hidden="true" />
                )}
                Copy summary
              </button>
              {confess && (
                <>
                  <button
                    type="submit"
                    value="confession"
                    className="action action-secondary text-sm"
                  >
                    Confess &amp; Export
                  </button>
                  <button
                    type="button"
                    className="action action-secondary text-sm"
                    onClick={() => void copySummary("confession")}
                  >
                    {copiedKind === "confession" ? (
                      <Check size={16} aria-hidden="true" />
                    ) : (
                      <Copy size={16} aria-hidden="true" />
                    )}
                    Copy confession
                  </button>
                </>
              )}
            </div>
          </fieldset>
        </form>
        {busy && (
          <p className="time-detail" role="status">
            Rendering your receipt…
          </p>
        )}
        {status && (
          <p className="time-detail" role="status">
            {status}
          </p>
        )}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        {preview && (
          <div className="space-y-2.5">
            <Image
              unoptimized
              className="mx-auto h-auto w-full max-w-[360px] rounded-xl border border-[var(--border)] shadow-md"
              width={1080}
              height={1350}
              src={preview.url}
              alt={
                preview.confession
                  ? "Confession receipt preview"
                  : "Standard receipt preview"
              }
            />
            <p className="time-detail">Downloaded images can’t be recalled.</p>
            <a
              className="action action-primary"
              href={preview.url}
              download={
                preview.confession
                  ? "coldfeet-confession.png"
                  : "coldfeet-receipt.png"
              }
            >
              <Download size={16} aria-hidden="true" />
              Download PNG
            </a>
          </div>
        )}
      </div>
    </details>
  );
}
