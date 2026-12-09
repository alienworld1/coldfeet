import "server-only";
import { GrammyError, HttpError, InlineKeyboard, type Api } from "grammy";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { shortAddress } from "@/lib/format";
import type { Duration } from "@/lib/tickets";
import { MarketError, searchAssets } from "./coingecko";
import { origin } from "./config";
import { db } from "./db";
import { RequestError } from "./errors";
import { createGroupIcebox, getIcebox } from "./icebox-service";
import { requireRate } from "./rate-limit";
import { telegramSelections, telegramUpdates } from "./schema";
import { telegramBot } from "./telegram-bot";
import {
  confirmConnect,
  issueAccess,
  presentConnect,
  telegramActor,
} from "./telegram-identity";
import type { TelegramWork } from "./telegram-input";
import {
  coinGeckoCredit,
  creditEntity,
  runTelegramCards,
  tokenLabel,
} from "./telegram-cards";

type UpdateJob = {
  id: string;
  key: string;
  payload: TelegramWork;
  token: string;
  attempts: number;
};

export async function claimTelegramUpdates() {
  return db().execute<UpdateJob>(sql`
    with ready as (
      select id from coldfeet.telegram_updates
      where payload is not null and (
        (state = 'pending' and run_at <= statement_timestamp()) or
        (state = 'leased' and lease_until <= statement_timestamp())
      )
      order by run_at limit 2 for update skip locked
    )
    update coldfeet.telegram_updates u set state = 'leased', attempts = u.attempts + 1,
      lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '40 seconds'
    from ready where u.id = ready.id
    returning u.id, u.operation_key as key, u.payload, u.lease_token as token, u.attempts
  `);
}

function reply(
  api: Api,
  work: TelegramWork,
  text: string,
  keyboard?: InlineKeyboard,
) {
  return api.sendMessage(work.chat, text, {
    message_thread_id: work.thread,
    reply_markup: keyboard,
    entities: text.endsWith(coinGeckoCredit) ? [creditEntity(text)] : undefined,
    protect_content: work.privateChat,
    link_preview_options: { is_disabled: true },
  });
}

async function accessReply(
  api: Api,
  work: TelegramWork,
  destination: string,
  label: string,
) {
  await requireRate("telegram_access", work.sender, 5);
  const url = await issueAccess(work.sender, destination);
  await reply(
    api,
    work,
    "This private link expires in five minutes. Keep it to yourself.",
    new InlineKeyboard().url(label, url),
  );
}

function composePath(mint: string, duration: Duration) {
  return `/?${new URLSearchParams({ token: mint, duration: String(duration) })}`;
}

