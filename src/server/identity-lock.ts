import "server-only";
import { eq } from "drizzle-orm";
import type { Transaction } from "./db";
import { notFound } from "./errors";
import { actors } from "./schema";

export async function lockActor(tx: Transaction, actor: string) {
  const [row] = await tx
    .select({ id: actors.id })
    .from(actors)
    .where(eq(actors.id, actor))
    .for("update");
  if (!row) throw notFound();
}
