import postgres from "postgres";

/**
 * Neon (and most hosted Postgres) require SSL. The connection string is the
 * pooled one from the Vercel Marketplace integration (it contains
 * `-pooler`); the direct URL is only needed for migrations.
 */
const connectionString = process.env.DATABASE_URL;

const globalForDb = globalThis as unknown as { __airsenseSql?: postgres.Sql };

export function db(): postgres.Sql {
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add the Neon connection string to your environment (see .env.example).",
    );
  }
  if (!globalForDb.__airsenseSql) {
    globalForDb.__airsenseSql = postgres(connectionString, {
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false, // required for transaction-mode poolers such as Neon's
      ssl: connectionString.includes("sslmode=require") || connectionString.includes("neon.tech")
        ? "require"
        : false,
    });
  }
  return globalForDb.__airsenseSql;
}

export function hasDatabase(): boolean {
  return Boolean(connectionString);
}
