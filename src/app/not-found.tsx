import Link from "next/link";
import { Mascot } from "@/components/mascot";

export default function NotFound() {
  return (
    <main className="shell message-page" id="main">
      <Mascot pose="missing" className="size-16" />
      <h1>Ticket unavailable</h1>
      <p className="text-muted">
        Open your tickets from the browser where you froze them.
      </p>
      <Link className="action action-primary" href="/" prefetch={false}>
        Back to ColdFeet
      </Link>
    </main>
  );
}
