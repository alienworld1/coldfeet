import "server-only";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { databaseUrl } from "./config";

let database: PostgresJsDatabase | undefined;

export function db() {
  database ??= drizzle(
    postgres(databaseUrl(), {
      max: 3,
      prepare: false,
      connect_timeout: 5,
      idle_timeout: 20,
    }),
  );
  return database;
}

export type Transaction = Parameters<
  Parameters<PostgresJsDatabase["transaction"]>[0]
>[0];
