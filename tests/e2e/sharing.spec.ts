import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { sharingFixtureIds } from "../fixtures/sharing";

const origin = process.env.LOCAL_E2E_ORIGIN;
const database = process.env.LOCAL_E2E_DATABASE_URL;

test.skip(
  !origin || !database || process.env.SHARING_E2E !== "1",
  "Use a sharing-enabled localhost app with the ordered sharing fixture IDs.",
);

const privateNote = "Fixture only: keep this private.";
const withheldChange = "-12.343";
const redacted = {
  note: false,
  amount: false,
  address: false,
  signature: false,
};

test("two actors verify Blind Thaw, Open Record and both owner PNGs on the production app", async ({
  browser,
  page,
}, testInfo) => {
  if (
    !origin ||
    !database ||
    new URL(origin).hostname !== "127.0.0.1" ||
    new URL(database).hostname !== "127.0.0.1" ||
    !new URL(database).pathname.endsWith("_e2e")
  ) {
    throw new Error("Use a dedicated local _e2e database.");
  }

  const sql = postgres(database);
  const visitor = await browser.newContext({
    viewport: { width: 320, height: 880 },
    reducedMotion: "reduce",
  });
  const anonymous = await visitor.newPage();
  const clientErrors: string[] = [];
  for (const tab of [anonymous, page]) {
    tab.on("pageerror", (error) => clientErrors.push(error.message));
  }
  const windows: string[] = [];
  try {
    await page.setViewportSize({ width: 320, height: 880 });
    await anonymous.goto(origin);
    await anonymous
      .getByRole("main")
      .getByRole("link", { name: /Blind Thaw/ })
      .click();
    await expect(anonymous.getByText("No public tickets yet.")).toBeVisible();
    await expect(
      anonymous.getByRole("link", { name: "Put your own decision on ice" }),
    ).toHaveAttribute("href", "/#freeze");

    const sessions = await sql`select actor_id from coldfeet.sessions`;
    expect(
      (
        await page.request.post(`${origin}/api/session`, {
          headers: { Origin: origin },
        })
      ).ok(),
    ).toBe(true);
    const allSessions = await sql`select actor_id from coldfeet.sessions`;
    const owner = allSessions.find(
      (session) =>
        !sessions.some((prior) => session.actor_id === prior.actor_id),
    )?.actor_id;
    expect(owner).toBeTruthy();
    for (const [index, id] of sharingFixtureIds.entries()) {
      const [window] = await sql`insert into coldfeet.cooldowns
        (name, symbol, mint, pool, pool_side, starts_at, deadline)
        values (${index ? "Unavailable fixture" : "Long fixture token for a phone-sized preview"}, 'FIX',
          'So11111111111111111111111111111111111111112', '11111111111111111111111111111111', 'base',
          now() - interval '9 minutes', now() - interval '4 minutes') returning id`;
      windows.push(window.id);
      await sql`insert into coldfeet.participations (id, cooldown_id, actor_id, joined_at, side, reason, note, amount)
        values (${id}, ${window.id}, ${owner}, now() - interval '9 minutes', 'buy', 'Fixture reason', ${privateNote}, 412.73)`;
      await sql`insert into coldfeet.observations (cooldown_id, attempt, phase, requested_at, fetched_at, freshness, price, activity)
        values (${window.id}, 0, 'start', now() - interval '9 minutes', now() - interval '9 minutes', 'unknown', 100, 'unknown')`;
      const [expiry] =
        await sql`insert into coldfeet.observations (cooldown_id, attempt, phase, requested_at, fetched_at, freshness, price, activity)
        values (${window.id}, 1, 'expiry', now() - interval '3 minutes', now() - interval '3 minutes', 'unknown',
          ${index ? null : "87.657"}, 'unknown') returning id`;
      await sql`insert into coldfeet.resolutions (cooldown_id, observation_id, timing, change)
        values (${window.id}, ${expiry.id}, ${index ? "missing" : "late"}, ${index ? null : withheldChange})`;
      await sql`insert into coldfeet.decisions (participation_id, reflection, revealed_at, final, adherence)
        values (${id}, 'skip', now(), 'proceed', 'caved')`;
      await sql`insert into coldfeet.jobs (cooldown_id, kind, state, run_at)
        values (${window.id}, 'chart', 'complete', now())`;
    }

    const first = `${origin}/api/tickets/${sharingFixtureIds[0]}`;
    const second = `${origin}/api/tickets/${sharingFixtureIds[1]}`;
    expect(
      (
        await anonymous.request.post(`${origin}/api/session`, {
          headers: { Origin: origin },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await anonymous.request.post(`${first}/receipt`, {
          headers: { Origin: origin },
          data: { fields: redacted, kind: "standard" },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await anonymous.request.delete(`${first}/publication`, {
          headers: { Origin: origin },
          data: { revision: null },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await anonymous.request.post(`${first}/publication`, {
          headers: { Origin: origin },
          data: { fields: redacted, blindConsent: true, revision: null },
        })
      ).status(),
    ).toBe(404);

    await visitor.clearCookies();
    await page.goto(`${origin}/record`);
    await page.getByRole("link", { name: /Long fixture token/ }).click();
    const sharing = page.getByRole("region", { name: "Share ticket" });
    await sharing.getByText("Receipt", { exact: true }).click();
    const preview = sharing.getByRole("form", {
      name: "Receipt preview options",
    });
    await expect(
      preview.getByRole("checkbox", { name: "Personal note" }),
    ).not.toBeChecked();
    const standardPromise = page.waitForResponse(`${first}/receipt`);
    await preview.getByRole("button", { name: "Preview receipt" }).click();
    const standard = await standardPromise;
    expect(standard.ok()).toBe(true);
    expect(standard.headers()["cache-control"]).toBe("private, no-store");
    const image = sharing.getByRole("img", {
      name: "Standard receipt preview",
    });
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => [
          element.naturalWidth,
          element.naturalHeight,
        ]),
      )
      .toEqual([1080, 1350]);
    await testInfo.attach("Standard receipt", {
      body: await standard.body(),
      contentType: "image/png",
    });
    await testInfo.attach("Standard receipt at 320px", {
      body: await image.screenshot(),
      contentType: "image/png",
    });
    const download = page.waitForEvent("download");
    await sharing.getByRole("link", { name: "Download PNG" }).click();
    expect((await download).suggestedFilename()).toBe("coldfeet-receipt.png");
    await preview.getByRole("checkbox", { name: "Personal note" }).check();
    await expect(
      sharing.getByRole("link", { name: "Download PNG" }),
    ).toHaveCount(0);
    const confessionPromise = page.waitForResponse(`${first}/receipt`);
    await preview.getByRole("button", { name: "Confess & Export" }).click();
    const confession = await confessionPromise;
    expect(confession.ok()).toBe(true);
    await expect(
      sharing.getByRole("img", { name: "Confession receipt preview" }),
    ).toBeVisible();
    await testInfo.attach("Confession receipt", {
      body: await confession.body(),
      contentType: "image/png",
    });
    await testInfo.attach("Confession receipt at 320px", {
      body: await sharing
        .getByRole("img", { name: "Confession receipt preview" })
        .screenshot(),
      contentType: "image/png",
    });

    await sharing.getByText("Open Record", { exact: true }).click();
    const publish = sharing.getByRole("form", { name: "Publish ticket" });
    await expect(
      publish.getByRole("checkbox", { name: "Personal note" }),
    ).not.toBeChecked();
    await publish
      .getByRole("checkbox", { name: "Include in Blind Thaw" })
      .check();
    await publish.getByRole("button", { name: "Publish ticket" }).click();
    await expect(sharing.getByText("Ticket published.")).toBeVisible();
    const publicLink = await sharing
      .getByRole("link", { name: /Open Record/ })
      .getAttribute("href");
    expect(publicLink).toMatch(/^\/open\//);
    const slug = publicLink?.split("/").at(-1);
    const another = await page.request.post(`${second}/publication`, {
      headers: { Origin: origin },
      data: { fields: redacted, blindConsent: true, revision: null },
    });
    expect(another.ok()).toBe(true);

    const before = await sql`select count(*)::int from coldfeet.participations`;
    await anonymous.emulateMedia({
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    await anonymous.evaluate(() =>
      localStorage.setItem("coldfeet-theme", "dark"),
    );
    const started = Date.now();
    const response = await anonymous.goto(`${origin}/blind`);
    const payload = await response?.text();
    expect(payload?.includes(withheldChange)).toBe(false);
    expect(payload?.includes(privateNote)).toBe(false);
    expect(payload?.includes('"final"')).toBe(false);
    await expect(
      anonymous.getByRole("heading", { name: "Market result" }),
    ).toHaveCount(0);
    await expect(
      anonymous.getByRole("link", { name: "Open Record" }),
    ).toHaveCount(0);
    await anonymous.getByRole("button", { name: "Wait", exact: true }).focus();
    await anonymous.keyboard.press("Enter");
    await expect(
      anonymous.getByRole("heading", { name: "Market result" }),
    ).toBeFocused();
    testInfo.annotations.push({
      type: "fixture first reveal",
      description: `${Date.now() - started} ms`,
    });
    await expect(anonymous.getByText("-12.34%", { exact: true })).toBeVisible();
    await expect(
      anonymous.getByText("Intend to buy", { exact: true }),
    ).toBeVisible();
    await expect(anonymous.getByText("Your choice · Wait")).toBeVisible();
    await expect(
      anonymous.getByRole("link", { name: "Open in Jupiter" }),
    ).toHaveCount(0);
    expect(await anonymous.locator("html").getAttribute("data-theme")).toBe(
      "dark",
    );
    expect(
      await anonymous.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await anonymous.getByRole("link", { name: "Another ticket" }).click();
    await anonymous
      .getByRole("button", { name: "Proceed with buying" })
      .click();
    await expect(anonymous.getByText("Price change unavailable")).toBeVisible();
    expect(
      await sql`select count(*)::int from coldfeet.participations`,
    ).toEqual(before);
    expect(await visitor.cookies()).toEqual([]);

    const open = await anonymous.goto(`${origin}${publicLink}`);
    expect(open?.headers()["cache-control"]).toContain("no-store");
    await expect(anonymous.getByText(privateNote)).toHaveCount(0);
    await publish.getByRole("checkbox", { name: "Personal note" }).check();
    await publish.getByRole("button", { name: "Save publication" }).click();
    await expect(sharing.getByText("Publication updated.")).toBeVisible();
    await anonymous.reload();
    await expect(anonymous.getByText(privateNote)).toBeVisible();

    const staleTab = await page.context().newPage();
    await staleTab.goto(page.url());
    await staleTab
      .getByText("Open Record · Published", { exact: true })
      .click();

    await sharing.getByRole("button", { name: "Withdraw publication" }).click();
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Withdraw publication" })
      .click();
    await expect(sharing.getByText("Publication withdrawn.")).toBeVisible();
    await staleTab.getByRole("button", { name: "Save publication" }).click();
    await expect(
      staleTab.getByRole("region", { name: "Share ticket" }).getByRole("alert"),
    ).toHaveText(/Sharing changed/);
    await staleTab.close();
    expect((await anonymous.reload())?.status()).toBe(404);
    expect(
      (
        await anonymous.request.post(`${origin}/api/blind/${slug}/reveal`, {
          headers: { Origin: origin },
        })
      ).status(),
    ).toBe(404);

    const {
      settings: { slug: lastSlug },
      revision,
    } = await another.json();
    expect(
      (
        await page.request.delete(`${second}/publication`, {
          headers: { Origin: origin },
          data: { revision },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (await anonymous.request.get(`${origin}/open/${lastSlug}`)).status(),
    ).toBe(404);
    expect((await page.request.get(second)).status()).toBe(200);
    expect(
      (await page.request.delete(second, { headers: { Origin: origin } })).ok(),
    ).toBe(true);
    await anonymous.goto(`${origin}/blind`);
    await expect(anonymous.getByText("No public tickets yet.")).toBeVisible();
    expect(clientErrors).toEqual([]);
  } finally {
    await visitor.close();
    if (windows.length)
      await sql`delete from coldfeet.cooldowns where id in ${sql(windows)}`;
    await sql.end();
  }
});
