import "server-only";
import { Bot, type Context } from "grammy";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { telegramConfig } from "./config";
import { db } from "./db";
import { hashCredential } from "./session";
import { botLink } from "./telegram-identity";
import { coolArgs, telegramUpdate, type TelegramWork } from "./telegram-input";
import { iceboxes, telegramCards, telegramUpdates } from "./schema";

export function createTelegramBot(
  config: NonNullable<ReturnType<typeof telegramConfig>>,
) {
  const id = Number(config.token.split(":")[0]);
  const bot = new Bot(config.token, {
    client: { timeoutSeconds: 6 },
    // Command dispatch needs the configured bot ID and username only. No
    // network call is required to accept authenticated webhook work.
    botInfo: {
      id,
      username: config.name,
      first_name: "ColdFeet",
      is_bot: true,
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_guest_queries: false,
      supports_inline_queries: false,
      needs_inline_query_location: false,
      can_connect_to_business: false,
      has_main_web_app: false,
      has_topics_enabled: false,
      allows_users_to_create_topics: false,
      has_topic_sidebar: false,
      can_manage_bots: false,
      supports_join_request_queries: false,
    },
  });

  function context(ctx: Context) {
    const { chat, from, msg } = ctx;
    if (
      !chat ||
      !from ||
      from.is_bot ||
      !msg ||
      !["private", "group", "supergroup"].includes(chat.type)
    )
      return null;
    const privateChat = chat.type === "private";
    if (privateChat && chat.id !== from.id) return null;
    return {
      sender: String(from.id),
      chat: String(chat.id),
      privateChat,
      thread: msg.is_topic_message ? msg.message_thread_id : undefined,
    };
  }

  async function enqueue(ctx: Context, payload: TelegramWork) {
    await db()
      .insert(telegramUpdates)
      .values({
        id: String(ctx.update.update_id),
        payload,
        callbackId: ctx.callbackQuery?.id,
      })
      .onConflictDoNothing();
  }

  async function answer(
    ctx: Context,
    answer?: { url?: string; text?: string },
  ) {
    if (!ctx.callbackQuery) return;
    try {
      await bot.api.answerCallbackQuery(ctx.callbackQuery.id, answer);
    } catch {
      console.info(JSON.stringify({ event: "telegram_callback_ack_failed" }));
    }
  }

  bot.command("cool", async (ctx) => {
    const scope = context(ctx);
    if (!scope) return;
    const args = coolArgs(ctx.match);
    await enqueue(
      ctx,
      args ? { ...scope, type: "cool", ...args } : { ...scope, type: "help" },
    );
  });
  bot.command(["record", "start"], async (ctx) => {
    const scope = context(ctx);
    if (!scope?.privateChat) return;
    const match = ctx.match;
    if (ctx.hasCommand("record")) {
      await enqueue(ctx, { ...scope, type: "record" });
    } else if (/^link_[A-Za-z0-9_-]{43}$/.test(match)) {
      await enqueue(ctx, {
        ...scope,
        type: "connect",
        secretHash: hashCredential(match.slice(5)),
      });
    } else if (
      match.startsWith("join_") &&
      z.uuid().safeParse(match.slice(5)).success
    ) {
      await enqueue(ctx, { ...scope, type: "join", shareId: match.slice(5) });
    } else {
      await enqueue(ctx, { ...scope, type: "welcome" });
    }
  });

  bot.on("callback_query:data", async (ctx) => {
    const scope = context(ctx);
    const message = ctx.callbackQuery.message;
    if (!scope || !message || message.from?.id !== id) {
      await answer(ctx);
      return;
    }
    const [kind, key, index, extra] = ctx.callbackQuery.data.split(":");
    if (!z.uuid().safeParse(key).success || extra !== undefined) {
      await answer(ctx);
      return;
    }

    if (kind === "join" && !scope.privateChat && index === undefined) {
      const [card] = await db()
        .select({ id: iceboxes.shareId })
        .from(telegramCards)
        .innerJoin(iceboxes, eq(iceboxes.cooldownId, telegramCards.cooldownId))
        .where(
          and(
            eq(iceboxes.shareId, key),
            eq(telegramCards.chatId, scope.chat),
            eq(telegramCards.messageId, message.message_id),
          ),
        );
      await answer(
        ctx,
        card
          ? { url: botLink(`join_${key}`) }
          : { text: "Open the Icebox on the web." },
      );
      return;
    }
    if (kind === "confirm" && scope.privateChat && index === undefined)
      await enqueue(ctx, { ...scope, type: "confirm", challenge: key });
    if (kind === "select" && index && /^[0-7]$/.test(index))
      await enqueue(ctx, {
        ...scope,
        type: "select",
        selection: key,
        index: Number(index),
      });
    await answer(ctx);
  });

  return bot;
}

let instance: ReturnType<typeof createTelegramBot> | undefined;
export function telegramBot() {
  const config = telegramConfig();
  if (!config) return null;
  return (instance ??= createTelegramBot(config));
}

export async function acceptTelegramUpdate(
  input: z.infer<typeof telegramUpdate>,
) {
  const bot = telegramBot();
  if (bot && (input.message || input.callback_query))
    await bot.handleUpdate(input);
}
