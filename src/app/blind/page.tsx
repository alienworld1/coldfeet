import Link from "next/link";
import { BlindReplay } from "@/components/blind-replay";
import { BlindThaw } from "@/components/blind-thaw";
import { Mascot } from "@/components/mascot";
import { nextBlindReplay } from "@/server/blind-replay";
import { blindPilotOrder, sharingEnabled } from "@/server/config";
import { nextBlindTicket } from "@/server/publication-service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Blind Thaw | ColdFeet" };

export default async function BlindPage({
  searchParams,
}: {
  searchParams: Promise<{ after?: string }>;
}) {
  const { after } = await searchParams;
  const position =
    typeof after === "string" && /^\d{1,3}$/.test(after) ? Number(after) : 0;
  const pilotMode = sharingEnabled() && blindPilotOrder().length > 0;
  if (pilotMode) {
    const example = await nextBlindTicket(position);
    return (
      <main className="shell ticket-page" id="main">
        <h1 className="section-heading mx-auto mb-4 max-w-lg">Blind Thaw</h1>
        {example ? (
          <BlindThaw key={example.slug} {...example} />
        ) : (
          <div className="mx-auto max-w-lg space-y-4 rounded-xl border border-[var(--border)] bg-surface p-6">
            <Mascot pose="missing" className="size-16" />
            <p className="text-muted">No public tickets yet.</p>
            <Link
              className="action action-primary"
              href="/#freeze"
              prefetch={false}
            >
              Put your own decision on ice
            </Link>
          </div>
        )}
      </main>
    );
  }
  const replay = await nextBlindReplay(position);
  return (
    <main className="shell ticket-page" id="main">
      <h1 className="section-heading mx-auto mb-4 max-w-lg">Blind Thaw</h1>
      {replay ? (
        <BlindReplay key={replay.token} replay={replay} />
      ) : (
        <div className="mx-auto max-w-lg space-y-4 rounded-xl border border-[var(--border)] bg-surface p-6">
          <Mascot pose="missing" className="size-16" />
          <p className="text-muted">
            Couldn&apos;t load a recent Solana market moment.
          </p>
          <div className="flex flex-wrap gap-2">
            <a className="action action-secondary" href="/blind">
              Try again
            </a>
            <Link
              className="action action-primary"
              href="/#freeze"
              prefetch={false}
            >
              Put your own decision on ice
            </Link>
          </div>
        </div>
      )}
    </main>
  );
}
