import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Compose } from "@/components/start-ticket";
import { IceboxCountdown } from "@/components/icebox-status";
import { LocalTime } from "@/components/ticket-paper";
import { getIcebox, iceboxTicket } from "@/server/icebox-service";
import { actorId } from "@/server/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Join an Icebox | ColdFeet" };

export default async function JoinIcebox({
  params,
}: {
  params: Promise<{ shareId: string }>;
}) {
  const id = z.uuid().safeParse((await params).shareId);
  if (!id.success) notFound();
  const [icebox, actor] = await Promise.all([getIcebox(id.data), actorId()]);
  if (!icebox) notFound();
  const member = actor ? await iceboxTicket(actor, id.data) : null;
  if (member) redirect(`/tickets/${member}`);
  const active = Date.parse(icebox.serverNow) < Date.parse(icebox.deadline);
  const { name, symbol, mint, pool, poolSide, venue, poolCreatedAt, start } =
    icebox;
  return (
    <main className="shell home" id="main">
      <Link
        className="back-link mb-4"
        href={`/iceboxes/${icebox.shareId}`}
        prefetch={false}
      >
        <ArrowLeft size={17} aria-hidden="true" /> View Icebox
      </Link>
      <div className="mb-6 max-w-[560px] rounded-xl border border-[var(--border)] bg-surface p-5">
        <h1 className="text-3xl font-bold">
          {active ? "Join the Icebox" : "This Icebox has closed"}
        </h1>
        {active && (
          <div className="mt-3">
            <IceboxCountdown
              key={icebox.serverNow}
              deadline={icebox.deadline}
              serverNow={icebox.serverNow}
            />
            <p className="time-detail mt-2">
              Ends <LocalTime value={icebox.deadline} />
            </p>
            <p className="mt-2 text-sm text-muted">
              Your private wait and any wallet check begin when you join.
            </p>
          </div>
        )}
      </div>
      {active && (
        <Compose
          mode={{ kind: "join", shareId: icebox.shareId }}
          initialDuration={icebox.duration}
          asset={{
            name,
            symbol,
            mint,
            pool,
            poolSide,
            venue,
            poolCreatedAt,
            preview: start,
          }}
        />
      )}
    </main>
  );
}
