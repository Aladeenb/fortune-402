import { mkdirSync } from "node:fs";
import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import * as schema from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = PgDatabase<any, typeof schema>;

export interface OpenDb {
  db: Db;
  kind: "postgres" | "pglite";
  close: () => Promise<void>;
}

export interface OpenDbOptions {
  /** Postgres connection string. When absent, PGlite is used. */
  databaseUrl?: string;
  /** PGlite data directory. Absent or "memory://" keeps everything in memory. */
  pgliteDir?: string;
}

/** Postgres when a URL is given, embedded PGlite otherwise. Tables are created if missing. */
export async function openDb(options: OpenDbOptions = {}): Promise<OpenDb> {
  let opened: OpenDb;
  if (options.databaseUrl) {
    const { default: pg } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new pg.Pool({ connectionString: options.databaseUrl });
    opened = { db: drizzle(pool, { schema }) as unknown as Db, kind: "postgres", close: () => pool.end() };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const dir = options.pgliteDir;
    if (dir && !dir.includes("://")) mkdirSync(dir, { recursive: true });
    const client = new PGlite(dir);
    await client.waitReady;
    opened = { db: drizzle(client, { schema }) as unknown as Db, kind: "pglite", close: () => client.close() };
  }
  await migrate(opened.db);
  return opened;
}

/** Idempotent. Matches `schema.ts`; there is one schema version so far. */
export async function migrate(db: Db): Promise<void> {
  const statements = [
    sql`CREATE TABLE IF NOT EXISTS facilitators (
      network text NOT NULL,
      fee_payer text NOT NULL,
      name text NOT NULL,
      indexed_since text NOT NULL,
      scanned_through text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (network, fee_payer)
    )`,
    sql`CREATE TABLE IF NOT EXISTS transactions (
      network text NOT NULL,
      consensus_ts text NOT NULL,
      fee_payer text NOT NULL,
      tx_id text NOT NULL,
      tx_payer text NOT NULL,
      name text NOT NULL,
      result text NOT NULL,
      nonce integer NOT NULL,
      parent_consensus_ts text,
      status text NOT NULL,
      reason_code text,
      detail text,
      raw jsonb NOT NULL,
      PRIMARY KEY (network, consensus_ts)
    )`,
    sql`CREATE INDEX IF NOT EXISTS transactions_tx_id_idx ON transactions (network, tx_id)`,
    sql`CREATE INDEX IF NOT EXISTS transactions_status_idx ON transactions (network, status)`,
    sql`CREATE TABLE IF NOT EXISTS payments (
      network text NOT NULL,
      consensus_ts text NOT NULL,
      leg integer NOT NULL,
      tx_id text NOT NULL,
      fee_payer text NOT NULL,
      payer text NOT NULL,
      payee text NOT NULL,
      asset text NOT NULL,
      amount_raw text NOT NULL CHECK (amount_raw ~ '^[0-9]+$'),
      is_approval boolean NOT NULL,
      PRIMARY KEY (network, consensus_ts, leg)
    )`,
    sql`CREATE INDEX IF NOT EXISTS payments_payee_idx ON payments (network, payee, consensus_ts)`,
    sql`CREATE INDEX IF NOT EXISTS payments_payer_idx ON payments (network, payer, consensus_ts)`,
    sql`CREATE TABLE IF NOT EXISTS accounts (
      network text NOT NULL,
      account_id text NOT NULL,
      created_ts text,
      creator text,
      initial_funder text,
      confidence text NOT NULL,
      resolved_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (network, account_id)
    )`,
  ];
  for (const statement of statements) await db.execute(statement);
}

export { schema };
