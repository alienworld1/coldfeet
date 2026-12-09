"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { IceboxView } from "@/lib/iceboxes";
import { clockLabel } from "@/lib/format";
import { countdownSeconds } from "@/lib/tickets";
import { TicketResult } from "./ticket-market";

export function IceboxCountdown({
  deadline,
  serverNow,
}: {
  deadline: string;
  serverNow: string;
}) {
  const router = useRouter();
  const [seconds, setSeconds] = useState(() =>
    countdownSeconds(deadline, Date.parse(serverNow)),
  );
  const [refreshing, startTransition] = useTransition();
  useEffect(() => {
    const baseline = performance.now();
    const later = window.setInterval(() => {
      const left = countdownSeconds(
        deadline,
        Date.parse(serverNow) + performance.now() - baseline,
      );
      setSeconds(left);
      if (left === 0) {
        window.clearInterval(later);
        router.refresh();
      }
    }, 500);
    return () => window.clearInterval(later);
  }, [deadline, router, serverNow]);
  return seconds > 0 ? (
    <p
      role="timer"
      aria-label="Time left"
      className="countdown"
      data-hours={seconds >= 3600}
    >
      {clockLabel(seconds, seconds >= 3600)}
    </p>
  ) : (
    <button
      className="text-action"
      type="button"
      disabled={refreshing}
      onClick={() => startTransition(() => router.refresh())}
    >
      Check Icebox
    </button>
  );
}

export function IceboxResult({ icebox }: { icebox: IceboxView }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  return (
    <TicketResult
      ticket={{ ...icebox, endedEarlyAt: null }}
      refreshing={refreshing}
      refresh={() => startTransition(() => router.refresh())}
    />
  );
}

export function CopyIceboxLink() {
  const [message, setMessage] = useState("");
  return (
    <>
      <button
        className="text-action"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(
              new URL(window.location.pathname, window.location.origin).href,
            );
            setMessage("Link copied.");
          } catch {
            setMessage("Copy the link from your address bar.");
          }
        }}
      >
        Copy link
      </button>
      {message && (
        <p className="time-detail" role="status">
          {message}
        </p>
      )}
    </>
  );
}
