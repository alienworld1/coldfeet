import { z } from "zod";
import { notFound } from "@/server/errors";
import { handle, json, sameOrigin } from "@/server/http";
import { refreshSession } from "@/server/session";
import { currentMarket } from "@/server/ticket-service";

export const runtime = "nodejs";

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const parsed = z.uuid().safeParse((await params).id);
    const actor = parsed.success ? await refreshSession() : null;
    if (!parsed.success || !actor) throw notFound();
    return json(await currentMarket(actor, parsed.data));
  });
}
