import { handle, json, readJson, sameOrigin } from "@/server/http";
import { requireActor } from "@/server/session";
import { freezeInput, freezeTicket } from "@/server/ticket-service";

export const runtime = "nodejs";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const input = await readJson(request, freezeInput);
    return json(await freezeTicket(await requireActor(), input));
  });
}
