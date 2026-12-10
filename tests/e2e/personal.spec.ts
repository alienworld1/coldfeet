import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import historical from "../fixtures/solana-swaps.json";

const origin = process.env.LOCAL_E2E_ORIGIN;
const testDatabase = process.env.LOCAL_E2E_DATABASE_URL;
const mint = "So11111111111111111111111111111111111111112";

test.skip(
  !origin || !testDatabase,
  "Provide a localhost app and isolated _e2e database.",
);

function fixtureSettings() {
  if (!origin || !testDatabase)
    throw new Error("Missing isolated browser test settings.");
  const url = new URL(testDatabase);
  if (
    new URL(origin).hostname !== "127.0.0.1" ||
    url.hostname !== "127.0.0.1" ||
    !url.pathname.endsWith("_e2e")
  ) {
    throw new Error("Use only the dedicated local browser-test database.");
  }
  return { origin, database: testDatabase };
}

async function compose(page: Page) {
  await page.goto(fixtureSettings().origin);
  await page.getByRole("searchbox").fill(mint);
  await page
    .getByRole("button", { name: /Solana SOL/ })
    .click({ timeout: 20_000 });
  await expect(
    page.getByRole("radio", { name: "15m", exact: true }),
  ).toBeChecked();
}

test("sell ticket keeps its original window after early exit and supports deletion", async ({
  browser,
  page,
}) => {
  const { origin } = fixtureSettings();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await compose(page);
  await page.getByRole("radio", { name: "Almost sold" }).check();
  await page.getByRole("radio", { name: "It's tanking." }).check();
  await page.getByRole("radio", { name: "24h" }).check();
  await page.getByText("Private context").click();
  await page
    .getByLabel("Note (optional)")
    .fill("Private context for this sell.");
  const amount = page.getByLabel("Approximate amount in USD (optional)");
  await amount.fill("0");
  await page.getByText("Private context", { exact: true }).click();
  await page.getByRole("button", { name: "Freeze ticket" }).click();
  await expect(amount).toBeFocused();
  await expect(
    page.getByText("Enter an amount from", { exact: false }),
  ).toBeVisible();
  await amount.fill("12.34");

  const hold = page.getByRole("button", { name: "Put it on ice" });
  await hold.hover();
  await page.mouse.down();
  await expect(hold).toHaveAttribute("data-holding", "true");
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 18_000 });
  await page.mouse.up();
  await expect(page.getByRole("timer")).toHaveText(/^(23|24):\d\d:\d\d$/);

  const ticketPath = new URL(page.url()).pathname;
  const endpoint = `${origin}/api${ticketPath}`;
  const initial = await (await page.request.get(endpoint)).json();
  expect(initial).toMatchObject({
    state: "active",
    duration: 86400,
    amount: "12.34",
  });

  await page.getByRole("button", { name: "View current market" }).click();
  await expect(
    page.getByRole("heading", { name: "Current market" }),
  ).toBeVisible();
  await page.getByLabel("Report an early trade").selectOption("sold");
  await expect
    .poll(
      async () =>
        (await (await page.request.get(endpoint)).json()).reportedAction,
    )
    .toBe("sold");
  await expect(page.getByRole("timer")).toBeVisible();
  await page.getByLabel("Did you stick with it?").selectOption("caved");
  await expect
    .poll(
      async () => (await (await page.request.get(endpoint)).json()).adherence,
    )
    .toBe("caved");

  const end = page.getByRole("button", { name: "End wait early", exact: true });
  await end.click();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(end).toBeFocused();
  await end.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "End wait early" })
    .click();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByText("Ended early", { exact: true })).toBeVisible();
  const ended = await (await page.request.get(endpoint)).json();
  expect(ended).toMatchObject({
    state: "ended_early",
    deadline: initial.deadline,
    adherence: "caved",
    reportedAction: "sold",
  });
  expect(ended).not.toHaveProperty("result");
  expect(ended).not.toHaveProperty("chart");

  await page.getByRole("button", { name: "Thaw", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Market result" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "I'm keeping it." }).click();
  await expect(
    page.getByText("Chart due after the original deadline."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Intend to sell" }).click();
  const jupiter = page.getByRole("link", { name: /Open in Jupiter/ });
  await expect(jupiter).toHaveAttribute("href", "https://jup.ag/swap");
  await expect(jupiter).toHaveAttribute("target", "_blank");
  await page.reload();
  await expect(jupiter).toBeVisible();
  await expect(page.getByText("Private context for this sell.")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);

  const stranger = await browser.newContext();
  try {
    await stranger.request.post(`${origin}/api/session`, {
      headers: { Origin: origin },
    });
    expect((await stranger.request.get(endpoint)).status()).toBe(404);
    expect(
      (
        await stranger.request.delete(endpoint, { headers: { Origin: origin } })
      ).status(),
    ).toBe(404);
    expect(
      (
        await stranger.request.patch(endpoint, {
          headers: { Origin: origin },
          data: { action: "endEarly" },
        })
      ).status(),
    ).toBe(404);
  } finally {
    await stranger.close();
  }

  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "My Record" }).click();
  await expect(page.getByRole("heading", { name: "My Record" })).toBeVisible();
  await page.getByText("1 ticket", { exact: true }).click();
  const waits = page.getByRole("region", { name: "Self-reported waits" });
  await expect(waits.getByText("1 caved")).toBeVisible();
  await expect(waits.getByText("0 unanswered")).toBeVisible();
  await expect(waits.getByText("out of 1")).toBeVisible();
  const row = page.getByRole("link", { name: /Almost sold/ });
  await expect(row).toContainText("Ended early");
  await row.click();
  await page
    .getByRole("button", { name: "Delete ticket", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete ticket" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Ticket deleted" }),
  ).toBeFocused();
  expect((await page.request.get(endpoint)).status()).toBe(404);
  await page.getByRole("main").getByRole("link", { name: "My Record" }).click();
  await expect(
    page.getByText("Your tickets will show up here", { exact: false }),
  ).toBeVisible();
});

