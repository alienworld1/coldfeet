"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="shell message-page" id="main">
      <h1>Couldn&rsquo;t load ColdFeet</h1>
      <button type="button" className="action action-primary" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
