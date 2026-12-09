import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

const origin = process.env.LOCAL_E2E_ORIGIN;
const database = process.env.LOCAL_E2E_DATABASE_URL;
const workerSecret = process.env.LOCAL_E2E_WORKER_SECRET;
const mint = "So11111111111111111111111111111111111111112";

test.skip(
  !origin || !database || !workerSecret,
  "Use an isolated localhost app, e2e database and worker secret.",
);

function fixture() {
  if (!origin || !database || !workerSecret)
    throw new Error("Missing Icebox test settings.");
  const url = new URL(database);
  if (
    new URL(origin).hostname !== "127.0.0.1" ||
    url.hostname !== "127.0.0.1" ||
    !url.pathname.endsWith("_e2e")
  )
    throw new Error("Use the dedicated local browser-test database.");
  return { origin, database, workerSecret };
}

test("a shared web Icebox opens a late join via a private Telegram link", async ({
  browser,
  page,
}) => {
  const config = fixture();
  const db = postgres(config.database, { max: 1 });
  const late = await browser.newContext({
    viewport: { width: 1152, height: 850 },
    colorScheme: "dark",
  });
  const observer = await browser.newContext();
  const member = await late.newPage();
  const publicPage = await observer.newPage();
  const privateNote = "Icebox owner note for browser verification.";
  let shareId: string | undefined;
  let actorId: string | undefined;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  member.on("pageerror", (error) => errors.push(error.message));
  publicPage.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(config.origin);
    await page.getByRole("button", { name: "Menu" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "Iceboxes" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "Create an Icebox" }).click();
    await page.getByRole("searchbox").fill(mint);
    await page
      .getByRole("button", { name: /Solana SOL/ })
      .click({ timeout: 20_000 });
    await page.getByRole("radio", { name: "It's pumping." }).check();
    await page.getByRole("radio", { name: "5m", exact: true }).check();
    await page.getByRole("checkbox", { name: /Include my reason/ }).check();
    await page.getByText("Private context", { exact: true }).click();
    await page.getByLabel("Note (optional)").fill(privateNote);
    await page.getByRole("button", { name: "Freeze ticket" }).click();
    const privateLink = page.getByRole("link", { name: "View shared Icebox" });
    await expect(privateLink).toBeVisible();
    const ownerPath = new URL(page.url()).pathname;
    const ownerUrl =
      config.origin + ownerPath.replace(/^\/tickets/, "/api/tickets");
    const sharedPath = await privateLink.getAttribute("href");
    if (!sharedPath) throw new Error("Missing public Icebox link");
    shareId = sharedPath.split("/").at(-1);
    await privateLink.click();
    await expect(page.getByText(/1 joined/)).toBeVisible();
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBeLessThanOrEqual(320);

    await publicPage.goto(config.origin + sharedPath);
    await expect(
      publicPage.getByRole("link", { name: "Join the Icebox" }),
    ).toBeVisible();
    await expect(publicPage.getByText(privateNote)).toHaveCount(0);
    expect((await observer.request.get(ownerUrl)).status()).toBe(404);

    // This short-lived credential represents the DM handoff in the isolated browser fixture.
    const secret = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(secret).digest("hex");
    const [actor] =
      await db`insert into coldfeet.actors default values returning id`;
    actorId = actor.id;
    const telegramId = String(800000000 + randomBytes(4).readUInt32BE());
    await db`insert into coldfeet.telegram_identities (actor_id, telegram_user_id) values (${actorId ?? ""}, ${telegramId})`;
    await db`insert into coldfeet.link_challenges (secret_hash,purpose,actor_id,telegram_user_id,expires_at,destination)
      values (${hash}, 'access', ${actorId ?? ""}, ${telegramId}, now() + interval '5 minutes', ${sharedPath + "/join"})`;
    const accessUrl = `${config.origin}/telegram/access#${secret}`;
    await member.goto(accessUrl);
    await expect(member).toHaveURL(`${config.origin}/telegram/access`);
    expect(await late.cookies()).toHaveLength(0);
    await member.getByRole("button", { name: "Continue" }).click();
    await expect(
      member.getByRole("heading", { name: "Join the Icebox" }),
    ).toBeVisible();
    await member.getByRole("button", { name: "Use dark theme" }).click();
    await expect(member.locator("html")).toHaveAttribute("data-theme", "dark");
    await member.getByRole("radio", { name: "Almost sold" }).check();
    await member.getByRole("radio", { name: "It's tanking." }).check();
    await member
      .getByRole("button", { name: "Join Icebox", exact: true })
      .click();
    await expect(member.getByText("Your Icebox wait")).toBeVisible();
    await expect(member.getByText("It's tanking.")).toBeVisible();
    const memberPath = new URL(member.url()).pathname;
    const memberUrl =
      config.origin + memberPath.replace(/^\/tickets/, "/api/tickets");
    expect((await page.request.get(memberUrl)).status()).toBe(404);
    const owner = await (await page.request.get(ownerUrl)).json();
    const joined = await (await late.request.get(memberUrl)).json();
    expect(joined.deadline).toBe(owner.deadline);
    expect(Date.parse(joined.icebox.joinedAt)).toBeGreaterThan(
      Date.parse(owner.icebox.joinedAt),
    );

    await publicPage.reload();
    await expect(publicPage.getByText(/2 joined/)).toBeVisible();
    await expect(
      publicPage.getByRole("heading", { name: "Shared reasons" }),
    ).toHaveCount(0);
    await expect(publicPage.getByText("It's tanking.")).toHaveCount(0);
    await publicPage.goto(accessUrl);
    await publicPage.getByRole("button", { name: "Continue" }).click();
    await expect(publicPage.getByRole("main").getByRole("alert")).toContainText(
      "no longer available",
    );
    await member.close();
    await page.close();
    const [shared] =
      await db`select cooldown_id from coldfeet.iceboxes where share_id = ${shareId ?? ""}`;
    await db`update coldfeet.cooldowns set starts_at = now() - interval '301 seconds',
      deadline = now() - interval '1 second' where id = ${shared.cooldown_id}`;
    await db`update coldfeet.jobs set run_at = now() where cooldown_id = ${shared.cooldown_id} and kind = 'expiry'`;
    const worker = await observer.request.post(
      `${config.origin}/api/internal/worker`,
      {
        headers: { Authorization: `Bearer ${config.workerSecret}` },
      },
    );
    expect(worker.ok()).toBe(true);
    await publicPage.goto(config.origin + sharedPath);
    await expect(publicPage.getByText(/2 joined/)).toBeVisible();
    await expect(
      publicPage.getByRole("link", { name: "Join the Icebox" }),
    ).toHaveCount(0);
    await expect(
      publicPage.getByRole("heading", { name: "Rollercoaster" }),
    ).toBeVisible();
    expect(
      await db`select * from coldfeet.resolutions where cooldown_id = ${shared.cooldown_id}`,
    ).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    if (shareId) {
      await db`delete from coldfeet.cooldowns c using coldfeet.iceboxes b where c.id = b.cooldown_id and b.share_id = ${shareId}`;
    }
    if (actorId) await db`delete from coldfeet.actors where id = ${actorId}`;
    await Promise.all([db.end(), late.close(), observer.close()]);
  }
});

