import { z } from "zod";
import { searchAssets } from "@/server/coingecko";
import { handle, json } from "@/server/http";
import { issueOffer } from "@/server/offer";
import { requireRate, sourceKey } from "@/server/rate-limit";
import { actorId } from "@/server/session";

export const runtime = "nodejs";

export function GET(request: Request) {
  return handle(async () => {
    const query = z
      .string()
      .trim()
      .min(2)
      .max(64)
      .refine((value) => !value.includes("\0"))
      .parse(new URL(request.url).searchParams.get("q"));
    await requireRate("search", (await actorId()) ?? sourceKey(request), 10);
    const assets = await searchAssets(query);
    return json({
      assets: assets.map((asset) => ({ ...asset, offer: issueOffer(asset) })),
    });
  });
}
