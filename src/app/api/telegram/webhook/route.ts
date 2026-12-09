import { createHash, timingSafeEqual } from "node:crypto";
import { telegramConfig } from "@/server/config";
import { handle, json, readJson } from "@/server/http";
import { acceptTelegramUpdate } from "@/server/telegram-bot";
import { telegramUpdate } from "@/server/telegram-input";

export const runtime = "nodejs";
const digest = (value: string) => createHash("sha256").update(value).digest();

export function POST(request: Request) {
  return handle(async () => {
    const config = telegramConfig();
    const supplied = request.headers.get("x-telegram-bot-api-secret-token");
    if (
      !config ||
      !supplied ||
      !timingSafeEqual(digest(supplied), digest(config.webhookSecret))
    )
      return json({ code: "NOT_FOUND" }, 404);
    const update = await readJson(request, telegramUpdate);
    await acceptTelegramUpdate(update);
    return json({ ok: true });
  });
}
