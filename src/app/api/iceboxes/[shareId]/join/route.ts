import { z } from "zod";
import { handle, json, readJson, sameOrigin } from "@/server/http";
import { joinIcebox } from "@/server/icebox-service";
import { requireActor } from "@/server/session";
import { joinInput } from "@/server/ticket-service";

export const runtime = "nodejs";

export function POST(
  request: Request,
  { params }: { params: Promise<{ shareId: string }> },
) {
  return handle(async () => {
    sameOrigin(request);
    const shareId = z.uuid().parse((await params).shareId);
    const input = await readJson(request, joinInput);
    return json(await joinIcebox(await requireActor(), shareId, input));
  });
}
