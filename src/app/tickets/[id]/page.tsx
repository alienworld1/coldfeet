import { notFound } from "next/navigation";
import { z } from "zod";
import { TicketJourney } from "@/components/ticket-journey";
import { actorId } from "@/server/session";
import { getTicket } from "@/server/ticket-service";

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
  const ticket = await getTicket(actor, parsed.data);
  if (!ticket) notFound();
  return <TicketJourney initial={ticket} />;
}
