import { handle, sameOrigin } from "@/server/http";
import { ensureSession } from "@/server/session";

export const runtime = "nodejs";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    await ensureSession(request);
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "private, no-store" },
    });
  });
}
