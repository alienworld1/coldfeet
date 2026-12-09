import { z } from "zod";
import { durationLabels, durations, type Duration } from "@/lib/tickets";

const human = z.object({
  id: z.int().positive(),
  is_bot: z.literal(false),
  first_name: z.string().max(512),
});
const chat = z.union([
  z.object({
    id: z.int().positive(),
    type: z.literal("private"),
    first_name: z.string().max(512),
  }),
  z.object({
    id: z.int().negative(),
    type: z.literal("group"),
    title: z.string().max(512),
  }),
  z.object({
    id: z.int().negative(),
    type: z.literal("supergroup"),
    title: z.string().max(512),
    is_forum: z.literal(true).optional(),
  }),
]);

export const telegramUpdate = z.object({
  update_id: z.int().nonnegative(),
  message: z
    .object({
      message_id: z.int().positive(),
      message_thread_id: z.int().positive().optional(),
      is_topic_message: z.literal(true).optional(),
      date: z.int().positive(),
      chat,
      from: human,
      sender_chat: z.never().optional(),
      text: z.string().max(256),
      entities: z
        .array(z.unknown())
        .max(16)
        .transform((values) =>
          values.flatMap((value) => {
            const command = z
              .object({
                type: z.literal("bot_command"),
                offset: z.int().nonnegative(),
                length: z.int().positive(),
              })
              .safeParse(value);
            return command.success ? [command.data] : [];
          }),
        ),
    })
    .optional()
    .catch(undefined),
  callback_query: z
    .object({
      id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      from: human,
      chat_instance: z.string().max(128),
      data: z.string().regex(/^[A-Za-z0-9:_-]{1,64}$/),
      message: z.object({
        message_id: z.int().positive(),
        message_thread_id: z.int().positive().optional(),
        is_topic_message: z.literal(true).optional(),
        date: z.int().positive(),
        chat,
        from: z.object({
          id: z.int().positive(),
          first_name: z.string().max(512),
          is_bot: z.literal(true),
        }),
      }),
    })
    .optional()
    .catch(undefined),
});

type Context = {
  sender: string;
  chat: string;
  privateChat: boolean;
  thread?: number;
};
export type TelegramWork = Context &
  (
    | { type: "help" | "record" | "welcome" }
    | { type: "cool"; query: string; duration: Duration }
    | { type: "join"; shareId: string }
    | { type: "connect"; secretHash: string }
    | { type: "confirm"; challenge: string }
    | { type: "select"; selection: string; index: number }
  );

export function coolArgs(args: string) {
  const parts = args.trim().split(/\s+/);
  const suffix = parts.at(-1)?.toLowerCase();
  const duration = durations.find(
    (option) => durationLabels[option] === suffix,
  );
  if (duration) parts.pop();
  else if (suffix && /^\d+[mhd]$/.test(suffix)) return null;
  const query = parts.join(" ");
  if (
    query.length < 2 ||
    query.length > 64 ||
    /[\u0000-\u001f\u007f]/.test(query)
  )
    return null;
  return { query, duration: duration ?? 900 };
}
