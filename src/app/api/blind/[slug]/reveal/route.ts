import { z } from "zod";
import { notFound } from "@/server/errors";
import { handle, json, sameOrigin } from "@/server/http";
import { revealBlindTicket } from "@/server/publication-service";
import { requireRate, sourceKey } from "@/server/rate-limit";

export const runtime = "nodejs";

export function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const slug = z.uuid().safeParse((await params).slug);
    if (!slug.success) throw notFound();
    await requireRate("blind", sourceKey(request), 30);
    return json(await revealBlindTicket(slug.data));
  });
}
