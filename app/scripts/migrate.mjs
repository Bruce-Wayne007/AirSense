#!/usr/bin/env node
/**
 * Apply SQL migrations from ../database/migrations using the direct Neon
 * connection. Run once after creating the database:
 *
 *   DATABASE_URL_DIRECT=postgres://... pnpm db:migrate
 *
 * Each file runs once and is recorded in schema_migrations.
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import postgres from "postgres";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, "../../database/migrations");
const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;

if (!url) {
  console.error("Set DATABASE_URL_DIRECT (or DATABASE_URL) first.");
  process.exit(1);
}

const sql = postgres(url, { max: 1, prepare: false, ssl: "require" });

try {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
              version text PRIMARY KEY,
              applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql`SELECT version FROM schema_migrations`).map((r) => r.version));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();

  for (const file of files) {
    if (done.has(file)) {
      console.log(`skip   ${file}`);
      continue;
    }
    console.log(`apply  ${file}`);
    const body = await readFile(path.join(dir, file), "utf8");
    await sql.unsafe(body);
    await sql`INSERT INTO schema_migrations (version) VALUES (${file})`;
  }
  console.log("migrations up to date");
} catch (error) {
  console.error("migration failed:", error.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