test("reload resumes at expiry and a failed chart leaves the final decision available", async ({
  page,
}) => {
  const { database, origin } = fixtureSettings();
  await compose(page);
  await page.getByRole("radio", { name: "It's pumping." }).check();
  await page.getByRole("button", { name: "Freeze ticket" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 18_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1);
  if (!id) throw new Error("Missing ticket id");
  const endpoint = `${origin}/api/tickets/${id}`;

  // Move only this isolated fixture's persisted window, without adding any runtime time controls.
  const sql = postgres(database);
  try {
    await sql.begin(async (tx) => {
      const [ticket] =
        await tx`select cooldown_id from coldfeet.participations where id = ${id}`;
      await tx`update coldfeet.cooldowns set starts_at = now() - (duration + 1) * interval '1 second',
        deadline = now() - interval '1 second' where id = ${ticket.cooldown_id}`;
      await tx`update coldfeet.jobs set state = 'complete' where cooldown_id = ${ticket.cooldown_id}`;
      await tx`insert into coldfeet.charts (cooldown_id) values (${ticket.cooldown_id})`;
      await tx`insert into coldfeet.resolutions (cooldown_id, timing) values (${ticket.cooldown_id}, 'failed')`;
    });
  } finally {
    await sql.end();
  }

  await page.reload();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await page.getByRole("button", { name: "Thaw", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Well? Still want it?" }),
  ).toBeFocused();
  const hidden = await page.request.get(endpoint);
  expect(await hidden.json()).not.toHaveProperty("result");
  await page.getByRole("button", { name: "Skip to market result" }).click();
  await expect(
    page.getByText("Couldn’t load chart.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText("Expiry request failed")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Did You Cave?" }).getByRole("status"),
  ).toHaveText("No address checked");
  await page.getByRole("button", { name: "Pass", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Pass", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Did you stick with it?").selectOption("held");
  await expect
    .poll(
      async () => (await (await page.request.get(endpoint)).json()).adherence,
    )
    .toBe("held");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Pass", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Did you stick with it?")).toHaveValue("held");
  await expect(page.getByText(/Before opening\s*Skipped/)).toBeVisible();
});

