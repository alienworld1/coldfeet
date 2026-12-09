import { createHash, timingSafeEqual } from "node:crypto";
import { workerSecret } from "@/server/config";
import { runChartWorker } from "@/server/chart-worker";
import { runExpiryWorker } from "@/server/expiry-worker";
import { runWalletWorker } from "@/server/wallet-worker";
import { runTelegramWorker } from "@/server/telegram-worker";
import { handle, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
const digest = (value: string) => createHash("sha256").update(value).digest();

export function POST(request: Request) {
  return handle(async () => {
    const authorization = request.headers.get("authorization");
    if (
      !authorization ||
      !timingSafeEqual(
        digest(authorization),
        digest(`Bearer ${workerSecret()}`),
      )
    ) {
      return json({ code: "NOT_FOUND" }, 404);
    }
    const startedAt = Date.now();
    const expiry = await runExpiryWorker();
    const chart = await runChartWorker();
    const wallet = await runWalletWorker(startedAt + 17_000);
    const telegram = await runTelegramWorker();
    return json({ ...expiry, chart, wallet, telegram });
  });
}
