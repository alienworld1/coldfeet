import { z } from "zod";
import { sharingEnabled } from "@/server/config";
import { notFound, RequestError } from "@/server/errors";
import { handle, privateHeaders, readJson, sameOrigin } from "@/server/http";
import { requireRate } from "@/server/rate-limit";
import { receiptData } from "@/server/receipt/receipt-data";
import { renderReceipt } from "@/server/receipt/render-receipt";
import { refreshSession } from "@/server/session";
import { receiptInput } from "@/server/sharing-input";
import { getTicket } from "@/server/ticket-service";

export const runtime = "nodejs";
export const maxDuration = 10;

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) throw notFound();
    const actor = await refreshSession();
    if (!actor) throw notFound();
    if (!sharingEnabled()) {
      throw new RequestError(
        503,
        "SHARING_UNAVAILABLE",
        "Receipt export is unavailable.",
      );
    }
    const input = await readJson(request, receiptInput);
    await requireRate("receipt", actor, 5);
    const data = receiptData(await getTicket(actor, id.data), input);
    const png = await renderReceipt(data);
    return new Response(new Uint8Array(png), {
      headers: {
        ...privateHeaders,
        "Content-Type": "image/png",
        "Content-Disposition": 'attachment; filename="coldfeet-receipt.png"',
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
