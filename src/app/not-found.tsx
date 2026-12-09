import Link from "next/link";

export default function NotFound() {
  return (
    <main className="shell message-page" id="main">
      <h1>Ticket unavailable</h1>
      <p>Open your tickets from the browser where you froze them.</p>
      <Link className="action action-primary" href="/" prefetch={false}>
        Back to ColdFeet
      </Link>
    </main>
  );
}
