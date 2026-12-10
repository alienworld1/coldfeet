import Link from "next/link";
import { BlindThaw } from "@/components/blind-thaw";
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
  const example = await nextBlindTicket(position);
  return (
    <main className="shell ticket-page" id="main">
      <h1 className="section-heading mx-auto mb-4 max-w-lg">Blind Thaw</h1>
      {example ? (
        <BlindThaw key={example.slug} {...example} />
      ) : (
        <div className="mx-auto max-w-lg space-y-4">
          <p>No public tickets yet.</p>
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
