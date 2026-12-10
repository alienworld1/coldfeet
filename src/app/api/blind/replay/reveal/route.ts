import { z } from "zod";
import { revealBlindReplay } from "@/server/blind-replay";
import { handle, json, readJson, sameOrigin } from "@/server/http";
import { requireRate, sourceKey } from "@/server/rate-limit";

export const runtime = "nodejs";

const replayRevealInput = z.strictObject({
  token: z.string().min(20).max(2000),
});

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    await requireRate("blind", sourceKey(request), 30);
    const { token } = await readJson(request, replayRevealInput);
    return json(await revealBlindReplay(token));
  });
}