test("private wallet evidence appears after Thaw and leaves the final decision available", async ({
  browser,
  page,
}) => {
  const { origin, database } = fixtureSettings();
  const monitored = historical[0];
  const signature = monitored.rpc.transaction.signatures[0];
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await compose(page);
  await page.getByRole("radio", { name: "It's pumping." }).check();
  await page.getByText("Private context", { exact: true }).click();
  const input = page.getByLabel("Public Solana address (optional)");
  await input.fill("coldfeet.sol");
  await page.getByRole("button", { name: "Freeze ticket" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Enter a valid public Solana address."),
  ).toBeVisible();
  await input.fill(monitored.address);
  await page.getByRole("button", { name: "Freeze ticket" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 18_000 });

  const endpoint = `${origin}/api${new URL(page.url()).pathname}`;
  const id = new URL(page.url()).pathname.split("/").at(-1);
  if (!id) throw new Error("Missing ticket id");
  await page
    .getByRole("button", { name: "End wait early", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "End wait early" })
    .click();
  await page.getByRole("button", { name: "Thaw", exact: true }).click();
  const concealed = await (await page.request.get(endpoint)).text();
  expect(concealed).not.toContain(monitored.address);
  await expect(
    page.getByRole("heading", { name: "Did You Cave?" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Skip to market result" }).click();
  const panel = page.getByRole("region", { name: "Did You Cave?" });
  await expect(panel.getByText("Wallet check pending")).toBeVisible();
  await expect(panel.getByText(monitored.address)).toBeVisible();
  await page.getByRole("button", { name: "Pass", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Pass", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Did you stick with it?").selectOption("held");
  await expect
    .poll(
      async () => (await (await page.request.get(endpoint)).json()).adherence,
    )
    .toBe("held");

  // Insert an isolated reconciliation result to exercise rendering without waiting 30 minutes.
  const sql = postgres(database);
  try {
    await sql.begin(async (tx) => {
      const [scope] =
        await tx`select joined_at, ended_early_at from coldfeet.participations where id = ${id}`;
      const common = {
        firstQueriedAt: scope.ended_early_at,
        pages: 1,
        reachedEnd: true,
        candidates: 0,
        candidateSignatures: [],
        transactionsChecked: 0,
        issues: [],
        matches: [],
      };
      const confirmed = {
        ...common,
        reachedEnd: false,
        candidates: 1,
        candidateSignatures: [signature],
        transactionsChecked: 1,
        issues: ["page_limit"],
        matches: [
          {
            signature,
            blockAt: scope.joined_at,
            basis: "finalized_native_swap",
          },
        ],
      };
      await tx`update coldfeet.wallet_jobs set state = 'complete' where participation_id = ${id} and sequence in (1,2)`;
      await tx`insert into coldfeet.evidence_checks (participation_id, sequence, address, side, starts_at, ends_at, outcome, effective_outcome, correction, scan)
        values (${id}, 1, ${monitored.address}, 'buy', ${scope.joined_at}, ${scope.ended_early_at}, 'none_found', 'none_found', null, ${tx.json(common)}),
        (${id}, 2, ${monitored.address}, 'buy', ${scope.joined_at}, ${scope.ended_early_at}, 'found', 'found', 'found_on_recheck', ${tx.json(confirmed)})`;
    });
  } finally {
    await sql.end();
  }
  await panel.getByRole("button", { name: "Refresh wallet status" }).click();
  await expect(panel.getByRole("status")).toHaveText("Early purchase found");
  await expect(
    panel.getByText("You reported holding.", { exact: false }),
  ).toBeVisible();
  await expect(
    panel.getByText("Incomplete coverage", { exact: false }),
  ).toBeVisible();
  await expect(
    panel.getByRole("link", { name: /Transaction / }),
  ).toHaveAttribute("href", `https://explorer.solana.com/tx/${signature}`);
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await panel.getByText("Check history").focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("No early trade found")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 640, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(640);
  await page.evaluate(() => {
    document.documentElement.style.zoom = "";
  });

  const other = await browser.newContext();
  try {
    expect((await other.request.get(endpoint)).status()).toBe(404);
    const publicHome = await other.request.get(origin);
    expect(await publicHome.text()).not.toContain(monitored.address);
  } finally {
    await other.close();
  }
  await page.getByRole("link", { name: "My Record" }).first().click();
  await expect(
    page.getByRole("link", { name: /Early purchase found/ }),
  ).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(monitored.address);
});
