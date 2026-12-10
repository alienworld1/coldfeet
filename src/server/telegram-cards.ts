import "server-only";
import { GrammyError, InlineKeyboard, type Api } from "grammy";
import type { MessageEntity } from "grammy/types";
import { and, eq, sql } from "drizzle-orm";
import { money, percent } from "@/lib/format";
import {
  durationLabels,
  marketReaction,
  summarizeRollercoaster,
} from "@/lib/tickets";
import type { IceboxView } from "@/lib/iceboxes";
import { origin } from "./config";
import { db } from "./db";
import { getIcebox } from "./icebox-service";
import { telegramCards } from "./schema";

type CardLease = {
  cooldownId: string;
  shareId: string;
  chatId: string;
  threadId: number | null;
  messageId: number | null;
  version: number;
  lease: string;
  attempts: number;
};

export const coinGeckoCredit = "Powered by CoinGecko API";

export function creditEntity(
  text: string,
): Extract<MessageEntity, { type: "text_link" }> {
  const label = "CoinGecko API";
  return {
    type: "text_link",
    offset: text.lastIndexOf(label),
    length: label.length,
    url: "https://www.coingecko.com/en/api/",
  };
}

export function tokenLabel(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
}

export function groupCard(shared: IceboxView) {
  const end =
    new Date(shared.deadline).toISOString().slice(0, 16).replace("T", " ") +
    " UTC";
  const start =
    new Date(shared.startsAt).toISOString().slice(0, 16).replace("T", " ") +
    " UTC";
  const lines = [
    "🧊 COLDFEET / ICEBOX",
    `${tokenLabel(shared.symbol)} · ${durationLabels[shared.duration]} cooldown`,
    shared.result ? `${start} → ${end}` : `Ends ${end}`,
    `${shared.participantCount} joined`,
    `Starting price: ${money(shared.start.price)}`,
  ];
  if (shared.result) {
    const { change, timing } = shared.result;
    lines.push(
      change === null
        ? "Expiry price unavailable"
        : `Observed change: ${percent(change)}${timing === "late" ? " (late sample)" : ""}`,
    );
    const wit = marketReaction(change, timing);
    if (wit) lines.push(wit);
    if (shared.chart.status === "ready") {
      const summary = summarizeRollercoaster(shared.chart.series);
      if (summary) lines.push(summary);
    }
    if (shared.reasonSummary) {
      lines.push(
        "Shared reasons",
        ...shared.reasonSummary.map(
          ({ count, reason }) => `${count} · ${reason}`,
        ),
      );
    }
  }
  lines.push(coinGeckoCredit);
  return lines.join("\n");
}

export async function claimTelegramCards() {
  return db().transaction(async (tx) => {
    // A crashed first send has no message ID. Repeating it could create a second group card.
    await tx.execute(sql`
      update coldfeet.telegram_cards set state = 'uncertain', lease_token = null, lease_until = null
      where state = 'sending' and lease_until <= statement_timestamp()
    `);
    return tx.execute<CardLease>(sql`
      with ready as (
        select t.cooldown_id, i.share_id
        from coldfeet.telegram_cards t join coldfeet.iceboxes i using (cooldown_id)
        join coldfeet.cooldowns c on c.id = t.cooldown_id
        where t.state in ('unsent', 'sent') and t.desired_version > t.rendered_version
          and t.run_at <= statement_timestamp()
          and (t.lease_token is null or t.lease_until <= statement_timestamp())
          and (t.finalized or c.deadline > statement_timestamp())
        order by t.run_at limit 2 for update of t skip locked
      )
      update coldfeet.telegram_cards t set
        state = case when t.state = 'unsent' then 'sending' else t.state end,
        lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '40 seconds'
      from ready where t.cooldown_id = ready.cooldown_id
      returning t.cooldown_id as "cooldownId", ready.share_id as "shareId", t.chat_id as "chatId",
        t.thread_id as "threadId", t.message_id as "messageId",
        t.desired_version as version, t.lease_token as lease, t.attempts
    `);
  });
}

async function writeCard(
  card: CardLease,
  values: Partial<typeof telegramCards.$inferInsert>,
) {
  await db()
    .update(telegramCards)
    .set({
      ...values,
      leaseToken: null,
      leaseUntil: null,
    })
    .where(
      and(
        eq(telegramCards.cooldownId, card.cooldownId),
        eq(telegramCards.leaseToken, card.lease),
      ),
    );
}

export async function deliverCard(api: Api, card: CardLease) {
  const shared = await getIcebox(card.shareId);
  const [latest] = await db()
    .select({
      version: telegramCards.desiredVersion,
      valid: sql<boolean>`${telegramCards.leaseUntil} > clock_timestamp() + interval '10 seconds'`,
    })
    .from(telegramCards)
    .where(
      and(
        eq(telegramCards.cooldownId, card.cooldownId),
        eq(telegramCards.leaseToken, card.lease),
      ),
    );
  if (!latest) return;
  const sent = card.messageId !== null;
  if (!shared || !latest.valid || latest.version !== card.version) {
    await writeCard(card, { state: sent ? "sent" : "unsent" });
    return;
  }
  const canJoin = Date.parse(shared.serverNow) < Date.parse(shared.deadline);
  const keyboard = new InlineKeyboard();
  if (canJoin) keyboard.text("Join the Icebox", `join:${card.shareId}`);
  keyboard.url("View ticket", `${origin()}/iceboxes/${card.shareId}`);
  const text = groupCard(shared);
  const options = {
    reply_markup: keyboard,
    entities: [creditEntity(text)],
    link_preview_options: { is_disabled: true },
  };
  let messageId = card.messageId;
  try {
    if (messageId !== null) {
      await api.editMessageText(card.chatId, messageId, text, options);
    } else {
      const message = await api.sendMessage(card.chatId, text, {
        ...options,
        message_thread_id: card.threadId ?? undefined,
      });
      messageId = message.message_id;
    }
  } catch (error) {
    const telegram = error instanceof GrammyError ? error : null;
    if (
      sent &&
      telegram?.error_code === 400 &&
      telegram.description.includes("message is not modified")
    ) {
      await writeCard(card, {
        state: "sent",
        renderedVersion: card.version,
        attempts: 0,
      });
      return;
    }
    const floodDelay =
      telegram?.error_code === 429
        ? Math.max(1, telegram.parameters.retry_after ?? 30)
        : null;
    const transientEdit = sent && (!telegram || telegram.error_code >= 500);
    if ((floodDelay !== null || transientEdit) && card.attempts < 4) {
      const retryAt = new Date(
        Date.now() + (floodDelay ?? 10) * 1000,
      ).toISOString();
      await writeCard(card, {
        state: sent ? "sent" : "unsent",
        attempts: card.attempts + 1,
        runAt: retryAt,
      });
      return;
    }
    const uncertain = !sent && (!telegram || telegram.error_code >= 500);
    await writeCard(card, { state: uncertain ? "uncertain" : "unavailable" });
    console.info(
      JSON.stringify({ event: "telegram_card_unavailable", uncertain }),
    );
    return;
  }
  await writeCard(card, {
    state: "sent",
    messageId,
    renderedVersion: card.version,
    attempts: 0,
  });
}

export async function runTelegramCards(api: Api) {
  const cards = await claimTelegramCards();
  await Promise.all(cards.map((card) => deliverCard(api, card)));
  return cards.length;
}
