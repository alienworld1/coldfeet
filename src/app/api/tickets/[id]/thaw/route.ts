import { z } from "zod";
import { reflectionChoices } from "@/lib/tickets";
import { notFound } from "@/server/errors";
import { handle, json, readJson, sameOrigin } from "@/server/http";
import { requireRate } from "@/server/rate-limit";
import { refreshSession } from "@/server/session";
import { thawTicket } from "@/server/ticket-service";

export const runtime = "nodejs";
const reflectionInput = z.strictObject({
  reflection: z.enum(reflectionChoices),
});

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const parsed = z.uuid().safeParse((await params).id);
    if (!parsed.success) throw notFound();
    const actor = await refreshSession();
    if (!actor) throw notFound();
    const input = await readJson(request, reflectionInput);
    await requireRate("thaw", actor, 15);
    return json(await thawTicket(actor, parsed.data, input.reflection));
  });
}
