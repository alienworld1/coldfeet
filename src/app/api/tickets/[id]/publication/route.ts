import { z } from "zod";
import { notFound } from "@/server/errors";
import { handle, json, readJson, sameOrigin } from "@/server/http";
import { publishTicket, withdrawTicket } from "@/server/publication-service";
import { requireRate } from "@/server/rate-limit";
import { refreshSession } from "@/server/session";
import { publicationInput, withdrawalInput } from "@/server/sharing-input";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

async function owner(request: Request, { params }: Context) {
  sameOrigin(request);
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) throw notFound();
  const actor = await refreshSession();
  if (!actor) throw notFound();
  await requireRate("publication", actor, 15);
  return { actor, id: id.data };
}

export function POST(request: Request, context: Context) {
  return handle(async () => {
    const { actor, id } = await owner(request, context);
    const input = await readJson(request, publicationInput);
    return json(await publishTicket(actor, id, input));
  });
}

export function DELETE(request: Request, context: Context) {
  return handle(async () => {
    const { actor, id } = await owner(request, context);
    const { revision } = await readJson(request, withdrawalInput);
    return json(await withdrawTicket(actor, id, revision));
  });
}
