import "server-only";
import { ZodError, type ZodType } from "zod";
import { MarketError } from "./coingecko";
import { origin } from "./config";
import { RequestError } from "./errors";

const maxBodyBytes = 8_192;
export const privateHeaders = { "Cache-Control": "private, no-store" };

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: privateHeaders });
}

export async function handle(operation: () => Promise<Response>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof RequestError) {
      return json({ code: error.code, message: error.message }, error.status);
    }
    if (error instanceof ZodError) {
      console.info(JSON.stringify({ event: "validation_failed" }));
      return json(
        {
          code: "INVALID_REQUEST",
          message: "Check your details and try again.",
        },
        400,
      );
    }
    if (error instanceof MarketError) {
      return json(
        {
          code: "MARKET_UNAVAILABLE",
          message: "Couldn't load market data. Try again in a minute.",
        },
        error.code === "budget" ? 429 : 503,
      );
    }
    console.error(JSON.stringify({ event: "request_failed" }));
    return json(
      { code: "UNAVAILABLE", message: "Something went wrong. Try again." },
      503,
    );
  }
}

export function sameOrigin(request: Request) {
  if (
    request.headers.get("origin") !== origin() ||
    !["same-origin", null].includes(request.headers.get("sec-fetch-site"))
  ) {
    throw new RequestError(
      403,
      "ORIGIN_DENIED",
      "Open ColdFeet in this browser and try again.",
    );
  }
}

export async function readJson<T>(request: Request, schema: ZodType<T>) {
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    !request.body
  ) {
    throw new RequestError(415, "INVALID_REQUEST", "Expected a JSON request.");
  }
  if (Number(request.headers.get("content-length")) > maxBodyBytes) {
    throw new RequestError(
      413,
      "REQUEST_TOO_LARGE",
      "This request is too large.",
    );
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let data = "";
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel();
        throw new RequestError(
          413,
          "REQUEST_TOO_LARGE",
          "This request is too large.",
        );
      }
      data += decoder.decode(chunk.value, { stream: true });
    }
    data += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  let input: unknown;
  try {
    input = JSON.parse(data);
  } catch {
    throw new RequestError(
      400,
      "INVALID_REQUEST",
      "Check your details and try again.",
    );
  }
  return schema.parse(input);
}
