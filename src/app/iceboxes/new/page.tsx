import { StartTicket } from "@/components/start-ticket";
import { durations } from "@/lib/tickets";
import { address } from "@/server/market-facts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create an Icebox | ColdFeet" };

export default async function NewIcebox({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; duration?: string }>;
}) {
  const params = await searchParams;
  const token = address.safeParse(params.token);
  const duration = durations.find(
    (option) => String(option) === params.duration,
  );
  return (
    <main className="shell home" id="main">
      <div className="home-top">
        <div className="hero-copy">
          <h1>Create an Icebox</h1>
          <p>Share one cooldown. Everyone keeps their own ticket.</p>
        </div>
        <StartTicket
          shared
          initialToken={token.success ? token.data : undefined}
          initialDuration={duration}
        />
      </div>
    </main>
  );
}
