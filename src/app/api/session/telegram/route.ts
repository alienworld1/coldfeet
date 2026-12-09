import { z } from "zod";
import { handle, json, readJson, sameOrigin } from "@/server/http";
import { RequestError } from "@/server/errors";
import { requireRate, sourceKey } from "@/server/rate-limit";
import { readSession } from "@/server/session";
import {
  accessOptions,
  credential,
  finalizeLink,
  issueConnect,
} from "@/server/telegram-identity";

export const runtime = "nodejs";

const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("issue") }),
  z.strictObject({ action: z.literal("connect"), secret: credential }),
  z.strictObject({ action: z.literal("options"), secret: credential }),
  z.strictObject({
    action: z.literal("access"),
    secret: credential,
    choice: z.enum(["open", "link", "switch"]),
  }),
]);

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const body = await readJson(request, input);
    const session = await readSession();
    await requireRate(
      "telegram_link_web",
      session?.actorId ?? sourceKey(request),
      12,
    );
    if (body.action === "options")
      return json(await accessOptions(body.secret, session));
    if (body.action === "access")
      return json(
        await finalizeLink("access", body.secret, session, body.choice),
      );
    if (!session)
      throw new RequestError(
        401,
        "NO_SESSION",
        "Start a guest session and try again.",
      );
    if (body.action === "connect")
      return json(await finalizeLink("connect", body.secret, session, "link"));
    return json(await issueConnect(session));
  });
}
