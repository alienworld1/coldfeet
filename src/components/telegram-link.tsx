"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ClientError, responseJson } from "./http-client";

function linkRequest<T>(body: object) {
  return fetch("/api/session/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  }).then(responseJson<T>);
}

type Choice = "open" | "link" | "switch";
type Destination = { destination: string };

function openNewSession({ destination }: Destination) {
  // A new document discards pages prefetched under the previous identity.
  window.location.replace(new URL(destination, window.location.origin));
}
type AccountOptions = { unrelated: boolean; canLink: boolean };

export function ConnectTelegram() {
  const [challenge, setChallenge] = useState<{
    url: string;
    secret: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(false);

  async function connect(finalize = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (finalize && challenge) {
        const result = await linkRequest<Destination>({
          action: "connect",
          secret: challenge.secret,
        });
        openNewSession(result);
        return;
      }
      const session = await fetch("/api/session", {
        method: "POST",
        signal: AbortSignal.timeout(8000),
      });
      if (!session.ok) await responseJson(session);
      setChallenge(await linkRequest({ action: "issue" }));
    } catch (error) {
      setMessage(
        error instanceof ClientError
          ? error.message
          : "Couldn't link Telegram. Try again.",
      );
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  return (
    <section
      className="mt-8 grid justify-items-start gap-2.5 rounded-xl border border-[var(--border)] bg-surface p-5"
      aria-labelledby="telegram-connect"
    >
      <h2 id="telegram-connect" className="font-semibold">
        Telegram
      </h2>
      {challenge ? (
        <>
          <p className="text-sm">
            Confirm in Telegram, then return here. The link expires in ten
            minutes.
          </p>
          <a
            className="action action-secondary"
            href={challenge.url}
            rel="noreferrer"
            target="_blank"
          >
            Open Telegram
          </a>
          <p className="time-detail">
            Finishing combines this browser’s record with that Telegram account.
          </p>
          <button
            type="button"
            className="action action-primary"
            disabled={busy}
            onClick={() => connect(true)}
          >
            Finish linking
          </button>
          <button
            type="button"
            className="text-action"
            disabled={busy}
            onClick={() => connect()}
          >
            Start again
          </button>
        </>
      ) : (
        <>
          <p className="time-detail">
            Link your record to recover it if you lose this browser’s session.
          </p>
          <button
            type="button"
            className="action action-secondary"
            disabled={busy}
            onClick={() => connect()}
          >
            Link Telegram
          </button>
        </>
      )}
      {message && (
        <p className="notice" role="alert">
          {message}
        </p>
      )}
    </section>
  );
}

export function TelegramAccess() {
  const [options, setOptions] = useState<AccountOptions | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const secret = useRef("");
  const pending = useRef(false);

  function receive(node: HTMLElement | null) {
    if (!node || secret.current || invalid) return;
    const capture = new CustomEvent<(value: string) => void>(
      "coldfeet:telegram-access",
      {
        detail: (value) => {
          secret.current = value;
        },
      },
    );
    document.dispatchEvent(capture);
    if (!secret.current) {
      secret.current = window.location.hash.slice(1);
      if (window.location.hash)
        history.replaceState(
          history.state,
          "",
          location.pathname + location.search,
        );
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret.current)) {
      secret.current = "";
      queueMicrotask(() => setInvalid(true));
    }
  }

  async function open(choice: Choice) {
    if (pending.current || !secret.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (choice === "open") {
        const found = await linkRequest<AccountOptions>({
          action: "options",
          secret: secret.current,
        });
        if (found.unrelated) {
          setOptions(found);
          return;
        }
      }
      const result = await linkRequest<Destination>({
        action: "access",
        secret: secret.current,
        choice,
      });
      secret.current = "";
      openNewSession(result);
    } catch (failure) {
      setError(
        failure instanceof ClientError
          ? failure.message
          : "Couldn't open your record. Try again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      ref={receive}
      className="grid justify-items-start gap-3"
      aria-labelledby="telegram-access-title"
    >
      <h1 id="telegram-access-title">Open with Telegram</h1>
      {invalid ? (
        <p>Open a new private link from the ColdFeet bot.</p>
      ) : options ? (
        <>
          <p>This browser already has a separate record.</p>
          {options.canLink && (
            <>
              <p className="time-detail">
                Link both records to keep them together under your Telegram
                account.
              </p>
              <button
                type="button"
                className="action action-primary"
                disabled={busy}
                onClick={() => open("link")}
              >
                Link records
              </button>
            </>
          )}
          <p className="time-detail">
            Switching replaces this browser’s session. A guest record without
            Telegram recovery may become inaccessible.
          </p>
          <button
            type="button"
            className="action action-secondary"
            disabled={busy}
            onClick={() => open("switch")}
          >
            Switch to Telegram record
          </button>
        </>
      ) : (
        <>
          <p>
            Use this one-time link to open your private record. Keep it to
            yourself.
          </p>
          <button
            type="button"
            className="action action-primary"
            disabled={busy}
            onClick={() => open("open")}
          >
            {busy ? "Checking link…" : "Continue"}
          </button>
        </>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <Link href="/" className="text-action" prefetch={false}>
        Home
      </Link>
    </section>
  );
}
