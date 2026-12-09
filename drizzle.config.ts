import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";
import { z } from "zod";

config({ path: [".env.local", ".env"] });

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/schema.ts",
  out: "./drizzle",
  migrations: { schema: "drizzle" },
  dbCredentials: {
    url: z.string().parse(process.env.DATABASE_MIGRATION_URL ?? ""),
  },
});