async function handleWork(api: Api, job: UpdateJob) {
  const work = job.payload;
  switch (work.type) {
    case "help":
      await reply(
        api,
        work,
        "Use /cool <mint or token name> [5m|15m|1h|24h]. Default wait is 15m.",
      );
      return;
    case "welcome":
      await reply(
        api,
        work,
        "Use /cool to start a cooldown or /record to open your private record.",
      );
      return;
    case "record":
      await accessReply(api, work, "/record", "Open My Record");
      return;
    case "join": {
      const shared = await getIcebox(work.shareId);
      if (!shared) {
        await reply(api, work, "Couldn't find this Icebox.");
        return;
      }
      if (Date.parse(shared.serverNow) >= Date.parse(shared.deadline)) {
        await reply(
          api,
          work,
          "This Icebox has closed.",
          new InlineKeyboard().url(
            "View ticket",
            `${origin()}/iceboxes/${shared.shareId}`,
          ),
        );
        return;
      }
      await accessReply(
        api,
        work,
        `/iceboxes/${shared.shareId}/join`,
        "Join privately",
      );
      return;
    }
    case "connect": {
      const challenge = await presentConnect(work.secretHash, work.sender);
      if (!challenge) {
        await reply(
          api,
          work,
          "This link has expired or is already in use. Start again in your browser.",
        );
        return;
      }
      await reply(
        api,
        work,
        "Confirm only if you started linking from your own browser. This lets that browser open your Telegram record.",
        new InlineKeyboard().text("Confirm link", `confirm:${challenge}`),
      );
      return;
    }
    case "confirm": {
      const confirmed = await confirmConnect(work.challenge, work.sender);
      await reply(
        api,
        work,
        confirmed
          ? "Confirmed. Return to your browser and finish linking."
          : "This link is no longer available.",
      );
      return;
    }
    case "cool": {
      await requireRate("telegram_search", work.sender, 6);
      if (!work.privateChat) await requireRate("telegram_group", work.chat, 8);
      const [existing] = await db()
        .select()
        .from(telegramSelections)
        .where(eq(telegramSelections.updateId, job.id));
      if (existing?.chosenAt) return;
      const assets =
        existing?.options ?? (await searchAssets(work.query)).slice(0, 8);
      if (!assets.length) {
        await reply(
          api,
          work,
          "No matching token with a usable pool. Try its exact mint.",
        );
        return;
      }
      if (assets.length === 1) {
        if (work.privateChat)
          await accessReply(
            api,
            work,
            composePath(assets[0].mint, work.duration),
            "Compose privately",
          );
        else
          await createGroupIcebox(
            await telegramActor(work.sender),
            job.key,
            assets[0],
            work.duration,
            work.chat,
            work.thread,
          );
        return;
      }
      const [selection] = existing
        ? [existing]
        : await db()
            .insert(telegramSelections)
            .values({
              updateId: job.id,
              chatId: work.chat,
              senderId: work.sender,
              options: assets,
              duration: work.duration,
              expiresAt: sql`clock_timestamp() + interval '10 minutes'`,
            })
            .onConflictDoUpdate({
              target: telegramSelections.updateId,
              set: { updateId: job.id },
            })
            .returning();
      const buttons = new InlineKeyboard();
      const details = selection.options.map((asset, i) => {
        buttons
          .text(
            `${i + 1}. ${tokenLabel(asset.symbol)} · ${shortAddress(asset.mint)}`,
            `select:${selection.id}:${i}`,
          )
          .row();
        return `${i + 1}. ${tokenLabel(asset.name)} (${tokenLabel(asset.symbol)})\n${asset.mint}`;
      });
      await reply(
        api,
        work,
        `Choose the tracked token by mint.\n\n${details.join("\n\n")}\n\n${coinGeckoCredit}`,
        buttons,
      );
      return;
    }
    case "select": {
      const [selection] = await db()
        .update(telegramSelections)
        .set({
          selectedIndex: work.index,
          choiceKey: job.key,
          chosenAt: sql`coalesce(${telegramSelections.chosenAt}, clock_timestamp())`,
        })
        .where(
          and(
            eq(telegramSelections.id, work.selection),
            eq(telegramSelections.chatId, work.chat),
            eq(telegramSelections.senderId, work.sender),
            gt(telegramSelections.expiresAt, sql`clock_timestamp()`),
            sql`jsonb_array_length(${telegramSelections.options}) > ${work.index}`,
            or(
              isNull(telegramSelections.selectedIndex),
              and(
                eq(telegramSelections.selectedIndex, work.index),
                eq(telegramSelections.choiceKey, job.key),
              ),
            ),
          ),
        )
        .returning();
      if (!selection) return;
      const asset = selection.options[work.index];
      if (!asset) return;
      if (work.privateChat)
        await accessReply(
          api,
          work,
          composePath(asset.mint, selection.duration),
          "Compose privately",
        );
      else
        await createGroupIcebox(
          await telegramActor(work.sender),
          selection.id,
          asset,
          selection.duration,
          work.chat,
          work.thread,
        );
    }
  }
}

async function processUpdate(api: Api, job: UpdateJob) {
  let retry: number | null = null;
  try {
    if (job.attempts <= 4) await handleWork(api, job);
  } catch (error) {
    if (error instanceof GrammyError && error.error_code === 429) {
      retry = Math.max(error.parameters.retry_after ?? 30, 1);
    } else if (error instanceof MarketError || error instanceof RequestError) {
      try {
        await reply(
          api,
          job.payload,
          error instanceof RequestError
            ? error.message
            : "Couldn't load market data. Try /cool again in a minute.",
        );
      } catch {
        console.info(JSON.stringify({ event: "telegram_reply_failed" }));
      }
    } else if (error instanceof HttpError || error instanceof GrammyError) {
      console.info(JSON.stringify({ event: "telegram_reply_failed" }));
    } else {
      retry = 10;
      console.info(JSON.stringify({ event: "telegram_update_interrupted" }));
    }
  }
  const reschedule = retry !== null && job.attempts < 4;
  await db()
    .update(telegramUpdates)
    .set({
      state: reschedule ? "pending" : "complete",
      ...(reschedule
        ? { runAt: sql`clock_timestamp() + ${retry} * interval '1 second'` }
        : { payload: null }),
      leaseToken: null,
      leaseUntil: null,
    })
    .where(
      and(
        eq(telegramUpdates.id, job.id),
        eq(telegramUpdates.leaseToken, job.token),
      ),
    );
}

export async function runTelegramWorker() {
  const bot = telegramBot();
  if (!bot) return { updates: 0, cards: 0 };
  const claimed = await claimTelegramUpdates();
  await Promise.all(claimed.map((job) => processUpdate(bot.api, job)));
  const cards = await runTelegramCards(bot.api);
  return { updates: claimed.length, cards };
}
