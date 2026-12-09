import { z } from "zod";
import { notFound } from "@/server/errors";
import { handle, json, readJson, sameOrigin } from "@/server/http";
import { requireRate } from "@/server/rate-limit";
import { refreshSession } from "@/server/session";
import {
  deleteTicket,
  getTicket,
  ticketAction,
  updateTicket,
} from "@/server/ticket-service";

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

export function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const parsed = z.uuid().safeParse((await params).id);
    const actor = parsed.success ? await refreshSession() : null;
    if (!parsed.success || !actor) throw notFound();
    const input = await readJson(request, ticketAction);
    await requireRate("ticket_action", actor, 24);
    return json(await updateTicket(actor, parsed.data, input));
  });
}

export function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const parsed = z.uuid().safeParse((await params).id);
    const actor = parsed.success ? await refreshSession() : null;
    if (!parsed.success || !actor) throw notFound();
    await requireRate("delete_ticket", actor, 15);
    await deleteTicket(actor, parsed.data);
    return json({ deleted: true });
  });
}
