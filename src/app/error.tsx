"use client";

import { Mascot } from "@/components/mascot";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="shell message-page" id="main">
      <Mascot pose="missing" className="size-16" />
      <h1>Couldn&rsquo;t load ColdFeet</h1>
      <p className="text-muted">Something went wrong loading this page.</p>
      <button type="button" className="action action-primary" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