test("a browser confirms a Telegram link before merging and rotating its session", async ({
  page,
}) => {
  const config = fixture();
  const db = postgres(config.database, { max: 1 });
  let target: string | undefined;
  let guest: string | undefined;
  const hash = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  try {
    await page.goto(config.origin + "/iceboxes");
    await page.getByRole("button", { name: "Link Telegram" }).click();
    const open = page.getByRole("link", { name: "Open Telegram" });
    await expect(open).toBeVisible();
    const href = await open.getAttribute("href");
    if (!href) throw new Error("Missing Telegram confirmation link");
    const secret = new URL(href).searchParams.get("start")?.slice(5);
    if (!secret) throw new Error("Missing challenge");
    const oldSession = (await page.context().cookies()).find(
      (cookie) => cookie.name === "coldfeet-local",
    );
    if (!oldSession) throw new Error("Missing guest session");
    const [original] =
      await db`select actor_id from coldfeet.sessions where token_hash = ${hash(oldSession.value)}`;
    guest = original.actor_id;

    await page.getByRole("button", { name: "Finish linking" }).click();
    const error = page.getByRole("main").getByRole("alert");
    await expect(error).toContainText("Confirm the link in Telegram first.");
    const [actor] =
      await db`insert into coldfeet.actors default values returning id`;
    target = actor.id;
    const telegramId = String(800000000 + randomBytes(4).readUInt32BE());
    await db`insert into coldfeet.telegram_identities (actor_id, telegram_user_id) values (${target ?? ""}, ${telegramId})`;
    // Emulate the verified DM tap so the browser exercises the real session transaction.
    await db`update coldfeet.link_challenges set telegram_user_id = ${telegramId}, confirmed_at = now()
      where secret_hash = ${hash(secret)}`;
    await page.getByRole("button", { name: "Finish linking" }).click();
    await expect(
      page.getByRole("heading", { name: "My Record" }),
    ).toBeVisible();
    const session = (await page.context().cookies()).find(
      (cookie) => cookie.name === "coldfeet-local",
    );
    if (!session) throw new Error("Missing rotated session");
    expect(session.value !== oldSession.value).toBe(true);
    expect(
      await db`select actor_id from coldfeet.sessions where token_hash = ${hash(session.value)}`,
    ).toEqual([{ actor_id: target }]);
    expect(
      await db`select actor_id from coldfeet.sessions where token_hash = ${hash(oldSession.value)}`,
    ).toHaveLength(0);
    expect(
      (
        await page.request.post(config.origin + "/api/session/telegram", {
          headers: { Origin: config.origin },
          data: { action: "connect", secret },
        })
      ).status(),
    ).toBe(409);
  } finally {
    if (guest) await db`delete from coldfeet.actors where id = ${guest}`;
    if (target) await db`delete from coldfeet.actors where id = ${target}`;
    await db.end();
  }
});
