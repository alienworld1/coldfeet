import { describe, expect, it, vi } from "vitest";
import {
  defaultTelegramBotUsername,
  telegramBotUsername,
  telegramConfig,
} from "@/server/config";
import { reasonSummary } from "@/server/icebox-membership";
import {
  coinGeckoCredit,
  creditEntity,
  groupCard,
} from "@/server/telegram-cards";
import { coolArgs } from "@/server/telegram-input";
import type { IceboxView } from "@/lib/iceboxes";
import { randomUUID } from "node:crypto";

describe("Icebox projections", () => {
  it("keeps web-only Iceboxes available with incomplete Telegram settings", () => {
    vi.stubEnv(
      "TELEGRAM_BOT_TOKEN",
      "123456:TestOnly_NotARealTelegramToken_0000",
    );
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "ColdFeetFixtureBot");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "");
    try {
      expect(telegramConfig()).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("falls back to the default Slush handle when TELEGRAM_BOT_USERNAME is unset or invalid", () => {
    try {
      vi.stubEnv("TELEGRAM_BOT_USERNAME", "");
      expect(defaultTelegramBotUsername).toBe("coldfeet_slush_bot");
      expect(telegramBotUsername()).toBe("coldfeet_slush_bot");

      vi.stubEnv("TELEGRAM_BOT_USERNAME", "invalid_handle");
      expect(telegramBotUsername()).toBe("coldfeet_slush_bot");

      vi.stubEnv("TELEGRAM_BOT_USERNAME", "ColdFeetFixtureBot");
      expect(telegramBotUsername()).toBe("ColdFeetFixtureBot");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("suppresses small and inferable reason cohorts", () => {
    expect(reasonSummary([])).toBeNull();
    expect(reasonSummary([{ reason: "One", count: 4 }])).toBeNull();
    expect(
      reasonSummary([
        { reason: "One", count: 5 },
        { reason: "Two", count: 1 },
      ]),
    ).toBeNull();
    const permitted = [
      { reason: "One", count: 3 },
      { reason: "Two", count: 3 },
    ];
    expect(reasonSummary(permitted)).toEqual(permitted);
  });

  it("renders a late group result with linked attribution and a public fact allowlist", () => {
    const now = new Date().toISOString();
    const view: IceboxView = {
      name: "Fixture",
      symbol: "F",
      mint: "mint",
      pool: "pool",
      poolSide: "base",
      venue: null,
      poolCreatedAt: null,
      shareId: randomUUID(),
      duration: 300,
      startsAt: now,
      deadline: now,
      serverNow: now,
      participantCount: 6,
      reasonSummary: [{ reason: "Shared reason", count: 6 }],
      chart: { status: "pending" },
      start: {
        requestedAt: now,
        fetchedAt: now,
        providerAt: null,
        freshness: "unknown",
        price: "1",
        reserve: null,
        activity: "unknown",
        cacheControl: null,
        cacheAgeSeconds: null,
      },
      result: {
        timing: "late",
        change: "2",
        expiry: null,
        reserveChange: null,
      },
    };
    const text = groupCard({ ...view });
    expect(text).toContain("6 joined");
    expect(text).toContain("Shared reason");
    expect(text).toContain("(late sample)");
    expect(text).toContain(coinGeckoCredit);
    expect(text).not.toContain(view.shareId);
    const credit = creditEntity(text);
    expect(text.slice(credit.offset, credit.offset + credit.length)).toBe(
      "CoinGecko API",
    );
    expect(credit.url).toBe("https://www.coingecko.com/en/api/");
  });

  it("accepts names and four durations without normalizing case-sensitive mints", () => {
    expect(coolArgs("Wrapped Solana 1h")).toEqual({
      query: "Wrapped Solana",
      duration: 3600,
    });
    expect(coolArgs("So11111111111111111111111111111111111111112")).toEqual({
      query: "So11111111111111111111111111111111111111112",
      duration: 900,
    });
    expect(coolArgs("SOL 3h")).toBeNull();
    expect(coolArgs("")).toBeNull();
  });
});
