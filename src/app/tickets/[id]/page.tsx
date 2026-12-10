import { notFound } from "next/navigation";
import { z } from "zod";
import { TicketJourney } from "@/components/ticket-journey";
import { actorId } from "@/server/session";
import { getTicket } from "@/server/ticket-service";
import { pilotTicket, publicationSettings } from "@/server/publication-service";
import { sharingEnabled } from "@/server/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your ticket | ColdFeet" };

export default async function TicketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const actor = await actorId();
  if (!actor) notFound();
  const [ticket, publication] = await Promise.all([
    getTicket(actor, parsed.data),
    publicationSettings(actor, parsed.data),
  ]);
  if (!ticket) notFound();
  return (
    <TicketJourney
      initial={ticket}
      publication={publication}
      shareEnabled={sharingEnabled()}
      pilot={pilotTicket(parsed.data)}
    />
  );
}
