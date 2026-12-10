import { chromium, expect, test } from "@playwright/test";

const origin = process.env.LIVE_TEST_ORIGIN;
const workerSecret = process.env.LIVE_TEST_WORKER_SECRET;
const automationBypass = process.env.LIVE_TEST_VERCEL_AUTOMATION_BYPASS;
const pilotHeaders: Record<string, string> = automationBypass
  ? { "x-vercel-protection-bypass": automationBypass }
  : {};

test.skip(
  !origin || !workerSecret,
  "Provide the isolated live-market test origin and worker secret.",
);

test("guest freezes once, closes the browser, then returns and thaws", async ({
  request,
}) => {
  if (!origin || !workerSecret)
    throw new Error("Missing live-market test environment.");
  test.setTimeout(410_000);
  const browser = await chromium.launch();
  let storage;
  let ticketPath = "";
  let expectedId = "";
  let deadline = 0;
  try {
    const context = await browser.newContext({
      extraHTTPHeaders: pilotHeaders,
      viewport: { width: 320, height: 760 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(origin);
    await expect(
      page.getByRole("heading", { name: "Almost did something stupid?" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Use dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("searchbox").fill("SOL");
    const sol = page
      .getByRole("listitem")
      .filter({ hasText: "So11111111111111111111111111111111111111112" });
    await expect(sol).toHaveCount(1, { timeout: 22_000 });
    await sol.getByRole("button", { name: /Solana SOL/ }).click();
    await expect(
      page.getByRole("heading", { name: "What were you about to do?" }),
    ).toBeFocused();
    await page.getByRole("radio", { name: "It's pumping." }).check();
    await page.getByRole("radio", { name: "5m", exact: true }).check();
    await page.getByText("Private context").click();
    await page
      .getByLabel("Note (optional)")
      .fill("Take another look after five minutes.");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);

    const holdButton = page.getByRole("button", { name: "Put it on ice" });
    await holdButton.hover();
    await page.mouse.down();
    await page.mouse.up();
    await expect(
      page.getByRole("heading", { name: "What were you about to do?" }),
    ).toBeVisible();

    await page.route(
      "**/api/cooldowns",
      async (route) => {
        const response = await route.fetch();
        const data: { id?: string } = await response.json();
        expect(response.ok()).toBe(true);
        expectedId = data.id ?? "";
        await route.abort("connectionreset");
      },
      { times: 1 },
    );
    const accessibleFreeze = page.getByRole("button", {
      name: "Freeze ticket",
      exact: true,
    });
    await accessibleFreeze.focus();
    await page.keyboard.press("Enter");
    await expect(
      page
        .getByRole("form", { name: "What were you about to do?" })
        .getByRole("alert"),
    ).toContainText("Couldn't confirm your ticket.");
    await expect(page.getByLabel("Note (optional)")).toHaveValue(
      "Take another look after five minutes.",
    );
    await expect(
      page.getByRole("radio", { name: "It's pumping." }),
    ).toBeChecked();
    await accessibleFreeze.click();
    await expect(page.getByText("Go touch grass.")).toBeVisible();
    await expect(page.getByRole("timer")).toBeVisible();
    expect(expectedId).not.toBe("");
    ticketPath = `/tickets/${expectedId}`;
    expect(new URL(page.url()).pathname).toBe(ticketPath);
    const initial = await context.request.get(`${origin}/api${ticketPath}`);
    const view: { deadline: string } = await initial.json();
    deadline = Date.parse(view.deadline);
    expect(deadline - Date.now()).toBeGreaterThan(275_000);
    expect(await initial.text()).not.toContain('"result"');
    expect(
      (
        await request.get(`${origin}/api${ticketPath}`, {
          headers: pilotHeaders,
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await request.post(`${origin}/api/internal/worker`, {
          headers: pilotHeaders,
        })
      ).status(),
    ).toBe(404);
    storage = await context.storageState();
  } finally {
    await browser.close();
  }

  // In the isolated test the API harness stands in for Cron. On a managed deployment,
  // LIVE_TEST_CRON=1 leaves dispatch entirely to Supabase while the browser is closed.
  const closeTime = Date.now();
  if (process.env.LIVE_TEST_CRON === "1") {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, deadline + 22_000 - Date.now())),
    );
  } else {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, deadline + 800 - Date.now())),
    );
    await expect
      .poll(
        async () => {
          const response = await request.post(`${origin}/api/internal/worker`, {
            headers: {
              ...pilotHeaders,
              Authorization: `Bearer ${workerSecret}`,
            },
          });
          if (!response.ok()) return 0;
          const { handled }: { handled: number } = await response.json();
          return handled;
        },
        { timeout: 55_000, intervals: [1000, 2500, 5000] },
      )
      .toBeGreaterThan(0);
  }
  console.info(
    `Browser closed for ${Math.round((Date.now() - closeTime) / 1000)} seconds.`,
  );

  const returned = await chromium.launch();
  try {
    const context = await returned.newContext({
      extraHTTPHeaders: pilotHeaders,
      viewport: { width: 1440, height: 900 },
      storageState: storage,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(origin);
    await expect(
      page.getByRole("link", { name: /SOL.*Almost bought.*Ready to thaw/ }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: /SOL.*Almost bought.*Ready to thaw/ })
      .click();
    await expect(
      page.getByRole("button", { name: "Thaw", exact: true }),
    ).toBeVisible();
    const hidden = await context.request.get(`${origin}/api${ticketPath}`);
    expect(await hidden.text()).not.toContain('"result"');
    await expect(
      page.getByRole("heading", { name: "Market result" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Thaw", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Well? Still want it?" }),
    ).toBeFocused();
    await expect(
      page.getByText("Take another look after five minutes."),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Market result" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Skip to market result" }).click();
    await expect(
      page.getByRole("heading", { name: "Market result" }),
    ).toBeFocused();
    await expect(page.getByText("On-time sample")).toBeVisible({
      timeout: 40_000,
    });
    await expect(
      page.getByRole("link", { name: "Powered by CoinGecko API" }),
    ).toBeVisible();
    const opened = await context.request.get(`${origin}/api${ticketPath}`);
    const view: {
      result: {
        expiry: { fetchedAt: string; price: string; freshness: string };
      };
    } = await opened.json();
    expect(view.result.expiry.price).toBeTruthy();
    const lag = Date.parse(view.result.expiry.fetchedAt) - deadline;
    expect(lag).toBeGreaterThanOrEqual(0);
    expect(lag).toBeLessThanOrEqual(60_000);
    console.info(
      `Canonical live expiry lag ${lag} ms. Provider freshness ${view.result.expiry.freshness}.`,
    );
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Market result" }),
    ).toBeVisible();
  } finally {
    await returned.close();
  }
});
