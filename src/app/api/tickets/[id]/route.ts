import { z } from "zod";
import { notFound } from "@/server/errors";
import { handle, json } from "@/server/http";
import { refreshSession } from "@/server/session";
import { getTicket } from "@/server/ticket-service";

export const runtime = "nodejs";

export function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    const parsed = z.uuid().safeParse((await params).id);
    const actor = parsed.success ? await refreshSession() : null;
    if (!parsed.success || !actor) throw notFound();
    const ticket = await getTicket(actor, parsed.data);
    if (!ticket) throw notFound();
    return json(ticket);
  });
}
